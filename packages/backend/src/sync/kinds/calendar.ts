import type { CalendarDeviceConflict, CalendarSyncInfo } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import type { CalendarRecord, CalendarStore, EventInput, EventRecord, MailStore, SyncRecord } from "@terno/store";
import { canonicalJson, normalizeAddress } from "@terno/sync";
import { ternoCalendarEmail, writeSeries } from "../../calendar/family";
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

/** what a revision says, as compared: two tips saying the same are one */
type Content = { deleted: true } | { rows: Row[] } | { props: CalProps };
const contentKey = (c: Content): string => ("deleted" in c ? "-" : "rows" in c ? canonicalJson([...c.rows].sort((a, b) => (a.recurrenceId < b.recurrenceId ? -1 : a.recurrenceId > b.recurrenceId ? 1 : 0))) : canonicalJson(c.props));

interface Rev {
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
    const c = v.c;
    if (isObject(c) && str(c.name) && strOrNull(c.color) && strOrNull(c.zone)) content = { props: { name: c.name, color: c.color, zone: c.zone } };
  } else if (v.d === true) content = { deleted: true };
  else if (Array.isArray(v.rows) && v.rows.length) {
    const rows = v.rows.map(readRow);
    if (rows.every((r): r is Row => r !== null)) content = { rows };
  }
  if (!content) return null;
  return { key, id: rev, hlc, parents: v.p, by: v.by, gone: false, content, text: contentKey(content) };
}

const valueOf = (parents: readonly string[], by: string, content: Content): Record<string, unknown> =>
  "props" in content ? { p: parents, by, c: content.props } : "deleted" in content ? { p: parents, by, d: true } : { p: parents, by, rows: content.rows };

/** the revisions no other names: what the family is now (two or more: changed apart) */
function tipsOf(revs: Iterable<Rev>): Rev[] {
  const all = [...revs];
  const named = new Set(all.flatMap((r) => r.parents));
  return all.filter((r) => !r.gone && !named.has(r.id));
}
/** the newest of these (by clock, then id): the same pick on every device */
const newest = (revs: readonly Rev[]): Rev => revs.reduce((a, b) => (b.hlc > a.hlc || (b.hlc === a.hlc && b.id > a.id) ? b : a));

/** a family's tips told apart: two showing (an event's), kept until the person picks */
interface Conflict {
  mine: string;
  theirs: string;
}

const K = {
  seeded: "seeded",
  ack: "ack",
  dirty: (fam: string) => `d:${fam}`,
  conflict: (fam: string) => `c:${fam}`,
  /** a superseded revision, and the seq by which every device that acknowledges it has the newer one */
  candidate: (kind: string, key: string) => `k:${kind}|${key}`,
};

export interface CalendarSyncHost {
  /** the store as written underneath any tracking (another device's changes are applied here) */
  store: Pick<MailStore, "calendar" | "syncRecords" | "accounts">;
  /** the Terno account signed in here (null: none) */
  account(): string | null;
  /** the account's devices, as last listed (null: not listed yet: nothing is compacted) */
  members(): string[] | null;
  /** a change to the calendar in turn with the calendar's own */
  write<T>(fn: () => Promise<T>): Promise<T>;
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
  private readonly pending = new Map<string, { fam: Fam; revs: Map<string, Rev> }>();
  /** superseded revisions noted during a pull (each to the device that made the newer one), bounded at its end */
  private readonly noted = new Map<string, string>();
  private brought = false;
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
    this.meta = null;
    if (!engine) {
      this.pending.clear();
      this.noted.clear();
      this.host.changed();
      return;
    }
    await this.load();
    if (!this.has(K.seeded)) await this.host.write(() => this.seed());
    void this.host.write(() => this.catchUp()).catch((error: unknown) => this.host.log("warn", "calendar sync: local changes couldn't be recorded", error instanceof Error ? error.name : error));
  }

  held(records: readonly HeldRecord[]): void {
    this.heldNow = records;
    this.host.changed();
  }

  /** a pull finished: this device acknowledges what it brought; superseded revisions every device has are marked gone */
  pulled(): void {
    void this.afterPull().catch((error: unknown) => this.host.log("warn", "calendar sync: after a pull", error instanceof Error ? error.name : error));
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
      if (fams.length && this.engine) void this.host.write(() => this.settle(fams)).catch((error: unknown) => this.host.log("warn", "calendar sync: a change couldn't be recorded", error instanceof Error ? error.name : error));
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
      eventKeys: (calendarId) => store().eventKeys(calendarId),
      extendInstances: (eventId, instances, expandedTo) => store().extendInstances(eventId, instances, expandedTo),
      range: (fromMs, toMs, calendarIds) => store().range(fromMs, toMs, calendarIds),
      seriesToExtend: (beforeMs, limit) => store().seriesToExtend(beforeMs, limit),
      // a calendar removed is this device's own doing (an account gone): never synced, its events stay elsewhere
      removeCalendar: (id) => store().removeCalendar(id),
      createCalendar: async (input) => {
        const fams: Fam[] = input.source === "local" ? [{ kind: CAL_KIND, cal: input.syncId }] : [];
        return (await touched(fams, () => store().createCalendar(input))) as CalendarRecord;
      },
      updateCalendar: async (id, patch) => {
        const cal = (await locals()).get(id);
        return (await touched(cal ? [{ kind: CAL_KIND, cal: cal.syncId }] : [], () => store().updateCalendar(id, patch))) as CalendarRecord;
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
    const revs = await this.revisions(fam);
    const mine = revs.get(c.mine);
    const theirs = revs.get(c.theirs);
    if (!mine || !theirs || mine.gone || theirs.gone) return null;
    return "deleted" in theirs.content ? "deleted" : "deleted" in mine.content ? "deletedHere" : "changed";
  }

  /**
   * Keep mine or use theirs: a revision naming every tip, saying the one picked (in turn with the calendar's writes: the
   * caller's). Needs syncing to run: the revision is the account's.
   */
  async resolve(calendar: CalendarRecord, uid: string, keep: "mine" | "theirs"): Promise<void> {
    const engine = this.engine;
    if (!engine || calendar.source !== "local") throw new RpcError("BAD_REQUEST", L("calendar.deviceConflict.paused"));
    await this.load();
    const fam: Fam = { kind: CAL_EVENT_KIND, cal: calendar.syncId, uid };
    const c = this.conflict(fam);
    if (!c) return;
    // what was changed here since is recorded first (it's "mine")
    if (this.mark$(fam)) await this.record(fam, engine);
    const revs = await this.revisions(fam);
    const tips = tipsOf(revs.values());
    const now = this.conflict(fam) ?? c;
    const picked = revs.get(keep === "mine" ? now.mine : now.theirs);
    if (!picked || picked.gone) return;
    await engine.writeLocal(CAL_EVENT_KIND, famPrefix(fam) + this.newId(), { value: valueOf(tips.map((t) => t.id), engine.installId, picked.content) });
    await this.writeMeta([{ k: K.conflict(famId(fam)), v: null }]);
    // a deletion kept here (the other side was showing), or the other device's version
    if ((await this.localText(fam)) !== picked.text) await this.apply(fam, picked.content);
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
    this.brought = true;
    const id = famId(parsed.fam);
    const p = this.pending.get(id) ?? { fam: parsed.fam, revs: new Map<string, Rev>() };
    p.revs.set(parsed.rev, rev);
    this.pending.set(id, p);
    if (rev.gone) this.noted.delete(K.candidate(c.kind, c.key));
    // the revisions it was made from are superseded: once every device has this one, they can go
    else for (const parent of rev.parents) this.noted.set(K.candidate(c.kind, famPrefix(parsed.fam) + parent), rev.by);
  }

  /** a slice's revisions: each family settled (calendars first: an event's calendar is made before it) */
  private async flush(): Promise<void> {
    if (!this.pending.size) return;
    const batch = [...this.pending.values()].sort((a, b) => (a.fam.kind === b.fam.kind ? 0 : a.fam.kind === CAL_KIND ? -1 : 1));
    this.pending.clear();
    await this.load();
    await this.host.write(async () => {
      for (const p of batch) await this.settle([p.fam], p.revs);
    });
    this.host.changed();
  }

  /**
   * A family brought up to date: a change made here and not yet recorded goes first (made from what was showing), then
   * the tips (the mirror's and a slice's own) decide what shows: one, applied; an event's two, told apart (this device's
   * kept showing); a calendar's two, the newest.
   */
  private async settle(fams: readonly Fam[], incoming?: ReadonlyMap<string, Rev>): Promise<void> {
    for (const fam of fams) {
      const engine = this.engine;
      if (!engine) return;
      try {
        if (this.mark$(fam)) await this.record(fam, engine);
        const revs = await this.revisions(fam, incoming);
        await this.decide(fam, tipsOf(revs.values()));
      } catch (error) {
        if (!(error instanceof InvalidRecord || (error instanceof RpcError && (error.code === "BAD_REQUEST" || error.code === "NOT_FOUND")))) throw error;
        this.host.log("warn", `calendar sync: a ${fam.kind} family couldn't be applied`, error.message);
      }
    }
  }

  private async decide(fam: Fam, tips: readonly Rev[]): Promise<void> {
    const id = famId(fam);
    const had = this.conflict(fam);
    const distinct = new Map<string, Rev[]>();
    for (const t of tips) distinct.set(t.text, [...(distinct.get(t.text) ?? []), t]);
    if (distinct.size <= 1 || fam.kind === CAL_KIND) {
      if (had) await this.writeMeta([{ k: K.conflict(id), v: null }]);
      if (!tips.length) return;
      const win = newest(tips);
      if ((await this.localText(fam)) !== win.text) await this.apply(fam, win.content);
      return;
    }
    // two versions: one told apart already keeps its sides while both are still tips
    const ids = new Set(tips.map((t) => t.id));
    if (had && ids.has(had.mine) && ids.has(had.theirs)) return;
    const local = await this.localText(fam);
    const byText = (text: string | null) => (text === null ? [] : (distinct.get(text) ?? []));
    // mine: what shows here (if it's a tip), else what was mine, else the newest that isn't a deletion
    const live = tips.filter((t) => !("deleted" in t.content));
    const mine = newest(byText(local).length ? byText(local) : had && ids.has(had.mine) ? [tips.find((t) => t.id === had.mine)!] : live.length ? live : [...tips]);
    const others = tips.filter((t) => t.text !== mine.text);
    const theirs = newest(others.filter((t) => !("deleted" in t.content)).length ? others.filter((t) => !("deleted" in t.content)) : others);
    // a deletion here against a change elsewhere: the change shows (a deleted event can't show its banner)
    const showing = "deleted" in mine.content ? theirs : mine;
    if (local !== showing.text) await this.apply(fam, showing.content);
    await this.writeMeta([{ k: K.conflict(id), v: JSON.stringify({ mine: mine.id, theirs: theirs.id } satisfies Conflict) }]);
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

  // ───────────────────────────── this device's changes ─────────────────────────────

  /** every Terno family here marked as never synced (an account's first start), before its first pull */
  private async seed(): Promise<void> {
    if (this.has(K.seeded)) return;
    const fams: Fam[] = [];
    for (const cal of await this.host.store.calendar.calendars()) {
      if (cal.source !== "local") continue;
      fams.push({ kind: CAL_KIND, cal: cal.syncId });
      const uids = new Set((await this.host.store.calendar.eventKeys(cal.id)).map((k) => k.uid));
      for (const uid of uids) fams.push({ kind: CAL_EVENT_KIND, cal: cal.syncId, uid });
      await this.host.yieldTurn();
    }
    await this.writeMeta([...fams.map((f) => ({ k: K.dirty(famId(f)), v: "1" })), { k: K.seeded, v: "1" }]);
  }

  /** what was changed while syncing didn't run (and a first start's families), recorded a slice at a time */
  private async catchUp(): Promise<void> {
    const marked = [...(this.meta?.map.keys() ?? [])].filter((k) => k.startsWith("d:")).flatMap((k) => famOfId(k.slice(2)) ?? []);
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
    const writes = fams.filter((f) => !this.mark$(f)).map((f) => ({ k: K.dirty(famId(f)), v: "1" }));
    if (writes.length) await this.writeMeta(writes);
  }

  private mark$(fam: Fam): boolean {
    return this.meta?.map.has(K.dirty(famId(fam))) ?? false;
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
      await engine.writeLocal(fam.kind, famPrefix(fam) + rev, { value: valueOf(kept ? [c.mine] : tips.map((t) => t.id), engine.installId, local) });
      if (kept) writes.push({ k: K.conflict(famId(fam)), v: JSON.stringify({ ...c, mine: rev }) });
    }
    await this.writeMeta(writes);
  }

  /** what's here of a family (null: its calendar isn't a Terno one here) */
  private async localContent(fam: Fam): Promise<Content | null> {
    const cal = await this.calendarOf(fam.cal);
    if (!cal) return null;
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

  /** a revision's content written here, untracked (it's the account's already) */
  private async apply(fam: Fam, content: Content): Promise<void> {
    const store = this.host.store.calendar;
    const now = this.host.now();
    const cal = await this.calendarOf(fam.cal);
    if (fam.kind === CAL_KIND) {
      if (!("props" in content)) return;
      if (cal) await store.updateCalendar(cal.id, { ...content.props, now });
      else await this.makeCalendar(fam.cal, content.props);
      return;
    }
    // an event of a calendar this device doesn't have: its calendar's record makes it (calendars settle first)
    if (!cal) return;
    const stored = await store.eventsByUid(cal.id, fam.uid);
    if ("deleted" in content) {
      if (stored.length) await store.writeEvents([], stored.map((e) => e.id));
      return;
    }
    if (!("rows" in content)) return;
    const keep = new Set(content.rows.map((r) => r.recurrenceId));
    const dropped = stored.filter((e) => !keep.has(e.recurrenceId));
    const inputs = content.rows.map((r) => inputOfRow(r, cal.id, fam.uid, now));
    await writeSeries(store, inputs.find((i) => i.recurrenceId === "") ?? null, inputs.filter((i) => i.recurrenceId !== ""), stored.filter((e) => !dropped.includes(e)), now, dropped.map((e) => e.id));
  }

  /** a Terno calendar another device made: bound to this device's IMAP account of the same address, if it has one free */
  private async makeCalendar(syncId: string, props: CalProps): Promise<void> {
    const store = this.host.store.calendar;
    const email = ternoCalendarEmail(syncId);
    const [accounts, calendars] = await Promise.all([this.host.store.accounts.list(), store.calendars()]);
    const local = calendars.filter((c) => c.source === "local");
    const account = email ? accounts.find((a) => a.kind === "imap" && normalizeAddress(a.email) === email && !local.some((c) => c.accountId === a.id)) : undefined;
    await store.createCalendar({ syncId, accountId: account?.id ?? null, source: "local", ...props, primary: true, position: local.length, now: this.host.now() });
  }

  // ───────────────────────────── acknowledging, compacting ─────────────────────────────

  private async afterPull(): Promise<void> {
    const engine = this.engine;
    if (!engine) return;
    await this.load();
    const noted = [...this.noted];
    this.noted.clear();
    if (noted.length) await this.writeMeta(noted.map(([k, by]) => ({ k, v: JSON.stringify({ seq: engine.seq, by }) })));
    // acknowledged only after a pull that brought revisions: an acknowledgement pulled never asks for another
    const brought = this.brought;
    this.brought = false;
    if (brought && engine.seq > Number(this.meta?.map.get(K.ack) ?? -1)) {
      await engine.writeLocal(CAL_ACK_KIND, engine.installId, { value: { seq: engine.seq } });
      await this.writeMeta([{ k: K.ack, v: String(engine.seq) }]);
    }
    await this.host.write(() => this.compact(engine));
  }

  /**
   * Superseded revisions every other device has acknowledged past (the device that made the newer one has it) are marked
   * gone, a bounded number a pull. A device that hasn't acknowledged (Calendar off there, an older build) holds them.
   */
  private async compact(engine: RecordsEngine): Promise<void> {
    const acct = this.host.account();
    const members = this.host.members();
    const waiting = [...(this.meta?.map.entries() ?? [])].filter(([k]) => k.startsWith("k:"));
    if (!acct || !members || !waiting.length) return;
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
    const done: { k: string; v: null }[] = [];
    for (const [k, v] of waiting.slice(0, COMPACT_MAX)) {
      if (engine.stopped) return;
      const noted = parseJson(v);
      if (!isObject(noted) || typeof noted.seq !== "number") {
        done.push({ k, v: null });
        continue;
      }
      // every device but this one and the one that made the newer revision (both have it) has pulled past it
      const bound = noted.seq;
      if (!members.every((m) => m === engine.installId || m === noted.by || (acks.get(m) ?? -1) >= bound)) continue;
      const [kind, ...rest] = k.slice(2).split("|");
      const key = rest.join("|");
      const row = await this.host.store.syncRecords.get(calendarScope(acct), kind!, key);
      const value = row && !row.deleted ? parseJson(row.value) : null;
      // its parents stay named: an older revision superseded later never shows as a tip again
      if (isObject(value) && value.gone !== true) await engine.writeLocal(kind!, key, { value: { gone: true, p: Array.isArray(value.p) ? value.p : [] } });
      done.push({ k, v: null });
    }
    if (done.length) await this.writeMeta(done);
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

  private has(k: string): boolean {
    return this.meta?.map.has(k) ?? false;
  }

  private conflict(fam: Fam): Conflict | null {
    const v = parseJson(this.meta?.map.get(K.conflict(famId(fam))) ?? "null");
    return isObject(v) && str(v.mine) && str(v.theirs) ? { mine: v.mine, theirs: v.theirs } : null;
  }

  private async writeMeta(writes: readonly { k: string; v: string | null }[]): Promise<void> {
    const meta = this.meta;
    if (!meta || !writes.length) return;
    await this.host.store.syncRecords.state.set(calendarMetaScope(meta.acct), writes);
    for (const w of writes) {
      if (w.v === null) meta.map.delete(w.k);
      else meta.map.set(w.k, w.v);
    }
  }

  private newId(): string {
    return this.host.uuid().replace(/-/g, "");
  }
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
