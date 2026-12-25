import { parseHlc } from "@terno/cloud-protocol";
import type { CalendarDeviceConflict, CalendarSyncInfo } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import type { CalendarRecord, CalendarStore, EventInput, EventRecord, MailStore, SyncMirrorWrite, SyncOutboxEntry, SyncOutboxRef, SyncRecord } from "@terno/store";
import { canonicalJson, normalizeAddress } from "@terno/sync";
import { isExtraCalendar, ternoCalendarEmail, writeSeries } from "../../calendar/family";
import { appliedRevision, DISMISSED_MAX } from "../../calendar/scheduling";
import type { DevicesCalendar } from "../devices";
import { calendarMetaScope, calendarScope } from "../devices";
import type { HeldRecord, RecordsEngine } from "../engine";
import { InvalidRecord, KindRegistry, type KindAdapter, type RemoteChange } from "../kinds";
import { parseJson } from "./settings";

/**
 * Plan 475 stage 5 (Codex revisions 5 and 6): the Terno calendar between a person's devices. Only calendars of Terno's own
 * (`source = local`) and their events: never a provider's mirror, its tokens or its outbox.
 *
 * Each change is an immutable **revision** of a family (a calendar's name and colour, `cal`; or one event or series, its
 * master and changed occurrences, `calEvent`), naming the revisions it was made from (`p`); a deletion is a revision too.
 * Records are keyed by revision, so the newest clock never takes one edit's place: two devices changing one event while
 * apart leave two **tips**, both kept. An event's two tips are shown (Keep mine, Use the other device's) until the person
 * picks, which writes a revision naming both; a calendar's (its name, its colour) settle on the newest. A revision every
 * device has acknowledged is superseded (`gone`, lasting 30 days on the server) once a newer one names it.
 *
 * Local changes are tracked where the calendar is written (`track`): a family is marked before its write and recorded
 * after it (at once while syncing runs; at the next start otherwise), so Calendar off, Pro lapsed or a quit never loses
 * one. Its records run on an engine of their own (`DevicesService`'s calendar lane), whose kinds hold what the server
 * won't take instead of dropping it.
 */

export const CAL_KIND = "cal";
export const CAL_EVENT_KIND = "calEvent";
export const CAL_ACK_KIND = "calAck";
/** a superseded revision's marker lasts this long on the server (every device took the newer one already) */
const GONE_TTL_MS = 30 * 86_400_000;
/** mirror rows read at a time (one family's revisions, the acknowledgements) */
const PAGE = 500;
/** superseded revisions marked per pull at most (the rest on the next) */
const COMPACT_MAX = 200;

const enc = encodeURIComponent;
const dec = (s: string): string | null => {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
};


type Fam = { kind: typeof CAL_KIND; cal: string } | { kind: typeof CAL_EVENT_KIND; cal: string; uid: string };
const famId = (f: Fam): string => (f.kind === CAL_KIND ? `c|${enc(f.cal)}` : `e|${enc(f.cal)}|${enc(f.uid)}`);
const famPrefix = (f: Fam): string => (f.kind === CAL_KIND ? `${enc(f.cal)}|` : `${enc(f.cal)}|${enc(f.uid)}|`);
const famOfId = (id: string): Fam | null => {
  const [t, a, b] = id.split("|");
  const cal = a === undefined ? null : dec(a);
  if (cal === null) return null;
  if (t === "c") return { kind: CAL_KIND, cal };
  const uid = b === undefined ? null : dec(b);
  return t === "e" && uid ? { kind: CAL_EVENT_KIND, cal, uid } : null;
};
/** a record's key: its family's prefix and the revision's own id */
function parseKey(kind: string, key: string): { fam: Fam; rev: string } | null {
  const parts = key.split("|");
  if (kind === CAL_KIND && parts.length === 2) {
    const cal = dec(parts[0]!);
    return cal !== null && parts[1] ? { fam: { kind: CAL_KIND, cal }, rev: parts[1] } : null;
  }
  if (kind === CAL_EVENT_KIND && parts.length === 3) {
    const cal = dec(parts[0]!);
    const uid = dec(parts[1]!);
    return cal !== null && uid && parts[2] ? { fam: { kind: CAL_EVENT_KIND, cal, uid }, rev: parts[2] } : null;
  }
  return null;
}

/** an event's row as it syncs: what's local to a device (ids, the provider's, the message it came from, how far it's expanded) left out */
interface Row {
  syncId: string;
  recurrenceId: string;
  start: EventRecord["start"];
  end: EventRecord["end"];
  allDay: boolean;
  firstMs: number;
  rrule: string | null;
  untilMs: number | null;
  status: string;
  myAnswer: string | null;
  busy: boolean;
  title: string;
  location: string | null;
  organizer: string | null;
  sequence: number;
  detail: Record<string, unknown>;
}
interface CalProps {
  name: string;
  color: string | null;
  zone: string | null;
}

const rowOf = (e: EventRecord): Row => ({ syncId: e.syncId, recurrenceId: e.recurrenceId, start: e.start, end: e.end, allDay: e.allDay, firstMs: e.firstMs, rrule: e.rrule, untilMs: e.untilMs, status: e.status, myAnswer: e.myAnswer, busy: e.busy, title: e.title, location: e.location, organizer: e.organizer, sequence: e.sequence, detail: e.detail });
const propsOf = (c: CalendarRecord): CalProps => ({ name: c.name, color: c.color, zone: c.zone });
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string";
const strOrNull = (v: unknown): v is string | null => v === null || typeof v === "string";

/** a row another device sent, checked for shape (the store checks the rest as it writes) */
function readRow(v: unknown): Row | null {
  if (!isObject(v)) return null;
  const ok = str(v.syncId) && str(v.recurrenceId) && isObject(v.start) && isObject(v.end) && typeof v.allDay === "boolean" && typeof v.firstMs === "number" && strOrNull(v.rrule) && (v.untilMs === null || typeof v.untilMs === "number") && str(v.status) && strOrNull(v.myAnswer) && typeof v.busy === "boolean" && str(v.title) && strOrNull(v.location) && strOrNull(v.organizer) && typeof v.sequence === "number" && isObject(v.detail);
  return ok ? (v as unknown as Row) : null;
}

/**
 * What a revision says, as compared: two tips saying the same are one. A row's own id (`syncId`) is each device's (one
 * file imported on two devices makes two), so it never tells two versions apart (Astra's review, 11).
 */
type Dismissed = { recurrenceId: string; sequence: number; stampMs: number | null };
type Content = { deleted: true; dismissed?: Dismissed[] } | { rows: Row[]; dismissed?: Dismissed[] } | { props: CalProps };
const byRecurrence = (a: Row, b: Row) => (a.recurrenceId < b.recurrenceId ? -1 : a.recurrenceId > b.recurrenceId ? 1 : 0);
const contentKey = (c: Content): string => ("deleted" in c ? "-" : "rows" in c ? canonicalJson([...c.rows].sort(byRecurrence).map((r) => ({ ...r, syncId: undefined }))) : canonicalJson(c.props));

interface Rev {
  /** the record's key (its family's prefix and `id`) */
  key: string;
  id: string;
  hlc: string;
  parents: string[];
  by: string;
  /** superseded: never a tip, but what it was made from stays named (so an older one never shows as a tip again) */
  gone: boolean;
  content: Content;
  text: string;
}

/** a revision's value as stored: `p` the revisions it was made from, `by` the device; `gone`: superseded */
function readRev(kind: string, key: string, rev: string, hlc: string, value: string): Rev | null {
  const v = parseJson(value);
  if (!isObject(v) || !Array.isArray(v.p) || !v.p.every(str)) return null;
  if (v.gone === true) return { key, id: rev, hlc, parents: v.p, by: "", gone: true, content: { deleted: true }, text: "" };
  if (!str(v.by)) return null;
  let content: Content | null = null;
  if (kind === CAL_KIND) {
    if (v.d === true && isExtraCalendar(parseKey(kind, key)?.fam.cal ?? "")) content = { deleted: true };
    const c = v.c;
    if (isObject(c) && str(c.name) && strOrNull(c.color) && strOrNull(c.zone)) content = { props: { name: c.name, color: c.color, zone: c.zone } };
  } else {
    const dismissed = Array.isArray(v.dismissed) ? v.dismissed.slice(-DISMISSED_MAX).filter((d): d is Dismissed =>
      isObject(d) && str(d.recurrenceId) && typeof d.sequence === "number" && (d.stampMs === null || typeof d.stampMs === "number")) : [];
    if (v.d === true) content = { deleted: true, dismissed };
    else if (Array.isArray(v.rows) && v.rows.length) {
      const rows = v.rows.map(readRow);
      if (rows.every((r): r is Row => r !== null)) content = { rows, dismissed };
    }
  }
  if (!content) return null;
  return { key, id: rev, hlc, parents: v.p, by: v.by, gone: false, content, text: contentKey(content) };
}

const valueOf = (parents: readonly string[], by: string, content: Content): Record<string, unknown> =>
  "props" in content ? { p: parents, by, c: content.props } : "deleted" in content ? { p: parents, by, d: true, dismissed: content.dismissed } : { p: parents, by, rows: content.rows, dismissed: content.dismissed };

/** the revisions no other names: what the family is now (two or more: changed apart) */
function tipsOf(revs: Iterable<Rev>): Rev[] {
  const all = [...revs];
  const named = new Set(all.flatMap((r) => r.parents));
  return all.filter((r) => !r.gone && !named.has(r.id));
}
/** the newest of these (by clock, then id): the same pick on every device */
const newest = (revs: readonly Rev[]): Rev => revs.reduce((a, b) => (b.hlc > a.hlc || (b.hlc === a.hlc && b.id > a.id) ? b : a));
/** a record key's family prefix (what's before its revision's id) */
const prefixOf = (key: string): string => key.slice(0, key.lastIndexOf("|") + 1);

/** a family's tips told apart: two showing (an event's), kept until the person picks */
interface Conflict {
  mine: string;
  theirs: string;
}
/** Keep mine or use theirs, kept until it's done (Astra's review, 4): the revision it writes, made from `from`, saying `pick` */
interface Resolution {
  rev: string;
  from: string[];
  pick: string;
}

/** a page's records of a family: as revisions, and as the mirror keeps them */
interface Incoming {
  revs: Map<string, Rev>;
  rows: SyncMirrorWrite[];
}

/** On a new epoch an expired marker will not travel. Leave the history it hides behind too. */
async function* reconcileRows(rows: AsyncIterable<SyncRecord>, now: number): AsyncGenerator<SyncRecord> {
  const family = new Map<string, { row: SyncRecord; rev: Rev }>();
  function* kept() {
    const hidden = new Set<string>();
    const stack = [...family.values()].filter(({ rev }) => rev.gone && expired(rev, now)).flatMap(({ rev }) => rev.parents);
    while (stack.length) {
      const id = stack.pop()!;
      if (hidden.has(id)) continue;
      hidden.add(id);
      for (const parent of family.get(id)?.rev.parents ?? []) stack.push(parent);
    }
    for (const [id, { row }] of family) if (!hidden.has(id)) yield row;
  }
  let prefix: string | undefined;
  for await (const row of rows) {
    const next = prefixOf(row.key);
    if (prefix !== next) {
      yield* kept();
      family.clear();
      prefix = next;
    }
    const rev = readRev(row.kind, row.key, row.key.slice(prefix.length), row.hlc, row.value);
    if (rev) family.set(rev.id, { row, rev });
    else yield row;
  }
  yield* kept();
}

const expired = (r: Rev, now: number) => (parseHlc(r.hlc)?.wall ?? now) + GONE_TTL_MS <= now;

const K = {
  seeded: "seeded",
  compactAfter: "compactAfter",
  sweep: (kind: string) => `sweep:${kind}`,
  fold: (fam: string) => `f:${fam}`,
  ack: "ack",
  ackPending: "ackPending",
  /** a family changed here and not recorded yet: `1`; `j` a calendar's own at a first start (the account's wins) */
  dirty: (fam: string) => `d:${fam}`,
  conflict: (fam: string) => `c:${fam}`,
  /** a pick between two versions, until it's written and shown (Astra's review, 4) */
  resolving: (fam: string) => `r:${fam}`,
  /** Keep a deletion durable until its event edits and outgoing invitations have settled. */
  deferred: (fam: string) => `defer:${fam}`,
  /** an event family whose calendar isn't here yet: settled when it comes (Astra's review, 2) */
  waiting: (fam: string) => `w:${fam}`,
  /** a superseded revision: the device that made the newer one, and the seq by which every device that acknowledges has it */
  candidate: (kind: string, key: string) => `k:${kind}|${key}`,
};
/** a first start's mark of a Terno calendar's own name, colour and zone: recorded only if the account has none (Astra's review, 10) */
const JOIN = "j";

/** the engine stopped while a change waited its turn: nothing of it was applied or kept (a page comes again; a mark stays) */
class Stopped extends Error {
  constructor() {
    // i18n-ignore: never shown (the pull that stopped is told by the engine's halt)
    super("calendar sync stopped");
    this.name = "Stopped";
  }
}

export interface CalendarSyncHost {
  /** the store as written underneath any tracking (another device's changes are applied here) */
  store: Pick<MailStore, "calendar" | "syncRecords" | "accounts">;
  /** the Terno account signed in here (null: none) */
  account(): string | null;
  /** the account's devices, as last listed (null: not listed yet: nothing is compacted) */
  members(): string[] | null;
  /** a change to the calendar in turn with the calendar's own */
  write<T>(fn: () => Promise<T>): Promise<T>;
  calendarOpen(id: number): boolean;
  pendingInvitation(row: EventRecord): Promise<boolean>;
  /** events another device deleted: an invitation's stay gone here when its mail is read again, as one deleted here does */
  dismiss(rows: readonly Pick<EventRecord, "calendarId" | "uid" | "recurrenceId" | "sequence" | "detail">[]): Promise<void>;
  /** another device's change was applied, or what's held or conflicting changed: the windows hear it */
  changed(): void;
  now(): number;
  uuid(): string;
  yieldTurn(): Promise<void>;
  log(level: "info" | "warn", message: string, extra?: unknown): void;
}

export class CalendarSync implements DevicesCalendar {
  readonly registry: KindRegistry;
  private engine: RecordsEngine | null = null;
  /** what this sync keeps (marks, conflicts, candidates), for the account it was read for */
  private meta: { acct: string; map: Map<string, string> } | null = null;
  private loading: Promise<void> | null = null;
  /** a pulled slice's revisions, by family, until its flush */
  private readonly pending = new Map<string, { fam: Fam } & Incoming>();
  /** candidates noted since the last pull ended (their seq is that pull's, given when it ends) */
  private readonly noted = new Set<string>();
  /** this engine's first pull has ended (a calendar's own, marked at a first start, waits for it) */
  private pulledOnce = false;
  /** A restart or a lost reply makes publication uncertain. Keep those ids in the ancestry. */
  private readonly unpublished = new Set<string>();
  private heldNow: readonly HeldRecord[] = [];

  constructor(
    private readonly host: CalendarSyncHost,
    private readonly enabled: () => Promise<boolean>,
  ) {
    const holdOn = { family: null, holdRefused: true as const, whole: true as const };
    const ttlFor = (v: unknown) => (isObject(v) && v.gone === true ? GONE_TTL_MS : undefined);
    const adapter = (kind: string, order: number): KindAdapter => ({
      kind,
      ...holdOn,
      order,
      ttlFor,
      reconcileRows,
      publishing: (entries) => this.publishing(entries),
      applyRemote: (c) => this.applyRemote(c),
      flush: () => this.flush(),
    });
    this.registry = new KindRegistry().register(adapter(CAL_KIND, 0)).register(adapter(CAL_EVENT_KIND, 1)).register({ kind: CAL_ACK_KIND, ...holdOn, order: 2, applyRemote: async () => {} });
  }

  // ───────────────────────────── Devices' side ─────────────────────────────

  on(): Promise<boolean> {
    return this.enabled();
  }

  /**
   * The calendar's engine starts (or stops: null). The first time for an account, every family here is marked as never
   * synced, before the engine's first pull, so a page that brings one of them records this device's own first.
   */
  async running(engine: RecordsEngine | null): Promise<void> {
    this.engine = engine;
    // read again at each start: a sign-out cleared what was kept, whatever was read before
    this.pending.clear();
    this.unpublished.clear();
    this.noted.clear();
    this.pulledOnce = false;
    // what an engine held is its own: the next one holds again what it can't send (Astra's review, 8)
    this.heldNow = [];
    this.host.changed();
    if (!engine) return;
    // An in-progress family owns its metadata through keep(), even if the engine stopped meanwhile.
    await this.host.write(async () => {
      if (this.engine !== engine) return;
      this.meta = null;
      await this.load();
      if (!this.has(K.seeded)) await this.seed();
      for (const [k] of this.metaEntries()) {
        if (k.startsWith("f:")) await this.recoverFold(engine, k.slice(2));
      }
    });
    if (this.engine !== engine) return;
    void this.host.write(() => this.catchUp()).catch((error: unknown) => this.failed("calendar sync: local changes couldn't be recorded", error));
  }

  held(records: readonly HeldRecord[]): void {
    this.heldNow = records;
    this.host.changed();
  }

  /** a pull finished: this device acknowledges what it brought; superseded revisions every device has are marked gone */
  pulled(): void {
    const engine = this.engine;
    if (!engine) return;
    // what this pull noted is superseded by the seq it ended at (taken now: the next pull's notes aren't this one's)
    const seq = engine.seq;
    const settled = [...this.noted];
    this.noted.clear();
    void this.host.write(() => this.afterPull(engine, seq, settled)).catch((error: unknown) => this.failed("calendar sync: after a pull", error));
  }

  // ───────────────────────────── what the calendar asks ─────────────────────────────

  /**
   * The calendar's store with its Terno calendars' changes tracked: each family is marked before the write and recorded
   * after it (at once while syncing runs, in turn with the calendar's writes; otherwise at the next start).
   */
  track(store: () => CalendarStore): CalendarStore {
    // the store's calendar is made on demand: read at each call, never kept
    const inner = {
      calendars: () => store().calendars(),
      calendar: (id: number) => store().calendar(id),
      event: (id: number) => store().event(id),
    };
    const touched = async (fams: Fam[], write: () => Promise<unknown>) => {
      if (fams.length) await this.mark(fams);
      const out = await write();
      if (fams.length && this.engine) void this.host.write(() => this.settle(fams)).catch((error: unknown) => this.failed("calendar sync: a change couldn't be recorded", error));
      return out;
    };
    const locals = async (): Promise<Map<number, CalendarRecord>> => new Map((await inner.calendars()).filter((c) => c.source === "local").map((c) => [c.id, c]));
    const eventFams = async (calendarIds: Iterable<{ calendarId: number; uid: string }>): Promise<Fam[]> => {
      const cals = await locals();
      const out = new Map<string, Fam>();
      for (const e of calendarIds) {
        const cal = cals.get(e.calendarId);
        if (cal) {
          const fam: Fam = { kind: CAL_EVENT_KIND, cal: cal.syncId, uid: e.uid };
          out.set(famId(fam), fam);
        }
      }
      return [...out.values()];
    };
    const removed = async (ids: readonly number[]) => (await Promise.all(ids.map((id) => inner.event(id)))).filter((e): e is EventRecord => e !== null);
    return {
      ...inner,
      eventsByUid: (calendarId, uid) => store().eventsByUid(calendarId, uid),
      eventByRemote: (calendarId, remoteId) => store().eventByRemote(calendarId, remoteId),
      eventsOfMessages: (ids) => store().eventsOfMessages(ids),
      scanEvents: (calendarId) => store().scanEvents(calendarId),
      eventKeys: (calendarId) => store().eventKeys(calendarId),
      extendInstances: (eventId, instances, expandedTo) => store().extendInstances(eventId, instances, expandedTo),
      range: (fromMs, toMs, calendarIds, options) => store().range(fromMs, toMs, calendarIds, options),
      // the order is this device's own (plan 534)
      reorderCalendars: (ids) => store().reorderCalendars(ids),
      seriesToExtend: (beforeMs, limit) => store().seriesToExtend(beforeMs, limit),
      removeCalendar: async (id) => {
        const c = (await locals()).get(id);
        if (!c || c.primary || !isExtraCalendar(c.syncId)) return store().removeCalendar(id);
        // Retire each event through the usual revision path, so concurrent edits remain recoverable.
        const uids = new Set((await store().eventKeys(id)).map((e) => e.uid));
        const events: Fam[] = [...uids].map((uid) => ({ kind: CAL_EVENT_KIND, cal: c.syncId, uid }));
        await touched([...events, { kind: CAL_KIND, cal: c.syncId }], () => store().removeCalendar(id));
      },
      createCalendar: async (input) => {
        if (input.source !== "local") return store().createCalendar(input);
        await this.load();
        const fam: Fam = { kind: CAL_KIND, cal: input.syncId };
        if (isExtraCalendar(input.syncId)) return (await touched([fam], () => store().createCalendar(input))) as CalendarRecord;
        if (this.has(K.seeded) && !this.dirty(fam)) await this.writeMeta([{ k: K.dirty(famId(fam)), v: JOIN }]);
        const cal = await store().createCalendar(input);
        // Account defaults must see the shared name before they can be published, even after pairing.
        if (this.engine && this.pulledOnce) void this.engine.pull();
        return cal;
      },
      updateCalendar: async (id, patch) => {
        const cal = (await locals()).get(id);
        if (!cal || (["name", "color", "zone"] as const).every((k) => patch[k] === undefined || patch[k] === cal[k])) return store().updateCalendar(id, patch);
        return (await touched([{ kind: CAL_KIND, cal: cal.syncId }], () => store().updateCalendar(id, patch))) as CalendarRecord;
      },
      saveEvent: async (input, instances, expandedTo) => (await touched(await eventFams([input]), () => store().saveEvent(input, instances, expandedTo))) as EventRecord,
      removeEvent: async (id) => void (await touched(await eventFams(await removed([id])), () => store().removeEvent(id))),
      writeEvents: async (saves, remove = []) => (await touched(await eventFams([...saves.map((s) => s.input), ...(await removed(remove))]), () => store().writeEvents(saves, remove))) as EventRecord[],
    };
  }

  /** an event's other version from another device, while the two are told apart (null: none, or syncing doesn't run) */
  async conflictOf(calendar: CalendarRecord, uid: string): Promise<CalendarDeviceConflict | null> {
    if (calendar.source !== "local" || !this.engine) return null;
    await this.load();
    const fam: Fam = { kind: CAL_EVENT_KIND, cal: calendar.syncId, uid };
    const c = this.conflict(fam);
    if (!c) return null;
    const tips = new Map(tipsOf((await this.revisions(fam)).values()).map((t) => [t.id, t]));
    const mine = tips.get(c.mine);
    const theirs = tips.get(c.theirs);
    if (!mine || !theirs) return null;
    return "deleted" in theirs.content ? "deleted" : "deleted" in mine.content ? "deletedHere" : "changed";
  }

  /**
   * Keep mine or use theirs: a revision naming the two shown (and any tip saying the same as either), saying the one
   * picked, in turn with the calendar's writes (the caller's). A third device's version stays a tip, and is asked about
   * next (Astra's review, 3). The pick is kept first, so one cut off is finished at the next start (Astra's review, 4).
   * Needs syncing to run: the revision is the account's.
   */
  async resolve(calendar: CalendarRecord, uid: string, keep: "mine" | "theirs"): Promise<void> {
    const engine = this.engine;
    if (!engine || calendar.source !== "local") throw new RpcError("BAD_REQUEST", L("calendar.deviceConflict.paused"));
    await this.load();
    const fam: Fam = { kind: CAL_EVENT_KIND, cal: calendar.syncId, uid };
    await this.recoverFold(engine, famId(fam));
    if (!this.conflict(fam)) return;
    const pending = this.meta?.map.get(K.resolving(famId(fam)));
    if (pending) {
      const r = parseResolution(pending);
      if (r) return this.finishResolving(fam, engine, r);
    }
    // what was changed here since is recorded first (it's "mine")
    if (this.dirty(fam)) await this.record(fam, engine);
    const c = this.conflict(fam);
    const revs = await this.revisions(fam);
    const mine = c && revs.get(c.mine);
    const theirs = c && revs.get(c.theirs);
    if (!mine || !theirs || mine.gone || theirs.gone) return;
    const from = tipsOf(revs.values()).filter((t) => t.text === mine.text || t.text === theirs.text);
    const r: Resolution = { rev: this.newId(), from: from.map((t) => t.id), pick: (keep === "mine" ? mine : theirs).id };
    await this.writeMeta([{ k: K.resolving(famId(fam)), v: JSON.stringify(r) }]);
    await this.finishResolving(fam, engine, r);
    this.host.changed();
  }

  /** what Settings → Calendar says of syncing (null: nothing to say) */
  info(): CalendarSyncInfo | null {
    if (!this.heldNow.length) return null;
    return { held: this.heldNow.length, full: this.heldNow.some((h) => h.reason === "calendar_full") };
  }

  /** Try again: what's held goes on the next push */
  retry(): void {
    this.engine?.changed();
  }

  // ───────────────────────────── applying another device's ─────────────────────────────

  private async applyRemote(c: RemoteChange): Promise<void> {
    if (c.deleted) return;
    const parsed = parseKey(c.kind, c.key);
    if (!parsed) throw new InvalidRecord();
    const rev = readRev(c.kind, c.key, parsed.rev, c.hlc, c.value);
    if (rev === null) throw new InvalidRecord();
    const id = famId(parsed.fam);
    const p = this.pending.get(id) ?? { fam: parsed.fam, revs: new Map<string, Rev>(), rows: [] };
    p.revs.set(parsed.rev, rev);
    p.rows.push({ kind: c.kind, key: c.key, hlc: c.hlc, deleted: false, value: c.value, holds: c.holds });
    this.pending.set(id, p);
  }

  /**
   * A slice's revisions: each family settled and kept in the mirror in one turn of the calendar's writes (calendars first:
   * an event's calendar is made before it), so a change made here never sees one applied and not kept, and a stop while
   * the slice waited applies and keeps nothing of it: the engine keeps none of its page either (Astra's review, 1).
   */
  private async flush(): Promise<void> {
    const engine = this.engine;
    if (!engine || engine.stopped) throw new Stopped();
    if (!this.pending.size) return;
    const batch = [...this.pending.values()].sort((a, b) => (a.fam.kind === b.fam.kind ? 0 : a.fam.kind === CAL_KIND ? -1 : 1));
    this.pending.clear();
    await this.load();
    await this.host.write(async () => {
      const settled: (typeof batch)[number][] = [];
      try {
        for (const p of batch) {
          if (engine.stopped || this.engine !== engine) throw new Stopped();
          await this.settleOne(p.fam, engine, p);
          settled.push(p);
        }
      } finally {
        // what was settled is kept, also when a stop cut the slice short (a change made here next is made from it)
        if (settled.length) await this.keep(engine, settled);
      }
    });
    this.host.changed();
  }

  /** families brought up to date from the mirror (a change made here, a start, a first pull's end) */
  private async settle(fams: readonly Fam[]): Promise<void> {
    for (const [i, fam] of fams.entries()) {
      if (i % 25 === 24) await this.host.yieldTurn();
      const engine = this.engine;
      if (!engine) throw new Stopped();
      await this.settleOne(fam, engine);
    }
  }

  /**
   * A family brought up to date: a change made here and not yet recorded goes first (made from what was showing), then
   * the tips (the mirror's and a slice's own) decide what shows: one, applied; an event's two, told apart (this device's
   * kept showing); a calendar's two, the newest. One that can't be applied is logged and left as it is.
   */
  private async settleOne(fam: Fam, engine: RecordsEngine, incoming?: Incoming): Promise<void> {
    try {
      await this.bring(fam, engine, incoming);
    } catch (error) {
      if (!(error instanceof InvalidRecord || (error instanceof RpcError && (error.code === "BAD_REQUEST" || error.code === "NOT_FOUND")))) throw error;
      this.host.log("warn", `calendar sync: a ${fam.kind} family couldn't be applied`, error.message);
    }
  }

  private async bring(fam: Fam, engine: RecordsEngine, incoming?: Incoming): Promise<void> {
    const id = famId(fam);
    await this.recoverFold(engine, id);
    const pending = this.meta?.map.get(K.resolving(id));
    const resolution = pending && parseResolution(pending);
    if (resolution) await this.finishResolving(fam, engine, resolution);
    const mark = this.dirty(fam);
    if (mark === JOIN) {
      // a calendar's own as this device made it at its first start: the account's wins, if it has one (Astra's review, 10)
      if (tipsOf((await this.revisions(fam, incoming?.revs)).values()).length) await this.writeMeta([{ k: K.dirty(id), v: null }]);
      else if (this.pulledOnce) await this.record(fam, engine);
    } else if (mark) await this.record(fam, engine);
    const revs = await this.prune(fam, engine, await this.revisions(fam, incoming?.revs));
    await this.decide(fam, revs);
    if (fam.kind === CAL_KIND) {
      // a calendar here now: the events that came before it are shown (Astra's review, 2)
      if (await this.calendarOf(fam.cal)) for (const waiting of this.waitingOf(fam.cal)) await this.settleOne(waiting, engine);
    } else {
      const waits = revs.size > 0 && !(await this.calendarOf(fam.cal)) && tipsOf(revs.values()).some((r) => !("deleted" in r.content));
      if (waits !== this.has(K.waiting(id))) await this.writeMeta([{ k: K.waiting(id), v: waits ? "1" : null }]);
    }
  }

  /**
   * A slice's records of settled families, kept in the mirror; the revisions they supersede are noted, kept with them so
   * a quit before the pull ends never loses one (Astra's review, 5); their seq is given when the pull ends (`pulled`)
   */
  private async keep(engine: RecordsEngine, settled: readonly ({ fam: Fam } & Incoming)[]): Promise<void> {
    const writes = new Map<string, string | null>();
    if (!this.has(K.ackPending)) writes.set(K.ackPending, "1");
    for (const { fam: { kind }, revs } of settled) for (const r of revs.values()) {
      if (r.gone) {
        const k = K.candidate(kind, r.key);
        this.noted.delete(k);
        if (this.has(k) || writes.has(k)) writes.set(k, null);
        continue;
      }
      for (const parent of r.parents) {
        const k = K.candidate(kind, prefixOf(r.key) + parent);
        if (this.has(k) || writes.has(k)) continue;
        this.noted.add(k);
        writes.set(k, JSON.stringify({ by: r.by }));
      }
    }
    await this.writeMeta([...writes].map(([k, v]) => ({ k, v })));
    await this.host.store.syncRecords.put(engine.acct, settled.flatMap((p) => p.rows), this.host.now());
  }

  private async decide(fam: Fam, revs: ReadonlyMap<string, Rev>): Promise<void> {
    const id = famId(fam);
    const tips = tipsOf(revs.values());
    const had = this.conflict(fam);
    const distinct = new Map<string, Rev[]>();
    for (const t of tips) distinct.set(t.text, [...(distinct.get(t.text) ?? []), t]);
    if (distinct.size <= 1 || fam.kind === CAL_KIND) {
      if (had) await this.writeMeta([{ k: K.conflict(id), v: null }]);
      if (!tips.length) return;
      const win = (fam.kind === CAL_KIND && isExtraCalendar(fam.cal) && tips.find((t) => "deleted" in t.content)) || newest(tips);
      if ((await this.localText(fam)) !== win.text) {
        if (await this.apply(fam, win.content) === "deferred") return;
      } else await this.dismissMissing(fam, win.content);
      if (this.has(K.deferred(id))) await this.writeMeta([{ k: K.deferred(id), v: null }]);
      return;
    }
    const local = await this.localText(fam);
    if (this.has(K.deferred(id))) await this.writeMeta([{ k: K.deferred(id), v: null }]);
    const ids = new Set(tips.map((t) => t.id));
    let mine: Rev;
    let theirs: Rev;
    const keptMine = had && ids.has(had.mine) ? revs.get(had.mine)! : null;
    const keptTheirs = had && ids.has(had.theirs) ? revs.get(had.theirs)! : null;
    if (keptMine && keptTheirs && keptMine.text !== keptTheirs.text) {
      // told apart already: the same two, whatever changed of what shows
      mine = keptMine;
      theirs = keptTheirs;
    } else {
      const byText = (text: string | null) => (text === null ? [] : (distinct.get(text) ?? []));
      // mine: what shows here (if it's a tip), else what was mine, else the newest that isn't a deletion
      const live = tips.filter((t) => !("deleted" in t.content));
      mine = newest(byText(local).length ? byText(local) : keptMine ? [keptMine] : live.length ? live : [...tips]);
      const others = tips.filter((t) => t.text !== mine.text);
      const othersLive = others.filter((t) => !("deleted" in t.content));
      theirs = newest(othersLive.length ? othersLive : others);
    }
    // a deletion here against a change elsewhere: the change shows (a deleted event can't show its banner), also when it
    // was deleted here after the two were told apart (Astra's review, 7)
    const showing = "deleted" in mine.content ? theirs : mine;
    if (local !== showing.text) await this.apply(fam, showing.content);
    if (!had || had.mine !== mine.id || had.theirs !== theirs.id) await this.writeMeta([{ k: K.conflict(id), v: JSON.stringify({ mine: mine.id, theirs: theirs.id } satisfies Conflict) }]);
  }

  /** a family's revisions: the mirror's, a slice's own over them */
  private async revisions(fam: Fam, incoming?: ReadonlyMap<string, Rev>): Promise<Map<string, Rev>> {
    const acct = this.host.account();
    const out = new Map<string, Rev>();
    if (!acct) return out;
    const prefix = famPrefix(fam);
    for (let after: string | null = prefix; ; ) {
      const page: SyncRecord[] = await this.host.store.syncRecords.listByKind(calendarScope(acct), fam.kind, after, PAGE);
      const mine = page.filter((r) => r.key.startsWith(prefix));
      for (const r of mine) {
        if (r.deleted) continue;
        const rev = readRev(r.kind, r.key, r.key.slice(prefix.length), r.hlc, r.value);
        if (rev) out.set(rev.id, rev);
      }
      if (mine.length < page.length || page.length < PAGE) break;
      after = page.at(-1)!.key;
    }
    for (const [rev, r] of incoming ?? []) out.set(rev, r);
    return out;
  }

  /**
   * A family's history kept bounded here (Astra's review, 12): a superseded revision's marker past its lifetime (the
   * server has let it go) is forgotten, unless it still names a revision that isn't superseded (it keeps that one from
   * showing as a tip) or it's still queued to go.
   */
  private async prune(fam: Fam, engine: RecordsEngine, revs: Map<string, Rev>): Promise<Map<string, Rev>> {
    const now = engine.serverNow();
    const old = [...revs.values()].filter((r) => r.gone && expired(r, now) && r.parents.every((p) => revs.get(p)?.gone !== false));
    if (!old.length) return revs;
    const queued = new Set((await this.host.store.syncRecords.outbox.queued(engine.acct, old.map((r) => ({ kind: fam.kind, key: r.key })))).map((q) => q.key));
    const going = old.filter((r) => !queued.has(r.key));
    if (!going.length) return revs;
    await this.host.store.syncRecords.forget(engine.acct, going.map((r) => ({ kind: fam.kind, key: r.key })));
    for (const r of going) revs.delete(r.id);
    return revs;
  }

  // ───────────────────────────── this device's changes ─────────────────────────────

  /**
   * Every Terno family here marked as never synced (an account's first start), before its first pull. A calendar's own
   * name, colour and zone are marked to go only if the account has none of it (Astra's review, 10): a device joining
   * never puts the defaults it made over a calendar named elsewhere.
   */
  private async seed(): Promise<void> {
    if (this.has(K.seeded)) return;
    const writes: { k: string; v: string }[] = [];
    for (const cal of await this.host.store.calendar.calendars()) {
      if (cal.source !== "local") continue;
      writes.push({ k: K.dirty(famId({ kind: CAL_KIND, cal: cal.syncId })), v: JOIN });
      const uids = new Set((await this.host.store.calendar.eventKeys(cal.id)).map((k) => k.uid));
      for (const uid of uids) writes.push({ k: K.dirty(famId({ kind: CAL_EVENT_KIND, cal: cal.syncId, uid })), v: "1" });
      await this.host.yieldTurn();
    }
    await this.writeMeta([...writes, { k: K.seeded, v: "1" }]);
  }

  /**
   * At a start: a pick cut off is finished, then what was changed while syncing didn't run (and a first start's
   * families) is recorded, a slice at a time. A calendar's own marked at a first start waits for the first pull.
   */
  private async catchUp(): Promise<void> {
    const keys = [...(this.meta?.map.entries() ?? [])];
    for (const [k, v] of keys.filter(([k]) => k.startsWith("r:"))) {
      const engine = this.engine;
      const fam = famOfId(k.slice(2));
      const r = parseResolution(v);
      if (!engine) return;
      if (fam && r) await this.finishResolving(fam, engine, r);
      else await this.writeMeta([{ k, v: null }]);
    }
    // The local change may already be recorded when applying the visible side of a conflict failed.
    const ids = new Set(keys.filter(([k, v]) => (k.startsWith("d:") && v !== JOIN) || k.startsWith("c:")).map(([k]) => k.slice(2)));
    const marked = [...ids].flatMap((id) => famOfId(id) ?? []);
    marked.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === CAL_KIND ? -1 : 1));
    for (const fam of marked) {
      if (!this.engine) return;
      await this.settle([fam]);
      await this.host.yieldTurn();
    }
    if (marked.length) this.host.changed();
  }

  private async mark(fams: readonly Fam[]): Promise<void> {
    await this.load();
    // nothing is tracked before the account's first start: its seed marks every family then
    if (!this.meta || !this.has(K.seeded)) return;
    // a change made here outranks a first start's mark (the person's own name for a calendar goes)
    const writes = fams.filter((f) => this.dirty(f) !== "1").map((f) => ({ k: K.dirty(famId(f)), v: "1" }));
    if (writes.length) await this.writeMeta(writes);
  }

  private dirty(fam: Fam): string | null {
    return this.meta?.map.get(K.dirty(famId(fam))) ?? null;
  }

  /**
   * A marked family's revision, when what's here says something no tip does, made from what showed here: the side kept
   * here when two are told apart, else every tip. A family's first is recorded before any page that names it is applied
   * (the seed marks every family before the first pull; a page's flush records a marked one first), so one never synced
   * names nothing of another device's.
   */
  private async record(fam: Fam, engine: RecordsEngine): Promise<void> {
    const local = await this.localContent(fam);
    const revs = await this.revisions(fam);
    const tips = tipsOf(revs.values());
    const writes: { k: string; v: string | null }[] = [{ k: K.dirty(famId(fam)), v: null }];
    // nothing new: what a tip says, or a deletion of what the account never had
    if (local && !tips.some((t) => t.text === contentKey(local)) && !("deleted" in local && !tips.length)) {
      const c = this.conflict(fam);
      const kept = c && tips.some((t) => t.id === c.mine);
      const rev = this.newId();
      await this.revise(fam, engine, rev, kept ? [c.mine] : tips.map((t) => t.id), revs, local);
      if (kept) writes.push({ k: K.conflict(famId(fam)), v: JSON.stringify({ ...c, mine: rev }) });
    }
    await this.writeMeta(writes);
  }

  /**
   * A revision written, made from `from`. One of them this device made that hasn't left it (queued, or held: too large,
   * refused) is folded in: the new one names what it was made from too, so no other device sees the two as apart, and
   * it's taken out of the queue (Astra's review, 8 and 12). What's held is tried again with the change.
   */
  private async revise(fam: Fam, engine: RecordsEngine, rev: string, from: readonly string[], revs: ReadonlyMap<string, Rev>, content: Content): Promise<void> {
    const previous = from.flatMap((id) => revs.get(id) ?? []);
    // Another device can receive only the final version of a series, with a deleted override already missing.
    if (!("props" in content)) {
      const live = new Set("rows" in content ? content.rows.map((r) => r.recurrenceId) : []);
      const removed = new Map<string, Dismissed>();
      const remember = (d: Dismissed) => {
        if (live.has(d.recurrenceId)) return;
        const old = removed.get(d.recurrenceId);
        if (!old || old.sequence < d.sequence || (old.sequence === d.sequence && (old.stampMs ?? -Infinity) < (d.stampMs ?? -Infinity))) {
          removed.set(d.recurrenceId, d);
        }
      };
      for (const parent of [content, ...previous.map((r) => r.content)]) {
        if ("props" in parent) continue;
        parent.dismissed?.forEach(remember);
        if ("rows" in parent) for (const row of parent.rows) {
          if (row.detail.invitation === undefined || live.has(row.recurrenceId)) continue;
          const { sequence, stampMs } = appliedRevision(row);
          remember({ recurrenceId: row.recurrenceId, sequence, stampMs: Number.isFinite(stampMs) ? stampMs : null });
        }
      }
      if (removed.size) content = { ...content, dismissed: [...removed.values()].slice(-DISMISSED_MAX) };
    }
    const own = previous.filter((r) => !r.gone && r.by === engine.installId);
    const queued = own.length ? await this.host.store.syncRecords.outbox.queued(engine.acct, own.map((r) => ({ kind: fam.kind, key: r.key }))) : [];
    const unsent = own.filter((r) => queued.some((q) => q.key === r.key));
    const folded = new Set(unsent.filter((r) => this.unpublished.has(r.key)).map((r) => r.id));
    const parents = [...new Set([...from.filter((id) => !folded.has(id)), ...unsent.flatMap((r) => r.parents)])];
    const k = K.fold(famId(fam));
    // Retire only after the replacement is durable. A quit before either half replays from the marker.
    const forget = unsent.filter((r) => folded.has(r.id)).map((r) => r.key);
    if (queued.length) await this.writeMeta([{ k, v: JSON.stringify({ rev, queued }) }]);
    const key = famPrefix(fam) + rev;
    await engine.writeLocal(fam.kind, key, { value: valueOf(parents, engine.installId, content) });
    if (engine.stopped) throw new Stopped();
    this.unpublished.add(key);
    if (queued.length) {
      await this.retire(engine, queued, forget);
      await this.writeMeta([{ k, v: null }]);
    }
    engine.changed();
  }

  private async recoverFold(engine: RecordsEngine, id: string): Promise<void> {
    const k = K.fold(id);
    const v = this.meta?.map.get(k);
    if (!v) return;
    const fam = famOfId(id);
    const fold = parseJson(v);
    if (fam && isObject(fold) && str(fold.rev) && Array.isArray(fold.queued)) {
      const queued = fold.queued.filter((q): q is SyncOutboxRef => isObject(q) && q.kind === fam.kind && str(q.key) && q.key.startsWith(famPrefix(fam)) && typeof q.version === "number");
      const row = await this.host.store.syncRecords.get(engine.acct, fam.kind, famPrefix(fam) + fold.rev);
      if (row) {
        const parents = readRev(row.kind, row.key, fold.rev, row.hlc, row.value)?.parents ?? [];
        const forget = queued.filter((q) => !parents.includes(q.key.slice(famPrefix(fam).length))).map((q) => q.key);
        await this.retire(engine, queued, forget);
      }
    }
    await this.writeMeta([{ k, v: null }]);
  }

  private async retire(engine: RecordsEngine, queued: readonly SyncOutboxRef[], forget: readonly string[]): Promise<void> {
    const store = this.host.store.syncRecords;
    await store.outbox.ack(engine.acct, queued);
    // An in-flight parent may already be on the server. Keep its mirror until compaction publishes its marker.
    const folded = queued.filter((q) => forget.includes(q.key));
    if (folded.length) await store.forget(engine.acct, folded);
    for (const q of queued) this.unpublished.delete(q.key);
  }

  /** Serialize dispatch with edits. The server's acknowledgement is also evidence of supersession on this device. */
  private async publishing(entries: readonly SyncOutboxEntry[]) {
    const engine = this.engine;
    const first = await this.host.write(async () => {
      if (!engine || engine.stopped || this.engine !== engine) return [];
      for (const entry of entries) {
        const parsed = parseKey(entry.kind, entry.key);
        if (parsed && this.has(K.fold(famId(parsed.fam)))) await this.bring(parsed.fam, engine);
      }
      return entries.filter((e) => this.unpublished.delete(e.key));
    });
    return async (seq: number | null) => this.host.write(async () => {
      if (!engine || engine.stopped || this.engine !== engine) return;
      if (seq === null) {
        const queued = await this.host.store.syncRecords.outbox.queued(engine.acct, first);
        for (const q of queued) this.unpublished.add(q.key);
        return;
      }
      const writes = new Map<string, string>();
      for (const e of entries) {
        const row = await engine.current(e.kind, e.key);
        if (!row || row.hlc !== e.hlc) continue;
        const value = parseJson(row.value);
        if (!isObject(value) || value.gone || !Array.isArray(value.p)) continue;
        for (const id of value.p.filter(str)) {
          const k = K.candidate(e.kind, prefixOf(e.key) + id);
          if (!this.has(k)) writes.set(k, JSON.stringify({ by: engine.installId, seq }));
        }
      }
      if (writes.size) {
        await this.writeMeta([...writes].map(([k, v]) => ({ k, v })));
        await this.compact(engine);
      }
    });
  }

  /** a pick written (unless it was before a stop) and shown; the family decided again (a third version asks next) */
  private async finishResolving(fam: Fam, engine: RecordsEngine, r: Resolution): Promise<void> {
    let revs = await this.revisions(fam);
    const picked = revs.get(r.pick);
    // An edit after a failed pick descends from the pick, never from a third, unseen tip.
    if (this.dirty(fam)) {
      const local = await this.localContent(fam);
      if (!local) return;
      const made = revs.get(r.rev);
      if (!made || made.text !== contentKey(local)) {
        await this.revise(fam, engine, this.newId(), made ? [r.rev] : r.from, revs, local);
      }
      await this.writeMeta([{ k: K.resolving(famId(fam)), v: null }, { k: K.dirty(famId(fam)), v: null }]);
      await this.decide(fam, await this.revisions(fam));
      return;
    }
    if (!revs.has(r.rev) && picked && !picked.gone) {
      await this.revise(fam, engine, r.rev, r.from, revs, picked.content);
      revs = await this.revisions(fam);
    }
    const made = revs.get(r.rev);
    if (made && !made.gone && (await this.localText(fam)) !== made.text) await this.apply(fam, made.content);
    await this.decide(fam, revs);
    await this.writeMeta([{ k: K.resolving(famId(fam)), v: null }]);
  }

  /** what's here of a family (null: its calendar isn't a Terno one here) */
  private async localContent(fam: Fam): Promise<Content | null> {
    const cal = await this.calendarOf(fam.cal);
    if (!cal) return isExtraCalendar(fam.cal) && (fam.kind === CAL_KIND || this.dirty(fam)) ? { deleted: true } : null;
    if (fam.kind === CAL_KIND) return { props: propsOf(cal) };
    const rows = await this.host.store.calendar.eventsByUid(cal.id, fam.uid);
    return rows.length ? { rows: rows.map(rowOf) } : { deleted: true };
  }

  private async localText(fam: Fam): Promise<string | null> {
    const c = await this.localContent(fam);
    return c ? contentKey(c) : null;
  }

  private async calendarOf(syncId: string): Promise<CalendarRecord | null> {
    return (await this.host.store.calendar.calendars()).find((c) => c.source === "local" && c.syncId === syncId) ?? null;
  }

  /** the event families of a calendar that came before it */
  private waitingOf(cal: string): Fam[] {
    const prefix = K.waiting(`e|${enc(cal)}|`);
    return [...(this.meta?.map.keys() ?? [])].filter((k) => k.startsWith(prefix)).flatMap((k) => famOfId(k.slice(2)) ?? []);
  }

  private async dismissMissing(fam: Fam, content: Content): Promise<void> {
    if (fam.kind !== CAL_EVENT_KIND || !("dismissed" in content) || !content.dismissed?.length) return;
    const cal = await this.calendarOf(fam.cal);
    if (!cal) return;
    await this.host.dismiss(content.dismissed.map(({ recurrenceId, sequence, stampMs }) => ({
      calendarId: cal.id, uid: fam.uid, recurrenceId, sequence, detail: { invitation: { sequence, stampMs } },
    })));
  }

  /**
   * A revision's content written here, untracked (it's the account's already). Events deleted, or occurrences taken off,
   * are dismissed as the calendar's own deletions are, so an invitation's never comes back from its mail (Astra's review, 6).
   */
  private async apply(fam: Fam, content: Content): Promise<void | "deferred"> {
    const store = this.host.store.calendar;
    const now = this.host.now();
    const cal = await this.calendarOf(fam.cal);
    if (fam.kind === CAL_KIND) {
      if ("deleted" in content && cal && !cal.primary && isExtraCalendar(fam.cal)) {
        // Calendar records arrive before events. Only drop the container once every event has settled.
        if (this.host.calendarOpen(cal.id) || (await store.eventKeys(cal.id)).length) return this.defer(fam);
        await store.removeCalendar(cal.id);
      }
      if (!("props" in content)) return;
      if (cal) await store.updateCalendar(cal.id, { ...content.props, now });
      else await this.makeCalendar(fam.cal, content.props);
      return;
    }
    // an event of a calendar this device doesn't have: it waits for it (`settleOne`)
    if (!cal) return;
    const stored = await store.eventsByUid(cal.id, fam.uid);
    if ("deleted" in content && isExtraCalendar(fam.cal)) {
      if (this.host.calendarOpen(cal.id)) return this.defer(fam);
      for (const row of stored) if (await this.host.pendingInvitation(row)) return this.defer(fam);
    }
    await this.dismissMissing(fam, content);
    if ("deleted" in content) {
      await this.host.dismiss(stored);
      if (stored.length) await store.writeEvents([], stored.map((e) => e.id));
      return;
    }
    if (!("rows" in content)) return;
    const keep = new Set(content.rows.map((r) => r.recurrenceId));
    const dropped = stored.filter((e) => !keep.has(e.recurrenceId));
    const inputs = content.rows.map((r) => inputOfRow(r, cal.id, fam.uid, now));
    await writeSeries(store, inputs.find((i) => i.recurrenceId === "") ?? null, inputs.filter((i) => i.recurrenceId !== ""), stored.filter((e) => !dropped.includes(e)), now, dropped.map((e) => e.id));
    if (dropped.length) await this.host.dismiss(dropped);
  }

  private async defer(fam: Fam): Promise<"deferred"> {
    const k = K.deferred(famId(fam));
    if (!this.has(k)) await this.writeMeta([{ k, v: "1" }]);
    return "deferred";
  }

  private async retryDeletions(): Promise<void> {
    const deferred = [...this.metaEntries()].flatMap(([k]) => k.startsWith("defer:") ? famOfId(k.slice(6)) ?? [] : []);
    if (!deferred.length) return;
    deferred.sort((a, b) => Number(a.kind === CAL_KIND) - Number(b.kind === CAL_KIND));
    await this.settle(deferred);
    if (deferred.some((f) => !this.has(K.deferred(famId(f))))) this.host.changed();
  }

  /** Multiple secondary calendars can share a local IMAP account. Only the primary needs an unused slot. */
  private async makeCalendar(syncId: string, props: CalProps): Promise<void> {
    const store = this.host.store.calendar;
    const email = ternoCalendarEmail(syncId);
    const primary = !isExtraCalendar(syncId);
    const [accounts, calendars] = await Promise.all([this.host.store.accounts.list(), store.calendars()]);
    const local = calendars.filter((c) => c.source === "local");
    const account = email ? accounts.find((a) => a.kind === "imap" && normalizeAddress(a.email) === email && (!primary || !local.some((c) => c.primary && c.accountId === a.id))) : undefined;
    await store.createCalendar({ syncId, accountId: account?.id ?? null, source: "local", ...props, primary, position: local.length, now: this.host.now() });
  }

  // ───────────────────────────── acknowledging, compacting ─────────────────────────────

  /**
   * After a pull: what it noted takes the seq it ended at (and any a quit left without one, a later seq: Astra's
   * review, 5); a calendar's own marked at a first start goes if the account had none; this device acknowledges what
   * it brought; superseded revisions every device has are marked gone.
   */
  private async afterPull(engine: RecordsEngine, seq: number, settled: readonly string[]): Promise<void> {
    if (this.engine !== engine || engine.stopped) return;
    await this.load();
    const given = new Set(settled);
    const writes: { k: string; v: string }[] = [];
    for (const [k, v] of this.meta?.map ?? []) {
      if (!k.startsWith("k:") || (!given.has(k) && this.noted.has(k))) continue;
      const noted = parseJson(v);
      if (isObject(noted) && typeof noted.seq !== "number") writes.push({ k, v: JSON.stringify({ ...noted, seq }) });
    }
    await this.writeMeta(writes);
    this.pulledOnce = true;
    const joins = [...(this.meta?.map.entries() ?? [])].filter(([k, v]) => k.startsWith("d:") && v === JOIN).flatMap(([k]) => famOfId(k.slice(2)) ?? []);
    await this.retryDeletions();
    if (joins.length) await this.settle(joins);
    // acknowledged only after a pull that brought revisions: an acknowledgement pulled never asks for another
    if (this.has(K.ackPending) && seq > Number(this.meta?.map.get(K.ack) ?? -1)) {
      await engine.writeLocal(CAL_ACK_KIND, engine.installId, { value: { seq } });
      if (engine.stopped) return;
      await this.writeMeta([{ k: K.ack, v: String(seq) }, { k: K.ackPending, v: null }]);
    }
    if (this.engine !== engine || engine.stopped) return;
    await this.compact(engine);
    await this.sweep(engine);
  }

  /** One bounded page per kind per pull, including families nobody edits again. */
  private async sweep(engine: RecordsEngine): Promise<void> {
    const store = this.host.store.syncRecords;
    const now = engine.serverNow();
    for (const kind of [CAL_KIND, CAL_EVENT_KIND]) {
      if (engine.stopped) return;
      const k = K.sweep(kind);
      const after = this.meta?.map.get(k) ?? null;
      const page = await store.listByKind(engine.acct, kind, after, COMPACT_MAX);
      const families = new Map<string, Fam>();
      for (const row of page) {
        if ((parseHlc(row.hlc)?.wall ?? now) + GONE_TTL_MS > now) continue;
        const parsed = parseKey(kind, row.key);
        if (parsed && readRev(kind, row.key, parsed.rev, row.hlc, row.value)?.gone) families.set(famId(parsed.fam), parsed.fam);
      }
      for (const fam of families.values()) {
        if (engine.stopped) return;
        await this.prune(fam, engine, await this.revisions(fam));
        await this.host.yieldTurn();
      }
      if (after || page.length === COMPACT_MAX) await this.writeMeta([{ k, v: page.length === COMPACT_MAX ? page.at(-1)!.key : null }]);
    }
  }

  /**
   * Superseded revisions every other device has acknowledged past (the device that made the newer one has it) are marked
   * gone, a bounded number a pull. A device that hasn't acknowledged (Calendar off there, an older build) holds them. A
   * revision goes only after what it names (Astra's review, 5): a marker that outlives the one it names would let that
   * one show again as a tip once the marker's time is up.
   */
  private async compact(engine: RecordsEngine): Promise<void> {
    const acct = this.host.account();
    const members = this.host.members();
    const queue = [...(this.meta?.map.entries() ?? [])].filter(([k]) => k.startsWith("k:"));
    if (!acct || !members || !queue.length) return;
    // A prefix of blocked children must not use every pull's budget.
    const after = this.meta?.map.get(K.compactAfter);
    const offset = after ? queue.findIndex(([k]) => k === after) + 1 : 0;
    if (offset) queue.push(...queue.splice(0, offset));
    const acks = new Map<string, number>();
    for (let after: string | null = null; ; ) {
      const page = await this.host.store.syncRecords.listByKind(calendarScope(acct), CAL_ACK_KIND, after, PAGE);
      for (const r of page) {
        const v = parseJson(r.value);
        if (!r.deleted && isObject(v) && typeof v.seq === "number") acks.set(r.key, v.seq);
      }
      if (page.length < PAGE) break;
      after = page.at(-1)!.key;
    }
    let wrote = false;
    const retried = new Set<string>();
    const writes = new Map<string, string | null>();
    try {
      for (let steps = 0; queue.length && steps < COMPACT_MAX && !engine.stopped; steps++) {
        writes.set(K.compactAfter, queue[0]![0]);
        if (await this.compactOne(engine, acct, members, acks, queue, retried, writes)) wrote = true;
      }
    } finally {
      if (!queue.length) writes.set(K.compactAfter, null);
      await this.writeMeta([...writes].map(([k, v]) => ({ k, v })));
    }
    if (wrote) engine.changed();
  }

  /** one noted revision marked gone if it can go (what it names first); true: a marker was written */
  private async compactOne(engine: RecordsEngine, acct: string, members: readonly string[], acks: ReadonlyMap<string, number>, queue: [string, string][], retried: Set<string>, writes: Map<string, string | null>): Promise<boolean> {
    const [k, v] = queue.shift()!;
    const noted = parseJson(v);
    if (!isObject(noted)) {
      writes.set(k, null);
      return false;
    }
    // its seq is given when the pull that noted it ends
    if (typeof noted.seq !== "number") return false;
    // every device but this one and the one that made the newer revision (both have it) has pulled past it
    const bound = noted.seq;
    if (!members.every((m) => m === engine.installId || m === noted.by || (acks.get(m) ?? -1) >= bound)) return false;
    const [kind, ...rest] = k.slice(2).split("|");
    const key = rest.join("|");
    const row = await this.host.store.syncRecords.get(calendarScope(acct), kind!, key);
    const value = row && !row.deleted ? parseJson(row.value) : null;
    if (!isObject(value) || value.gone === true) {
      writes.set(k, null);
      return false;
    }
    const parents = Array.isArray(value.p) ? value.p.filter(str) : [];
    // what it names that isn't superseded yet goes first (it's superseded too: by this one), then this one again
    const live = (await this.host.store.syncRecords.getMany(calendarScope(acct), parents.map((p) => ({ kind: kind!, key: prefixOf(key) + p })))).filter((r) => !r.deleted && (parseJson(r.value) as { gone?: unknown } | null)?.gone !== true);
    if (live.length) {
      const first = live.map((r) => K.candidate(kind!, r.key)).filter((c) => !this.has(c) && !writes.has(c));
      for (const c of first) writes.set(c, v);
      queue.unshift(...first.map((c): [string, string] => [c, v]));
      if (!retried.has(k)) queue.push([k, v]);
      retried.add(k);
      return false;
    }
    // its parents stay named: an older revision superseded later never shows as a tip again
    await engine.writeLocal(kind!, key, { value: { gone: true, p: parents } });
    if (engine.stopped) return false;
    writes.set(k, null);
    return true;
  }

  // ───────────────────────────── what this sync keeps ─────────────────────────────

  private async load(): Promise<void> {
    const acct = this.host.account();
    if (!acct) {
      this.meta = null;
      return;
    }
    if (this.meta?.acct === acct) return;
    this.loading ??= (async () => {
      const map = await this.host.store.syncRecords.state.all(calendarMetaScope(acct));
      this.meta = { acct, map };
    })().finally(() => (this.loading = null));
    await this.loading;
  }

  private metaEntries() {
    return this.meta?.map.entries() ?? [];
  }

  private has(k: string): boolean {
    return this.meta?.map.has(k) ?? false;
  }

  private conflict(fam: Fam): Conflict | null {
    const v = parseJson(this.meta?.map.get(K.conflict(famId(fam))) ?? "null");
    return isObject(v) && str(v.mine) && str(v.theirs) ? { mine: v.mine, theirs: v.theirs } : null;
  }

  private async writeMeta(writes: readonly { k: string; v: string | null }[]): Promise<void> {
    const meta = this.meta;
    if (!writes.length) return;
    if (!meta) throw new Stopped();
    await this.host.store.syncRecords.state.set(calendarMetaScope(meta.acct), writes);
    for (const w of writes) {
      if (w.v === null) meta.map.delete(w.k);
      else meta.map.set(w.k, w.v);
    }
  }

  private newId(): string {
    return this.host.uuid().replace(/-/g, "");
  }

  /** a step that failed: a stop says nothing (what it would have done is kept for the next start) */
  private failed(message: string, error: unknown): void {
    if (!(error instanceof Stopped)) this.host.log("warn", message, error instanceof Error ? error.name : error);
  }
}

function parseResolution(v: string): Resolution | null {
  const r = parseJson(v);
  return isObject(r) && str(r.rev) && str(r.pick) && Array.isArray(r.from) && r.from.every(str) ? { rev: r.rev, from: r.from, pick: r.pick } : null;
}

function inputOfRow(r: Row, calendarId: number, uid: string, now: number): EventInput {
  return {
    syncId: r.syncId,
    calendarId,
    uid,
    recurrenceId: r.recurrenceId,
    start: r.start,
    end: r.end,
    allDay: r.allDay,
    firstMs: r.firstMs,
    rrule: r.rrule,
    untilMs: r.untilMs,
    status: r.status as EventInput["status"],
    myAnswer: r.myAnswer as EventInput["myAnswer"],
    busy: r.busy,
    title: r.title,
    location: r.location,
    organizer: r.organizer,
    sequence: r.sequence,
    detail: r.detail,
    now,
  };
}
