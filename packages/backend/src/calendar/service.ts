// Plan 475: the calendar on the backend. It keeps the Terno calendars (one per IMAP account, or one of its own when
// there's none), saves events with their instances (a series expanded up to a horizon, extended as views read past it),
// and tells the windows when anything changed. Nothing runs while Calendar is off: no timer, no read, no write.

import { busyStretches, paddedRange } from "@terno/calendar/free";
import { calendarProtection, normalizeText, type CalendarHistory, calendarDescription, CALENDAR_NOTES_MAX, meetingLink } from "@terno/core";
import { eventVisibility, meetingOf, outlookConference, providerGuests } from "./event-options";
import { ATTACHMENT_CHUNK, CALENDAR_ALERTS_MAX, base64Bytes, eventNotice, isCancellationFile, parseInvitation, stampMs, type CalendarDeviceConflict, type CalendarEventDraft, type CalendarEventView, type CalendarSyncInfo, type CalendarInfo, type CalendarInstance, type CalendarRepeat, type CalendarScope, type CalendarState, type InvitationAnswer, type MailNotice } from "@terno/core";
import { RpcError, type ParamsOf } from "@terno/core/rpc";
import { parseDate } from "@terno/calendar/wall";
import { zoneTimeline } from "@terno/calendar/zone-time";
import { formatSpan } from "@terno/calendar/span";
import { L, tIn } from "@terno/i18n";
import { calendarAlerts, type CalendarRecord, type CalendarStore, type EventInput, type EventRecord, type EventSave, type EventTimeValue, type MailStore, type ModelDelta, type RangeHit } from "@terno/store";
import type { Account } from "@terno/core";
import { EXPANDED_ALL, HORIZON_MS, engineEvent, expand } from "./expand";
import { mailLocale } from "../mail-locale";
import { appliedRevision, compareRevision, DISMISSED_MAX, keepPersonal, planCancel, planRequest, withOccurrenceStarts, type Incoming, type Gone, type Plan, type Revision } from "./scheduling";
import { exportIcs, icsFilename, importInput, readIcal } from "./transfer";
import { asRecord, extraCalendarId, inputOf, isExtraCalendar, ternoCalendarEmail, ternoCalendarId, withInstances, writeSeries } from "./family";
import { applyReply, cancelSend, familyRevision, guestsOf, headOf, inviteSend, inviteState, normalGuests, overall, retryable, sameGuests, sentOf, shownNow, type Delivery, type Organizer, type Sending, type Sent, type Shown, toldAfter } from "./organizer";
import { anchorRepeat, deviceZone, instantOf, repeatOf, ruleOf, storedTime, timeAt, timeOfKey, untilOf } from "./times";
import { downloadRoster, feedUrl, rosterRows } from "./feeds";
import { OrganizerQueue, staleMeeting } from "./provider-actions";
import { cannotSplit, splittable, splitSeries } from "./split";
import { RemoteAnswerError, RemoteCalendars, type RemoteAdapter, type RemoteAnswer } from "./remote";
import { CalendarOutbox } from "./outbox";
import { reordered, shownOrder } from "./order";
import { graphMirrorEnd, graphSeriesOf } from "./graph-sync";
import type { GoogleTokens } from "./google-api";

export interface CalendarHost {
  feedFetch?: typeof fetch;
  readonly store: MailStore;
  now(): number;
  uuid(): string;
  /** Settings → Calendar's switch (this device's) */
  enabled(): Promise<boolean>;
  /** the windows hear the calendars changed (or Calendar turned on or off) */
  emit(state: CalendarState): void;
  yieldTurn(): Promise<void>;
  log(level: "info" | "warn" | "error", message: string, extra?: unknown): void;
  /** the user's language, for the name of a Terno calendar made with no account */
  language(): Promise<string>;
  /** an event's alert came due: Mail's notices say it (their own switch, and preview's redaction, apply) */
  notify(notice: MailNotice): void;
  /** stage 5: a notice as `notify` would say it now (preview's redaction applied); null while notifications are off */
  shape(notice: MailNotice): MailNotice | null;
  /** stage 6: a message queued (an invitation, update or cancellation): its conversation shows, and the worker sends it */
  queued(deltas: ModelDelta[], threadId: number): void;
  /** stages 2–3: the providers' calendars (absent: none, as in tests of the Terno calendar alone) */
  remote?: { adapters: readonly RemoteAdapter[]; tokens(accountId: number): Promise<GoogleTokens | null> };
  /** stage 5: the Terno calendar between devices (absent: not synced, as in tests of this device alone) */
  sync?: CalendarDeviceSync;
}

/** Stage 5: what the calendar asks of its sync between devices (`sync/kinds/calendar.ts`). */
export interface CalendarDeviceSync {
  /** the store with the Terno calendars' changes tracked (every write here goes through it) */
  track(store: () => CalendarStore): CalendarStore;
  conflictOf(calendar: CalendarRecord, uid: string): Promise<CalendarDeviceConflict | null>;
  /** in turn with the calendar's writes (the caller's) */
  resolve(calendar: CalendarRecord, uid: string, keep: "mine" | "theirs"): Promise<void>;
  info(): CalendarSyncInfo | null;
  retry(): void;
}

/** Alerts read this far ahead (one bounded range read): the next one's timer, or a look again before this runs out. */
const ALERT_LOOK_MS = 21 * 86_400_000;
/** An alert's lead considered at most (an imported one further ahead is left out) */
const ALERT_LEAD_MAX_MS = 28 * 86_400_000;
/** An alert late by more than this (the Mac asleep through it) isn't said any more */
const ALERT_LATE_MS = 30 * 60_000;
const ALERTED_KEY = "calendar.alertedUpTo";
/**
 * Stage 5: the alerts handed to the phone's system, each by its id and moment (`[id, at][]`, at most a hand-off's), kept so
 * a relaunch doesn't say them again. Only those: one it wasn't handed is said here (Astra's review of stage 5's phone tab,
 * #8). (Its first build kept a moment, `calendar.handedUpTo`, read no more.)
 */
const HANDED_KEY = "calendar.handedAlerts";
/** A hand-off holds at most this many (the phone's system keeps 64 for an app) */
const HANDED_MAX = 64;

/** An alert's moment: when it shows, and the instance it's for. */
interface AlertMoment {
  at: number;
  /** its event, occurrence and lead: one notification each */
  key: string;
  title: string;
  startMs: number;
  allDay: boolean;
}

/** Stage 5: an alert the phone's system shows at its time, as its notification says it. */
export interface HandedAlert {
  id: string;
  at: number;
  notice: MailNotice;
}
/** an alert's id as the phone's system holds it */
const handedId = (m: Pick<AlertMoment, "key">) => `calendar-${m.key}`;
/** a local midnight for an all-day instance (stored at UTC midnight) */
const localDay = (utcMidnight: number) => {
  const d = new Date(utcMidnight);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime();
};

/** Series extended per range read at most (the rest on the next read: a view never waits on all of them). */
const EXTEND_PER_READ = 200;
/** A view reading past a series' horizon extends it this far beyond what it reads. */
const EXTEND_AHEAD_MS = 180 * 86_400_000;

const invalid = () => new RpcError("BAD_REQUEST", L("calendar.refused.invalid"));
const gone = () => new RpcError("NOT_FOUND", L("calendar.refused.gone"));
const whichOccurrences = () => new RpcError("STALE", L("calendar.refused.whichOccurrences"));

const providerMirror = (c: CalendarRecord) => c.source === "graph" || c.source === "google";
const writable = (c: CalendarRecord) => c.source === "local" && (c.access === "owner" || c.access === "writer");

const sameTime = (a: EventTimeValue, b: EventTimeValue) => JSON.stringify(a) === JSON.stringify(b);
/** A row's detail without what names it at a provider (its fields there, the baselines, the ids it's made under). */
const stripProvider = (d: Record<string, unknown>): Record<string, unknown> => ({ ...d, google: undefined, googleInsertId: undefined, googleAlerts: undefined, googleEmailAlerts: undefined, emailAlerts: undefined, graph: undefined, graphNotes: undefined, graphAlerts: undefined, graphRead: undefined, graphTransaction: undefined });

/** An Outlook online meeting (Graph's `isOnlineMeeting`): its join details are in its body, so it's changed in Outlook. */
const onlineMeeting = (cal: CalendarRecord, family: readonly EventRecord[]) => cal.source === "graph" && family.some((e) => (e.detail.graph as { isOnlineMeeting?: unknown } | undefined)?.isOnlineMeeting === true);

/**
 * The rows a conflict of `row` is about: a series with its changed occurrences together (one choice settles them), but
 * an occurrence whose series isn't here (Outlook's) alone; its siblings' are theirs (Astra's Outlook review #7).
 */
const conflictScope = (family: readonly EventRecord[], row: EventRecord): readonly EventRecord[] => (family.some((e) => e.recurrenceId === "") ? family : family.filter((e) => e.id === row.id));

function reminderLeads(hit: Pick<RangeHit, "allDay" | "alerts" | "demoSample" | "protection">): number[] {
  if (hit.demoSample) return [];
  const leads = (hit.alerts ?? []).filter((m) => m * 60_000 <= ALERT_LEAD_MAX_MS);
  const block = hit.protection;
  if (!hit.allDay && block?.departure && block.before && !leads.includes(block.before)) leads.push(block.before);
  return leads;
}

/** The largest calendar file a message's tile adds: a message's calendar file is an invitation or a few events (Astra round 3 #12). */
const CALENDAR_FILE_MAX = 1024 * 1024;
/** where the invitation events the user deleted are remembered (`scheduling.ts`'s DISMISSED_MAX of them) */
const DISMISSED_KEY = "calendar.dismissedInvitations";
/** a component remembered gone: by calendar, UID and RECURRENCE-ID ("" the series or a single event) */
const dismissKey = (calendarId: number, uid: string, recurrenceId: string) => `${calendarId}\n${uid}\n${recurrenceId}`;

/** Changes kept for Undo (each a family's rows as they were). */
const UNDO_MAX = 50;

/** An event read from a file says what the stored one does (a second import of the same file changes nothing). */
function sameEvent(i: EventInput, e: EventRecord | undefined): boolean {
  if (!e) return false;
  const pick = (x: { start: unknown; end: unknown; allDay: unknown; rrule?: unknown; status?: unknown; busy?: unknown; title?: unknown; location?: unknown; organizer?: unknown; sequence?: unknown; detail?: unknown }) =>
    JSON.stringify(canonical([x.start, x.end, x.allDay, x.rrule ?? null, x.status ?? "confirmed", x.busy ?? true, x.title ?? "", x.location ?? null, x.organizer ?? null, x.sequence ?? 0, x.detail ?? {}]));
  return pick(i) === pick(e);
}
/** JSON with every object's keys in order: two details that differ only in key order are the same (Astra round 4 #12). */
const canonical = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(canonical) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, canonical(x)])) : v;
/**
 * Each component of a series read against its own stored copy (by RECURRENCE-ID, Astra round 2 #6), by the revision
 * either last applied, a file's or an invitation's (one order for both: Astra round 4 #4): only a newer one goes in. The
 * same one again changes nothing (the user's edits since stay, and a cancellation tied with it stands: Astra round 5
 * #3, #4). `revision`: the incoming one's.
 */
function newerParts(master: EventInput | null, overrides: readonly EventInput[], stored: readonly EventRecord[], revision: (i: EventInput) => Revision): { master: EventInput | null; overrides: EventInput[]; older: number } {
  const rows = new Map(stored.map((e) => [e.recurrenceId, e]));
  const order = (i: EventInput) => {
    const row = rows.get(i.recurrenceId ?? "");
    return row ? compareRevision(revision(i), appliedRevision(row)) : 1;
  };
  const all = [...(master ? [master] : []), ...overrides];
  return { master: master && order(master) > 0 ? master : null, overrides: overrides.filter((i) => order(i) > 0), older: all.filter((i) => order(i) < 0).length };
}
const repeatText = (r: CalendarRepeat) => JSON.stringify(Object.entries(r).filter(([, v]) => v !== undefined && v !== null).sort(([a], [b]) => (a < b ? -1 : 1)));
const sameRepeat = (a: CalendarRepeat, b: CalendarRepeat | null): boolean => b !== null && repeatText(a) === repeatText(b);
const DAY_MS = 86_400_000;

/** A family's rows as a change left them (not how far a series is written: a read extends that, and changes nothing). */
const fingerprint = (rows: ReadonlyMap<number, EventRecord>): string =>
  JSON.stringify([...rows.values()].sort((a, b) => a.id - b.id).map((row) => ({ ...row, expandedTo: null })));

/** A REPLY's PARTSTAT as an answer (what Terno keeps of a guest's) */
const ANSWER_IN: Readonly<Record<string, "accepted" | "tentative" | "declined">> = { ACCEPTED: "accepted", TENTATIVE: "tentative", DECLINED: "declined" };

/** When an event is, as an invitation's text says it: its own zone named, or its date for an all-day one. */
function inviteWhen(e: Pick<EventRecord, "start" | "end" | "firstMs" | "allDay">, locale: string): string {
  const startMs = instantOf(e.start) ?? e.firstMs;
  const endMs = instantOf(e.end) ?? startMs;
  if (e.allDay) {
    const f = new Intl.DateTimeFormat(locale, { dateStyle: "full", timeZone: "UTC" });
    return endMs - startMs > DAY_MS ? formatSpan(f, startMs, endMs - DAY_MS) : f.format(startMs);
  }
  // (the phone's Hermes has no formatRange: `formatSpan` joins the ends there, Astra's review of stage 5's phone tab, #7)
  const timeZone = e.start.kind === "zoned" ? e.start.zone : "UTC";
  try {
    return formatSpan(new Intl.DateTimeFormat(locale, { dateStyle: "full", timeStyle: "short", timeZone, timeZoneName: undefined }), startMs, Math.max(startMs, endMs)) + ` (${timeZone})`;
  } catch {
    return formatSpan(new Intl.DateTimeFormat(locale, { dateStyle: "full", timeStyle: "short", timeZone: "UTC" }), startMs, Math.max(startMs, endMs)) + " (UTC)";
  }
}

export class CalendarService {
  // Only populated by the isolated desktop demo seed. Storage stays local, outside the provider outbox.
  private simulated = new Set<number>();
  simulateGoogleCalendars(ids: readonly number[]) {
    this.simulated = new Set(ids);
  }

  private revision = 0;
  private readonly undos = new Map<string, { before: EventRecord[]; places: { calendarId: number; uid: string }[]; after: string }>();
  /** writes run one at a time: a series is never expanded twice at once */
  private chain: Promise<unknown> = Promise.resolve();

  /** stages 2–3: Google's and Outlook's calendars, connected per account */
  readonly remote: RemoteCalendars;
  /** stages 2–3: changes made here to a provider's events, waiting to reach it */
  readonly outbox: CalendarOutbox;
  /** accounts with changes just recorded: their sync (which sends them first) runs once the change is told */
  private readonly toSend = new Set<number>();

  /** stage 5: the calendar's store with its Terno calendars' changes tracked for the other devices */
  private readonly tracked: CalendarStore | null;
  /** the calendar's store (made on demand by the store: read at each use) */
  private get cal(): CalendarStore {
    return this.tracked ?? this.host.store.calendar;
  }

  private readonly organizers: OrganizerQueue;
  constructor(private readonly host: CalendarHost) {
    this.organizers = new OrganizerQueue(host.store.settings, () => host.now());
    this.tracked = host.sync ? host.sync.track(() => host.store.calendar) : null;
    this.outbox = new CalendarOutbox(host.store);
    this.remote = new RemoteCalendars({
      outbox: this.outbox,
      store: host.store,
      now: () => host.now(),
      uuid: () => host.uuid(),
      yieldTurn: () => host.yieldTurn(),
      // in turn with the calendar's own changes (an extension, an edit, an Undo)
      write: (fn) => this.serial(fn),
      enabled: () => host.enabled(),
      accounts: () => host.store.accounts.list(),
      tokens: (accountId) => host.remote?.tokens(accountId) ?? Promise.resolve(null),
      changed: () => this.changed(),
      dropMirrors: (going, accountId) => this.dropMirrors(going, accountId),
      keepAside: async (rows, accountId) => {
        await this.keepCopies([rows], accountId);
        host.log("info", "calendar change kept as a Terno event", { accountId, rows: rows.length });
      },
      background: (accountId) => this.wantsBackground(accountId),
      log: (level, message, extra) => host.log(level, message, extra),
    }, host.remote?.adapters ?? []);
  }

  /** stage 5: another device's change is applied in turn with the calendar's own */
  serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => {});
    return run;
  }

  private async on(): Promise<void> {
    if (!(await this.host.enabled())) throw new RpcError("FORBIDDEN", L("calendar.refused.off"));
  }

  // ───────────────────────────── state ─────────────────────────────

  async state(): Promise<CalendarState> {
    if (!(await this.host.enabled())) return { enabled: false, calendars: [], connections: [], revision: this.revision };
    const [calendars, accounts] = await Promise.all([this.cal.calendars(), this.host.store.accounts.list()]);
    const connections = await this.remote.connections(accounts);
    this.connectable = connections.map((c) => c.accountId).join();
    const owners = new Map(accounts.map((a) => [a.id, a]));
    const sync = this.host.sync?.info() ?? null;
    const shown = shownOrder(calendars, accounts.map((a) => a.id), (c) => this.shared(c));
    return { enabled: true, calendars: shown.map((c) => this.info(c, c.accountId === null ? undefined : owners.get(c.accountId))),
      connections: connections.filter((a) => !calendars.some((c) => c.accountId === a.accountId && this.simulated.has(c.id))), revision: this.revision, ...(sync && { sync }) };
  }

  /** "Shared and subscribed": listed by the provider with non-owner access, or a subscription by its address. */
  private shared(c: CalendarRecord): boolean {
    return c.source === "feed" || !c.primary && (this.simulated.has(c.id) || c.source === "google" || c.source === "graph") && c.access !== "owner" && c.access !== "unknown";
  }

  private info(c: CalendarRecord, account?: Account): CalendarInfo {
    const simulated = this.simulated.has(c.id);
    const writable = this.editable(c);
    const sharing = !simulated && account && this.remote.sharing(c, account);
    return {
      id: c.id, accountId: c.accountId, source: simulated ? "google" : c.source,
      ...((c.source === "google" || c.source === "graph") && { mirrorReady: c.sync.mirrorReady === true }),
      ...(c.source === "graph" && { mirrorEndMs: graphMirrorEnd(c.sync.anchor) }),
      ...(c.source === "feed" && typeof c.sync.checkedAt === "number" && { feedCheckedAt: c.sync.checkedAt }),
      ...(simulated && { simulated }), ...(this.shared(c) && { shared: true }),
      ...this.management(c, account),
      ...(sharing && { sharing }),
      name: c.name, color: c.color, visible: c.visible, primary: c.primary, writable,
    };
  }

  /**
   * Events can be made and changed in this calendar: a Terno calendar the user owns, or a provider's the user may write
   * to, whose account is connected and whose provider takes changes from Terno (stages 2–3).
   */
  private editable(c: CalendarRecord): boolean {
    if (this.removing.has(c.syncId)) return false;
    if (c.source === "local") return writable(c);
    return (c.access === "owner" || c.access === "writer") && this.remote.canWrite(c);
  }

  /**
   * A provider's event Terno may change: one without guests, of the user's own. Changing an event with guests there
   * would tell them (or leave them with an old copy), so it's changed in the provider's own calendar until Terno can send
   * them updates the provider's way (plan 475 §3, the Codex review's #1).
   */
  private async providerEventEditable(cal: CalendarRecord, family: readonly EventRecord[]): Promise<boolean> {
    if (cal.source === "local") return true;
    // an Outlook online meeting: its join details live in its body, which an edit of the notes would replace (Graph
    // documents no way to change the notes and keep them), so it's changed in Outlook (Astra's Outlook review #8)
    if (onlineMeeting(cal, family)) return false;
    const me = cal.accountId !== null ? (await this.host.store.accounts.get(cal.accountId))?.email.toLowerCase() : undefined;
    const mine = (email: string) => email.toLowerCase() === me || email.toLowerCase() === cal.remoteId?.toLowerCase();
    return family.every((e) => (e.organizer === null || mine(e.organizer)) && (Array.isArray(e.detail.attendees) ? e.detail.attendees : []).every((a) => typeof a === "object" && a !== null && typeof (a as { email?: unknown }).email === "string" && mine((a as { email: string }).email)));
  }

  /** stage 5: another device's change was applied, or what syncing holds or tells apart changed */
  syncChanged(): Promise<void> {
    return this.changed();
  }

  /** The windows hear what the calendars are now (alone when no event changed: their order). */
  private async said(): Promise<void> {
    this.revision++;
    this.host.emit(await this.state());
  }

  private async changed(): Promise<void> {
    await this.said();
    // changes made here to a provider's events: sent now (the account's sync sends before it reads)
    for (const accountId of this.toSend) void this.remote.sync(accountId, true);
    this.toSend.clear();
    // what's due next may have changed (an event made, moved or deleted; Calendar turned on or off)
    void this.alerts().catch((error: unknown) => this.host.log("warn", "calendar alerts couldn't be read", error instanceof Error ? error.message : error));
  }

  // ───────────────────────────── alerts ─────────────────────────────

  private alertTimer: ReturnType<typeof setTimeout> | null = null;
  private alertedUpTo: number | null = null;
  /** stage 5: the alerts the phone's system has, id → moment (undefined: not read yet) */
  private handedAlerts: ReadonlyMap<string, number> | undefined;
  private stopped = false;
  /**
   * Bumped when Calendar goes off and when the backend stops: an alert look still reading then says nothing and arms
   * nothing (Astra round 2 #10), and an invitation's write still reading writes nothing (Astra round 4 #10).
   */
  private generation = 0;

  /**
   * The alerts that came due since the last look (and not long ago), in one notice; then one timer, for the next (or a
   * look again before what's read ahead runs out). Off, nothing is read and no timer runs. Called after every change, at
   * start, on a wake and a window's focus (the backend's refreshReminders), and by its own timer.
   */
  alerts(): Promise<void> {
    // one look at a time: two at once would both say what came due, and arm two timers
    const run = this.alertRun.then(() => this.alertsNow());
    this.alertRun = run.catch(() => {});
    return run;
  }
  private alertRun: Promise<void> = Promise.resolve();

  /**
   * Every alert moment in (from, until], read from one bounded range (series extended to cover it): when it shows, and
   * what it's for. Cancelled and declined events have none.
   */
  private async alertMoments(from: number, until: number): Promise<AlertMoment[]> {
    const store = this.host.store;
    const hits = await this.serial(async () => {
      await this.extend(until + ALERT_LEAD_MAX_MS);
      return store.calendar.range(from, until + ALERT_LEAD_MAX_MS, undefined, { alerts: true });
    });
    const leads = new Map<number, number[]>();
    const out: AlertMoment[] = [];
    for (const h of hits) {
      if (h.status === "cancelled" || h.myAnswer === "declined") continue;
      let eventLeads = leads.get(h.eventId);
      if (!eventLeads) {
        eventLeads = reminderLeads(h);
        leads.set(h.eventId, eventLeads);
      }
      const start = h.allDay ? localDay(h.startMs) : h.startMs;
      for (const m of eventLeads) {
        const at = start - m * 60_000;
        if (at > from && at <= until) out.push({ at, key: `${h.eventId}-${h.occurrenceKey}-${m}`, title: h.title, startMs: start, allDay: h.allDay });
      }
    }
    return out.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));
  }

  /** Stage 5: the alerts the phone's system has (read once, then kept here). */
  private async handedNow(): Promise<ReadonlyMap<string, number>> {
    if (!this.handedAlerts) {
      const kept = await this.host.store.settings.get<unknown>(HANDED_KEY, []);
      this.handedAlerts = new Map(Array.isArray(kept) ? kept.filter((x): x is [string, number] => Array.isArray(x) && typeof x[0] === "string" && typeof x[1] === "number").slice(0, HANDED_MAX) : []);
    }
    return this.handedAlerts;
  }

  private async setHanded(alerts: ReadonlyMap<string, number>): Promise<void> {
    this.handedAlerts = alerts;
    await this.host.store.settings.set(HANDED_KEY, [...alerts]);
  }

  /**
   * `now`: the moment it says what came due through (a hand-off's own, so nothing falls between it and what's handed).
   * `owed`: alerts the system was handed and never showed (taken back still waiting), id → moment: said when due, however
   * far a look made while the system had them went past them.
   */
  private async alertsNow(now = this.host.now(), owed: ReadonlyMap<string, number> = new Map()): Promise<void> {
    if (this.alertTimer) clearTimeout(this.alertTimer);
    this.alertTimer = null;
    const generation = this.generation;
    const current = () => !this.stopped && generation === this.generation;
    if (!current() || !(await this.host.enabled())) return;
    const store = this.host.store;
    this.alertedUpTo ??= await store.settings.get<number>(ALERTED_KEY, now);
    const handed = await this.handedNow();
    const upTo = this.alertedUpTo;
    // (the earliest owed alert's moment is looked at again: a look while the system held it skipped it, as its, yet went
    // past it; Astra's verification of the phone tab's fixes, #4)
    const since = Math.max(Math.min(upTo, ...[...owed.values()].map((at) => at - 1)), now - ALERT_LATE_MS);
    const until = now + ALERT_LOOK_MS;
    const moments = await this.alertMoments(since, until);
    // what the system was handed (the phone asleep) it shows itself, at the moment it was handed for: never said here as
    // well; one it wasn't handed (an event made or moved since, by a check behind other apps) is this backend's to say
    const due = moments.filter((m) => m.at <= now && handed.get(handedId(m)) !== m.at && (m.at > upTo || owed.get(handedId(m)) === m.at));
    const next = moments.find((m) => m.at > now)?.at ?? Infinity;
    if (!current() || !(await this.host.enabled())) return;
    if (due.length) {
      const notice = eventNotice(due, `event-${now.toString(36)}`);
      if (notice) this.host.notify(notice);
    }
    if (now > this.alertedUpTo) {
      this.alertedUpTo = now;
      await store.settings.set(ALERTED_KEY, now);
    }
    if (!current()) return;
    const wait = Math.max(1000, Math.min(next, until) - now);
    this.alertTimer = setTimeout(() => {
      this.alertTimer = null;
      void this.alerts().catch((error: unknown) => this.host.log("warn", "calendar alerts couldn't be read", error instanceof Error ? error.message : error));
    }, Math.min(wait, 2 ** 31 - 1));
    // never keeps a quitting process alive
    (this.alertTimer as { unref?: () => void }).unref?.();
  }

  /**
   * Stage 5: the phone is going behind other apps, where it can't keep a timer: the alerts coming due, at most `max` (the
   * system holds few), each as its notification would say it now (notifications off: none), for the system to show at
   * their times. Until the phone says the system has them (`handed`), every alert is this backend's (an earlier hand-off
   * the phone is replacing included): a phone suspended before that says them here as ever, never loses one. Calendar
   * off: nothing.
   */
  handOff(max: number): Promise<{ alerts: HandedAlert[] }> {
    const run = this.alertRun.then(async () => {
      // what came due already is said first, here, through the same moment the hand-off starts after (Astra's review of
      // stage 5's phone tab, #4: one due between two reads of the clock was neither said nor handed)
      const now = this.host.now();
      await this.alertsNow(now);
      if (this.stopped || !(await this.host.enabled())) return { alerts: [] };
      await this.setHanded(new Map());
      const moments = await this.alertMoments(now, now + ALERT_LOOK_MS);
      let handed = moments.slice(0, Math.min(max, HANDED_MAX));
      // the system's last: those at the moment of the first left out stay here, with it
      if (moments.length > handed.length) handed = handed.filter((m) => m.at < moments[handed.length]!.at);
      const alerts = handed.flatMap((m) => {
        const notice = this.host.shape(eventNotice([m], `event-${m.key}`)!);
        return notice ? [{ id: handedId(m), at: m.at, notice }] : [];
      });
      return { alerts };
    });
    this.alertRun = run.then(() => {}, () => {});
    return run;
  }

  /**
   * Stage 5: the system has these alerts (their ids and moments, as handed off): until they're taken back, those are never
   * said here as well (a timer that fires late on waking, a check behind other apps, a relaunch). Any other alert (one
   * left out, an event made or moved since) is said here as ever.
   */
  handed(alerts: readonly { id: string; at: number }[]): Promise<void> {
    const run = this.alertRun.then(async () => {
      if (this.stopped || !(await this.host.enabled())) return;
      await this.setHanded(new Map(alerts.slice(0, HANDED_MAX).map((a) => [a.id, a.at])));
    });
    this.alertRun = run.catch(() => {});
    return run;
  }

  /**
   * Stage 5: the phone is back, and took away what the system still held (`pending`, read at `at`): what the system showed
   * meanwhile (handed, due by `at` and not still held) counts as said; anything else is said here, and alerts are this
   * backend's again, the next one's timer armed. (Astra's review of stage 5's phone tab, #3: an alert taken away while
   * the mailbox was still opening was neither shown nor said.)
   */
  takeBack(at: number, pending: readonly string[]): Promise<void> {
    const run = this.alertRun.then(async () => {
      const handed = await this.handedNow();
      if (!handed.size) return this.alertsNow();
      const held = new Set(pending);
      // (said through now with only what the system showed kept back; once said, nothing is kept back any more). What it
      // still held is owed: said here when due, even past where a look made meanwhile (a wake's) had gone
      this.handedAlerts = new Map([...handed].filter(([id, moment]) => moment <= at && !held.has(id)));
      await this.alertsNow(undefined, new Map([...handed].filter(([id]) => held.has(id))));
      await this.setHanded(new Map());
    });
    this.alertRun = run.catch(() => {});
    return run;
  }

  stop(): void {
    this.stopped = true;
    this.generation++;
    this.remote.off();
    if (this.alertTimer) clearTimeout(this.alertTimer);
    this.alertTimer = null;
  }

  /** Calendar turned on or off on this device (or the backend started with it on): the Terno calendars, then the windows. */
  async settingsChanged(): Promise<void> {
    if (await this.host.enabled()) {
      await this.serial(() => this.ensureTernoCalendars());
      // the connected accounts' calendars, brought up to date (they waited while Calendar was off)
      this.remote.refresh(true);
    } else {
      this.generation++;
      this.remote.off();
    }
    await this.changed();
  }

  /** the accounts whose calendars can be connected, as the windows were last told of them */
  private connectable = "";

  /** Accounts came or went: an IMAP account added while Calendar is on gets its Terno calendar, and another's can be added. */
  async accountsChanged(): Promise<void> {
    await this.remote.accountsChanged();
    // a removed account's provider calendars go with it (the stores keep a calendar whose account went, for the Terno
    // calendar's sake), what hadn't reached the provider kept (Astra's stage 2 review #11)
    const dropped = await this.serial(async () => {
      const accounts = new Set((await this.host.store.accounts.list()).map((a) => a.id));
      const orphans = (await this.cal.calendars()).filter((c) => providerMirror(c) && (c.accountId === null || !accounts.has(c.accountId)));
      await this.dropMirrors(orphans, null);
      return orphans.length > 0;
    });
    if (!(await this.host.enabled())) return;
    const connectable = (await this.remote.connections()).map((c) => c.accountId).join();
    if ((await this.serial(() => this.ensureTernoCalendars())) || dropped || connectable !== this.connectable) await this.changed();
  }

  /**
   * One Terno calendar per IMAP account, named for it; with no IMAP account and no Terno calendar at all, one of its
   * own ("Calendar") so events always have somewhere to go. Never removes one: its events are the user's alone. Stage 5:
   * their ids are the same on every device (the account's address), so another device's is this one's: one made there
   * for an address this device has an account of, and not bound to it, is bound here instead of made twice.
   */
  private async ensureTernoCalendars(): Promise<boolean> {
    const store = this.host.store;
    const [accounts, calendars] = await Promise.all([store.accounts.list(), this.cal.calendars()]);
    const local = calendars.filter((c) => c.source === "local");
    const now = this.host.now();
    let made = false;
    // two accounts of one address share its calendar: its id is the address's (plan 533)
    const taken = new Set(local.filter((c) => c.accountId !== null).map((c) => c.syncId));
    for (const a of accounts) {
      if (a.kind !== "imap") continue;
      const syncId = ternoCalendarId(a.email);
      for (const child of local) {
        if (child.accountId === null && isExtraCalendar(child.syncId) && ternoCalendarEmail(child.syncId) === ternoCalendarEmail(syncId)) {
          await this.cal.updateCalendar(child.id, { accountId: a.id, now });
          made = true;
        }
      }
      if (taken.has(syncId) || local.some((c) => c.primary && c.accountId === a.id)) continue;
      taken.add(syncId);
      const unbound = local.find((c) => c.accountId === null && c.syncId === syncId);
      if (unbound) await this.cal.updateCalendar(unbound.id, { accountId: a.id, now });
      else await this.cal.createCalendar({ syncId, accountId: a.id, source: "local", name: a.displayName.trim() || a.email, primary: true, zone: deviceZone(), position: local.length, now });
      made = true;
    }
    if (!made && !local.some((c) => c.primary)) {
      const { locale, catalog } = await mailLocale(this.host);
      await this.cal.createCalendar({ syncId: ternoCalendarId(null), accountId: null, source: "local", name: tIn(locale, catalog, "calendar.defaultName"), primary: true, zone: deviceZone(), now });
      made = true;
    }
    return made;
  }

  // ───────────────────────────── providers ─────────────────────────────

  /**
   * An event changed both here and in its provider's calendar (a 412): the user's edit sent over theirs ("mine"), or
   * theirs read back and kept ("theirs": each conflicted row read from the provider and written over this edit, the
   * family's other waiting changes left to go; a change of an occurrence the provider no longer has goes).
   */
  async resolve(id: number, keep: "mine" | "theirs"): Promise<void> {
    await this.on();
    const accountId = await this.serial(async () => {
      const store = this.cal;
      // stage 5: a Terno event's two versions, from this device and another
      const event = await store.event(id);
      const home = event && (await store.calendar(event.calendarId));
      if (event && home?.source === "local") {
        if (!this.host.sync) return null;
        await this.host.sync.resolve(home, event.uid, keep);
        return null;
      }
      const whole = await this.familyOf(id);
      const row = whole.find((e) => e.id === id);
      // a series with its occurrences is settled together; an occurrence without its series here, alone (review #7)
      const family = row ? conflictScope(whole, row) : [];
      const ids = new Set(family.map((e) => e.id));
      const conflicted = (await this.outbox.read()).conflicts.filter((c) => ids.has(c));
      const cal = row && (await store.calendar(row.calendarId));
      if (!row || !cal || !conflicted.length) return null;
      if (keep === "mine") {
        await this.outbox.update((o) => ({ ...o, conflicts: o.conflicts.filter((c) => !ids.has(c)), saves: [...new Set([...o.saves, ...conflicted])], forced: [...new Set([...o.forced, ...conflicted])] }));
        return cal.accountId;
      }
      // only the conflicted rows: another occurrence's change still waiting goes as it would (Astra's stage 2 review #9)
      const now = this.host.now();
      const master = family.find((e) => e.recurrenceId === "");
      const local = family.filter((e) => conflicted.includes(e.id) && e.remoteId === null && e.recurrenceId !== "");
      const theirs = conflicted.filter((id) => !local.some((e) => e.id === id));
      await this.outbox.update((o) => ({ ...o, conflicts: o.conflicts.filter((c) => !conflicted.includes(c)), saves: o.saves.filter((c) => !conflicted.includes(c)), forced: o.forced.filter((c) => !conflicted.includes(c)), theirs: [...new Set([...o.theirs, ...theirs])] }));
      // a change of an occurrence Google no longer has goes; the others are read back from Google by the push
      if (local.length && master) await store.writeEvents([withInstances(inputOf(master, now), family.filter((e) => e.recurrenceId !== "" && !local.includes(e)), now)], local.map((e) => e.id));
      // (its series made here and gone from this device, Outlook's occurrences in its place: it goes, and the read brings
      // Outlook's: Astra's verification #6)
      else if (local.length) await store.writeEvents([], local.map((e) => e.id));
      return cal.accountId;
    });
    if (accountId !== null && accountId !== undefined) this.toSend.add(accountId);
    await this.changed();
  }

  /** stage 5: Settings → Calendar's Try again: the changes the server didn't take go again */
  async retrySync(): Promise<void> {
    await this.on();
    this.host.sync?.retry();
  }

  // ───────────────────────────── invitations (§6.1) ─────────────────────────────

  /** An invitation to this account is answered in its calendar: Calendar is on, and the account's is connected there. */
  async answersInvitations(accountId: number): Promise<boolean> {
    return (await this.host.enabled()) && (await this.remote.canAnswer(accountId));
  }

  /**
   * What the account answered an invitation, as its calendar's copy says: the occurrence's own row (matched by its
   * original start), else the series'; null when the calendar has no copy yet, or no answer in it.
   */
  async invitationAnswer(accountId: number, uid: string, occurrenceMs: number | null): Promise<InvitationAnswer | null> {
    const store = this.cal;
    // Outlook names a series' occurrences by the series, never the invitation's UID: the series it was answered in
    const answered = await graphSeriesOf(this.host.store, accountId, uid);
    const series = answered?.series ?? null;
    for (const cal of await store.calendars()) {
      if (cal.accountId !== accountId || !providerMirror(cal)) continue;
      let rows = await store.eventsByUid(cal.id, uid);
      if (!rows.length && series && cal.source === "graph") rows = await store.eventsByUid(cal.id, series);
      const master = rows.find((r) => r.recurrenceId === "");
      const startOf = (r: EventRecord) => (master ? this.occurrenceStart(master, r.recurrenceId) : instantOf((r.detail.recurrenceTime as EventTimeValue | undefined) ?? timeOfKey(r.recurrenceId) ?? r.start));
      const occurrences = rows.filter((r) => r.recurrenceId !== "");
      const own = occurrenceMs !== null ? occurrences.find((r) => startOf(r) === occurrenceMs) : undefined;
      // the series answered as a whole, without its master here (Outlook's): as its next occurrence says (review #11)
      const now = this.host.now();
      const next = !master && occurrenceMs === null ? (occurrences.filter((r) => r.firstMs >= now).sort((x, y) => x.firstMs - y.firstMs)[0] ?? occurrences.at(-1)) : undefined;
      // the series answered as a whole from here: that answer, never one occurrence's own (verification #11)
      if (!own && !master && occurrenceMs === null && answered?.answer && occurrences.length) return answered.answer;
      const row = own ?? master ?? next;
      if (!row) continue;
      const a = row.myAnswer;
      return a === "accepted" || a === "tentative" || a === "declined" ? a : null;
    }
    return null;
  }

  /** Answers an invitation in the account's calendar, which tells the organizer; what went wrong said in plain words. */
  async answerInvitation(accountId: number, a: RemoteAnswer): Promise<void> {
    await this.on();
    try {
      await this.remote.answer(accountId, a);
    } catch (error) {
      if (!(error instanceof RemoteAnswerError)) throw error;
      const outlook = (await this.host.store.accounts.get(accountId))?.kind === "outlook";
      if (error.kind === "missing") throw new RpcError("NOT_FOUND", L(outlook ? "invitation.refused.notInOutlook" : "invitation.refused.notInCalendar"));
      if (error.kind === "refused") throw new RpcError("FORBIDDEN", L("invitation.refused.calendarRefused"));
      throw new RpcError("UNAVAILABLE", L(outlook ? "invitation.refused.outlookFailed" : "invitation.refused.calendarFailed"));
    }
  }

  /**
   * Whether an account's calendars are read while Calendar isn't showing (plan 475 §3: every ~15 minutes for calendars
   * with alerts): a change of its waits to be sent, or an alert in its shown calendars is due in the next day.
   */
  private async wantsBackground(accountId: number): Promise<boolean> {
    const store = this.cal;
    const calendars = (await store.calendars()).filter((c) => c.accountId === accountId && providerMirror(c));
    const ids = new Set(calendars.map((c) => c.id));
    const o = await this.outbox.read();
    if (o.deletes.some((d) => ids.has(d.calendarId)) || o.unmade.some((u) => ids.has(u.calendarId))) return true;
    // a conflict waits for the user, not for a read (verification #10)
    for (const id of [...o.saves, ...o.theirs]) if (ids.has((await store.event(id))?.calendarId ?? -1)) return true;
    const shown = calendars.filter((c) => c.visible).map((c) => c.id);
    if (!shown.length) return false;
    // an alert due in the next day, worked out as the alerts are (an event days away with a long lead counts; Astra's
    // verification #10)
    const now = this.host.now();
    const until = now + DAY_MS;
    const dueIn = async (fromMs: number, toMs: number): Promise<boolean> => {
      const leads = new Map<number, number[]>();
      for (const h of await store.range(fromMs, toMs, shown, { alerts: true })) {
        if (h.status === "cancelled" || h.myAnswer === "declined") continue;
        let eventLeads = leads.get(h.eventId);
        if (!eventLeads) {
          eventLeads = reminderLeads(h);
          leads.set(h.eventId, eventLeads);
        }
        const start = h.allDay ? localDay(h.startMs) : h.startMs;
        if (eventLeads.some((m) => start - m * 60_000 > now && start - m * 60_000 <= until)) return true;
      }
      return false;
    };
    // Check the next day first so an imminent reminder exits early without reading all 28 lead days.
    return (await dueIn(now, until)) || dueIn(until, until + ALERT_LEAD_MAX_MS);
  }

  /** Connecting this account's calendar may start: Calendar is on, and it's a Google or Outlook account. */
  async canConnect(accountId: number): Promise<void> {
    await this.on();
    const account = await this.host.store.accounts.get(accountId);
    if (!account) throw new RpcError("NOT_FOUND", L("errors.accountGone"));
    if (!(await this.remote.connections()).some((c) => c.accountId === accountId)) throw new RpcError("BAD_REQUEST", L("calendar.connect.unsupported"));
  }

  /** A sign-in's grant for the account (connecting it, or a reconnect that kept it): connected and read now, or refused. */
  async connected(accountId: number, granted: boolean): Promise<void> {
    await this.remote.setGrant(accountId, granted ? "granted" : "refused");
    await this.changed();
    if (granted) void this.remote.sync(accountId, true);
  }

  /**
   * The account's calendars no longer shown here: its grant forgotten, its calendars and their events removed from this
   * device (Google and Microsoft keep them; the permission stays with the account's sign-in until it's removed).
   */
  async disconnect(accountId: number): Promise<{ kept: number }> {
    await this.on();
    await this.remote.setGrant(accountId, null);
    const kept = await this.serial(async () => {
      const going = (await this.cal.calendars()).filter((c) => c.accountId === accountId && providerMirror(c));
      return this.dropMirrors(going, accountId);
    });
    await this.changed();
    return { kept };
  }

  /**
   * Provider calendars removed from this device. Changes made here that hadn't reached the provider are kept as events
   * of a Terno calendar (the account's own, else the first), never lost with them; the outbox forgets the rest
   * (Astra's stage 2 review #5). Runs in turn (inside `serial`). How many events were kept.
   */
  async dropMirrors(going: readonly CalendarRecord[], accountId: number | null): Promise<number> {
    if (!going.length) return 0;
    const store = this.cal;
    const ids = new Set(going.map((c) => c.id));
    const o = await this.outbox.read();
    const families = new Map<string, EventRecord[]>();
    const waiting = new Set([...o.saves, ...o.conflicts]);
    for (const id of waiting) {
      const row = await store.event(id);
      if (!row || !ids.has(row.calendarId) || families.has(`${row.calendarId}\n${row.uid}`)) continue;
      const family = await store.eventsByUid(row.calendarId, row.uid);
      // occurrences without their series here (Outlook's): only the ones changed here, each its own (Astra's Outlook
      // review #7: never every occurrence of the series)
      families.set(`${row.calendarId}\n${row.uid}`, family.some((e) => e.recurrenceId === "") ? family : family.filter((e) => waiting.has(e.id)));
    }
    const kept = await this.keepCopies([...families.values()], accountId);
    const rows = new Set((await Promise.all(going.map((c) => store.eventKeys(c.id)))).flat().map((k) => k.id));
    const left = (list: number[]) => list.filter((id) => !rows.has(id));
    await this.outbox.update((x) => ({ saves: left(x.saves), conflicts: left(x.conflicts), forced: left(x.forced), theirs: left(x.theirs), tried: x.tried.filter((t) => !rows.has(t.id)), deletes: x.deletes.filter((d) => !ids.has(d.calendarId)), unmade: x.unmade.filter((u) => !ids.has(u.calendarId)) }));
    for (const c of going) {
      await store.removeCalendar(c.id);
      this.removing.delete(c.syncId);
    }
    return kept;
  }

  /**
   * Families of a provider's events kept as events of a Terno calendar (the account's own, else the first): a series with
   * its occurrences as a series, occurrences without their series each an event of its own. Their guests and the
   * provider's own fields stay behind. Runs in turn (inside `serial`). How many families were kept.
   */
  async keepCopies(families: readonly (readonly EventRecord[])[], accountId: number | null): Promise<number> {
    if (!families.length) return 0;
    const now = this.host.now();
    const target = await this.keepingCalendar(accountId);
    const saves: EventSave[] = [];
    for (const family of families) {
      const uid = `${this.host.uuid()}@terno`;
      const clean = (e: EventRecord, own = uid): EventInput => {
        const input = inputOf(e, now);
        delete input.id;
        return { ...input, calendarId: target.id, syncId: this.host.uuid(), uid: own, remoteId: null, etag: null, detail: { ...stripProvider(input.detail ?? {}), attendees: undefined } };
      };
      const master = family.find((e) => e.recurrenceId === "");
      if (master) {
        const moves = family.filter((e) => e.recurrenceId !== "").map((e) => clean(e));
        saves.push(withInstances(clean(master), moves.map((m, i) => asRecord(m, -1 - i)), now), ...moves.map((m) => withInstances(m, [], now, true)));
      } else {
        // occurrences without their series here: each an event of its own
        for (const e of family) saves.push(withInstances({ ...clean(e, `${this.host.uuid()}@terno`), recurrenceId: undefined }, [], now));
      }
    }
    await this.cal.writeEvents(saves);
    return families.length;
  }

  /** The Terno calendar changes kept from a provider's go to: the account's, else the default one, else one made now. */
  private async keepingCalendar(accountId: number | null): Promise<CalendarRecord> {
    const local = (await this.cal.calendars()).filter((c) => c.source === "local" && c.primary);
    const found = local.find((c) => accountId !== null && c.accountId === accountId) ?? local.find((c) => c.accountId === null) ?? local[0];
    if (found) return found;
    const { locale, catalog } = await mailLocale(this.host);
    // stage 5: the calendar of no account, the same one on every device (Astra's review, 10)
    return this.cal.createCalendar({ syncId: ternoCalendarId(null), accountId: null, source: "local", name: tIn(locale, catalog, "calendar.defaultName"), primary: true, zone: deviceZone(), now: this.host.now() });
  }

  private readonly editors = new Map<string, Set<number>>();

  editingCalendars(client: string, ids: number[]): void {
    if (ids.length) this.editors.set(client, new Set(ids));
    else this.editors.delete(client);
  }

  calendarOpen(id: number): boolean {
    return [...this.editors.values()].some((ids) => ids.has(id));
  }

  private readonly removing = new Set<string>();

  private management(c: CalendarRecord, account?: Account): Pick<CalendarInfo, "createKey" | "deleteKey"> {
    if (c.source === "feed") return { deleteKey: c.syncId };
    if (c.access !== "owner" || this.removing.has(c.syncId)) return {};
    if (c.source === "local") {
      if (c.primary && c.syncId === ternoCalendarId(account?.email ?? null)) return { createKey: c.syncId };
      if (!c.primary && (isExtraCalendar(c.syncId) || this.simulated.has(c.id))) return { deleteKey: c.syncId };
    }
    if (account && this.remote.canManage(c, account)) {
      if (c.primary) return { createKey: c.syncId };
      if (c.sync.canDelete === true) return { deleteKey: c.syncId };
    }
    return {};
  }

  async pendingInvitation(row: EventRecord): Promise<boolean> {
    const sent = sentOf(row.detail);
    if (!sent) return false;
    const parts = [...sent.parts, ...Object.values(sent.told ?? {})];
    const delivery = await this.deliveries(parts);
    return parts.some((p) => delivery(p) === "sending" || delivery(p) === "uncertain");
  }

  private async pendingCalendarWork(c: CalendarRecord): Promise<boolean> {
    if (c.source !== "local") {
      const o = await this.outbox.read();
      const pending = [...o.deletes, ...o.unmade];
      if (pending.some((d) => d.calendarId === c.id)) return true;
      const ids = new Set([...o.saves, ...o.theirs, ...o.conflicts, ...o.forced, ...o.tried.map((t) => t.id), ...pending.flatMap((d) => d.after ?? [])]);
      for (const id of ids) if ((await this.cal.event(id))?.calendarId === c.id) return true;
      return false;
    }
    for (const [i, key] of (await this.cal.eventKeys(c.id)).entries()) {
      if (i % 50 === 49) await this.host.yieldTurn();
      if (await this.host.sync?.conflictOf(c, key.uid)) return true;
      const row = await this.cal.event(key.id);
      if (row && await this.pendingInvitation(row)) return true;
    }
    return false;
  }

  async manageCalendar(action: "create" | "delete", p: ParamsOf<"calendar.createCalendar">): Promise<{ refreshed: boolean }> {
    await this.on();
    const remote = await this.serial(async () => {
      const c = await this.cal.calendar(p.id);
      if (!c || c.syncId !== p.key || (action === "delete" && c.name !== p.name)) throw gone();
      const account = c.accountId === null ? undefined : await this.host.store.accounts.get(c.accountId) ?? undefined;
      const allowed = this.management(c, account);
      if (!(action === "create" ? allowed.createKey : allowed.deleteKey)) throw new RpcError("FORBIDDEN", L("calendar.refused.readonly"));
      if (action === "delete" && await this.pendingCalendarWork(c)) throw new RpcError("FORBIDDEN", L("calendar.manage.pending"));
      if (action === "delete" && this.calendarOpen(c.id)) throw new RpcError("FORBIDDEN", L("calendar.manage.editing"));
      if (c.source !== "local" && c.source !== "feed") {
        if (action === "delete") this.removing.add(c.syncId);
        return c;
      }
      if (action === "create") {
        const made = await this.cal.createCalendar({
          syncId: extraCalendarId(c.syncId, this.host.uuid()), source: "local", accountId: c.accountId,
          name: p.name, primary: false, zone: c.zone ?? deviceZone(), position: (await this.cal.calendars()).length, now: this.host.now(),
        });
        if (this.simulated.has(c.id)) this.simulated.add(made.id);
      } else {
        await this.cal.removeCalendar(c.id);
        this.simulated.delete(c.id);
      }
      return null;
    });
    if (!remote) {
      await this.changed();
      return { refreshed: true };
    }
    let awaitingRemoval = false;
    try {
      const refreshed = await this.remote.manage(remote, action, p.name);
      awaitingRemoval = action === "delete" && !refreshed;
      return { refreshed };
    } finally {
      if (action === "delete" && !awaitingRemoval) this.removing.delete(remote.syncId);
      await this.changed();
    }
  }

  /** Apply the sidebar selection in one turn and publish a single refreshed range. */
  async setVisibility(ids: readonly number[], only: ParamsOf<"calendar.setVisibility">["only"]): Promise<{ ok: true }> {
    await this.on();
    const refresh = new Set<number>();
    let changed = false;
    try {
      await this.serial(async () => {
        const scope = new Set(ids);
        const rows = (await this.cal.calendars()).filter((c) => scope.has(c.id));
        const subset = only && typeof only === "object" && "ids" in only ? new Set(only.ids) : null;
        const selected = (c: CalendarRecord) => only === null || (typeof only === "number" ? c.id === only :
          "ids" in only ? subset!.has(c.id) : c.accountId === only.accountId);
        // A provider sync may have removed members since the group menu opened.
        if (only !== null && rows.filter(selected).length < (subset?.size ?? (typeof only === "number" ? 1 : 2))) throw gone();
        const now = this.host.now();
        let writes = 0;
        // Show every selected calendar before hiding others in case a write fails.
        for (const visible of [true, false]) {
          for (const c of rows) {
            if (c.visible === visible || selected(c) !== visible) continue;
            if (++writes % 50 === 0) await this.host.yieldTurn();
            // Visibility is local to this device. Skip the sync tracker's full list read per write.
            await this.host.store.calendar.updateCalendar(c.id, { visible, now,
              ...((c.source === "google" || c.source === "graph") && { sync: { ...c.sync, mirrorReady: false } }) });
            changed = true;
            if (visible && c.source !== "local" && c.accountId !== null) refresh.add(c.accountId);
          }
        }
      });
    } finally {
      if (changed) await this.changed();
      for (const accountId of refresh) void this.remote.sync(accountId, true);
    }
    return { ok: true };
  }

  /**
   * Plan 534: the calendars a window shows, in their new order. True when that moved accounts too: they have one order
   * everywhere (plan 169).
   */
  async reorder(ids: readonly number[]): Promise<boolean> {
    await this.on();
    const moved = await this.serial(async () => {
      const [calendars, accounts] = await Promise.all([this.cal.calendars(), this.host.store.accounts.list()]);
      const before = accounts.map((a) => a.id);
      const next = reordered(shownOrder(calendars, before, (c) => this.shared(c)), before, ids);
      await this.cal.reorderCalendars(next.calendars);
      if (next.accounts.every((id, i) => id === before[i])) return false;
      await this.host.store.accounts.reorder(next.accounts);
      return true;
    });
    await this.said();
    return moved;
  }

  /** The accounts are in another order: the calendars follow. */
  async accountsReordered(): Promise<void> {
    if (await this.host.enabled()) await this.said();
  }

  async updateCalendar(id: number, patch: { name?: string; color?: string | null; visible?: boolean }): Promise<CalendarInfo> {
    await this.on();
    // in turn with another device's change (Astra's review of stage 5, 9): one applied meanwhile never overwrites it unrecorded
    const c = await this.serial(async () => {
      const row = patch.visible !== undefined ? await this.cal.calendar(id) : null;
      const invalidate = row && row.visible !== patch.visible && (row.source === "graph" || row.source === "google");
      return this.cal.updateCalendar(id, { ...patch, ...(invalidate && { sync: { ...row.sync, mirrorReady: false } }), now: this.host.now() });
    });
    await this.changed();
    // a provider's calendar shown again is read now (hidden ones aren't kept up to date)
    if (patch.visible && c.source !== "local" && c.accountId !== null) void this.remote.sync(c.accountId, true);
    return this.info(c, c.accountId === null ? undefined : await this.host.store.accounts.get(c.accountId) ?? undefined);
  }

  // ───────────────────────────── reading ─────────────────────────────

  /** The instances overlapping [fromMs, toMs): the series reaching into it extended first (bounded per read). */
  async range(fromMs: number, toMs: number, calendarIds?: readonly number[], includeProtection = false): Promise<CalendarInstance[]> {
    await this.on();
    // Edge events may reserve time inside a day even when the meeting itself falls outside it.
    const pad = includeProtection ? 240 * 60_000 : 0;
    await this.serial(() => this.extend(toMs + pad));
    const rows = await this.cal.range(fromMs - pad, toMs + pad, calendarIds);
    const hits = includeProtection ? rows.filter((h) =>
      h.startMs - (h.allDay ? 0 : h.protection?.before ?? 0) * 60_000 < toMs &&
      (h.startMs >= fromMs || h.endMs + (h.allDay ? 0 : h.protection?.after ?? 0) * 60_000 > fromMs)) : rows;
    return hits.map((h) => ({ eventId: h.eventId, occurrenceKey: h.occurrenceKey, calendarId: h.calendarId, startMs: h.startMs, endMs: h.endMs, allDay: h.allDay, title: h.title, location: h.location, status: h.status, myAnswer: h.myAnswer, busy: h.busy, ...(h.protection && { protection: h.protection }), recurring: h.recurring }));
  }

  private async extend(toMs: number): Promise<void> {
    const store = this.cal;
    const due = await store.seriesToExtend(toMs, EXTEND_PER_READ);
    for (const master of due) {
      const overrides = (await store.eventsByUid(master.calendarId, master.uid)).filter((e) => e.recurrenceId !== "");
      const from = master.expandedTo ?? master.firstMs;
      const to = master.untilMs !== null || /(^|;)COUNT=/i.test(master.rrule ?? "") ? EXPANDED_ALL : Math.max(toMs, this.host.now()) + EXTEND_AHEAD_MS;
      const r = expand(master, overrides, from, to);
      // a rule this build can't expand stops being offered (its first occurrence still shows)
      if (!r) await store.extendInstances(master.id, [], EXPANDED_ALL);
      else if (r.expandedTo > from) await store.extendInstances(master.id, r.byEvent.get(master.id) ?? [], r.expandedTo);
      else await store.extendInstances(master.id, [], EXPANDED_ALL);
      await this.host.yieldTurn();
    }
  }

  /** One event as the editor shows it; an occurrence of a series in its own times. */
  async event(id: number, occurrenceKey?: string): Promise<CalendarEventView | null> {
    await this.on();
    const store = this.host.store;
    const e = await store.calendar.event(id);
    if (!e) return null;
    const cal = await store.calendar.calendar(e.calendarId);
    if (!cal) return null;
    let start = e.start, end = e.end;
    if (occurrenceKey && e.rrule) {
      const at = this.occurrenceStart(e, occurrenceKey);
      if (at !== null) {
        const s0 = instantOf(e.start)!, e0 = instantOf(e.end)!;
        start = timeAt(e.start, at);
        end = timeAt(e.end, at + (e0 - s0));
      }
    }
    const source = e.sourceMessageId !== null ? await store.drafts.sourceContext(e.sourceMessageId) : null;
    // a changed occurrence repeats as its series does: what its editor shows, and what "All" keeps (Astra review #4)
    const family = await store.calendar.eventsByUid(e.calendarId, e.uid);
    const series = e.recurrenceId !== "" ? (family.find((m) => m.recurrenceId === "" && m.rrule) ?? null) : null;
    const rule = series ?? e;
    // stage 6: an event of the user's own, in a calendar whose account sends invitations: its guests and their state
    const sender = await this.senderOf(cal);
    const head = headOf(family) ?? e;
    const ours = sender !== null && (head.organizer === null || head.organizer.toLowerCase() === sender.email.toLowerCase());
    const sent = ours ? sentOf(head.detail) : null;
    const parts = sent?.parts ?? [];
    const delivered = await this.deliveries(parts);
    const delivery = overall(parts, delivered);
    const state = ours && !this.simulated.has(cal.id) ? inviteState(family, delivery) : null;
    return {
      id: e.id,
      calendarId: e.calendarId,
      uid: e.uid,
      recurrenceId: e.recurrenceId,
      seriesId: series?.id ?? null,
      title: e.title,
      location: e.location,
      notes: typeof e.detail.notes === "string" ? e.detail.notes : null,
      ...(typeof e.detail.meetingUrl === "string" && { meetingUrl: e.detail.meetingUrl }),
      start,
      end,
      allDay: e.allDay,
      repeat: rule.rrule ? repeatOf(rule.rrule, rule.start) : null,
      rrule: rule.rrule,
      status: e.status,
      myAnswer: e.myAnswer,
      busy: e.busy,
      protection: calendarProtection(e.detail.protection),
      organizer: e.organizer,
      attendees: ours ? guestsOf(head.detail).map((g) => ({ email: g.email, name: g.name, answer: g.answer, ...(g.optional && { optional: true }) })) : providerGuests(e.detail.attendees ?? head.detail.attendees),
      invites: state ? { state, sentTo: sent?.to ?? [], from: sender!.email, revision: familyRevision(family), ops: parts.flatMap((p) => (p.op ? [p.op] : [])), again: parts.some((p) => retryable(delivered(p))) } : null,
      ...(cal.source === "google" && e.detail.selfOrganizer === true && cal.access === "owner" && this.remote.canWrite(cal) && e.remoteId && e.etag && !e.recurrenceId && !e.rrule &&
        { organizerRevision: e.etag }),
      canSplit: writable(cal) && splittable(rule, family),
      canInvite: ours && writable(cal),
      alerts: calendarAlerts(e.detail.alerts),
      ...(cal.source === "google" || this.simulated.has(cal.id) ? {
        emailAlerts: calendarAlerts(e.detail.emailAlerts),
        meetLink: meetingOf(e.detail.google ?? head.detail.google),
      } : cal.source === "graph" ? { meetLink: outlookConference(e.detail.graph ?? head.detail.graph) } : {}),
      ...(cal.source !== "graph" && { visibility: eventVisibility(e.detail) }),
      sourceMessageId: source ? e.sourceMessageId : null,
      sourceThreadId: source?.threadId ?? null,
      writable: this.editable(cal) && (await this.providerEventEditable(cal, family)),
      ...(onlineMeeting(cal, family) && { meeting: true }),
      conflict: cal.source !== "local" && (await this.outbox.read()).conflicts.some((id) => conflictScope(family, e).some((r) => r.id === id)),
      deviceConflict: cal.source === "local" ? ((await this.host.sync?.conflictOf(cal, e.uid)) ?? null) : null,
    };
  }

  /**
   * Stage 6: the account a Terno calendar's invitations go from: a plain IMAP account's (Gmail's and Outlook's calendars
   * are theirs to invite from, stages 2–3). Null for a calendar of no account.
   */
  private async senderOf(cal: CalendarRecord): Promise<Account | null> {
    if (cal.source !== "local" || cal.accountId === null) return null;
    const account = await this.host.store.accounts.get(cal.accountId);
    return account?.kind === "imap" || this.simulated.has(cal.id) ? account : null;
  }

  /**
   * Stage 6: how the last send's messages fared in the outbox (Astra's #10): any that failed, any Terno can't tell
   * about, any still waiting; gone from the outbox, they went.
   */
  /**
   * How each message of a send fared, read from the outbox: one not queued failed (refused) or may have gone (its send
   * interrupted); one the server took for only some guests is partial, one whose recipients aren't known uncertain
   * (verification #6); one pruned from the outbox's history went.
   */
  private async deliveries(parts: readonly Sending[]): Promise<(p: Sending) => Delivery> {
    // by the message's id: the parts are read again from the rows wherever they're asked about
    const byOp = new Map<string, Delivery>();
    for (const p of parts) {
      if (!p.op || byOp.has(p.op)) continue;
      const op = await this.host.store.ops.get(p.op);
      byOp.set(p.op, !op ? "sent" : op.state === "failed" ? "failed" : op.state === "unknown" || op.send_recipient_unknown ? "uncertain" : op.state === "queued" || op.state === "running" ? "sending" : op.send_partial ? "partial" : "sent");
    }
    return (p) => (p.op ? (byOp.get(p.op) ?? "sent") : p.failed ? "failed" : "uncertain");
  }

  /** The instant an occurrence of a series starts, from its key (the series' own clock for a key in UTC). */
  private occurrenceStart(master: EventRecord, key: string): number | null {
    const t = timeOfKey(key);
    if (!t) return null;
    if (t.kind === "date" || t.kind === "zoned") return instantOf(t);
    // a floating key is a wall time on the series' clock
    return master.start.kind === "zoned" ? instantOf({ kind: "zoned", local: t.local, zone: master.start.zone }) : instantOf(t);
  }

  // ───────────────────────────── writing ─────────────────────────────

  async save(p: { id?: number; occurrenceKey?: string; scope?: CalendarScope; draft: CalendarEventDraft }): Promise<{ event: CalendarEventView; undo: string; occurrenceKey: string | null }> {
    await this.on();
    const { saved, undo, at } = await this.serial(async () => {
      const before = p.id === undefined ? [] : await this.familyOf(p.id);
      const saved = await this.write(p);
      // a series saved from one of its occurrences (or made): the editor stays on that occurrence, in its new times (Astra
      // review #6: never the series' first, with the old occurrence's key)
      // (a changed occurrence keeps its own row: the editor stays on it, Astra round 2 #7)
      const at = saved.rrule ? await this.occurrenceAt(saved, p.draft) : null;
      return { saved, undo: await this.remember(before, [saved]), at };
    });
    await this.changed();
    const id = at?.eventId ?? saved.id;
    const key = at && at.eventId === saved.id ? at.key : null;
    return { event: (await this.event(id, key ?? undefined))!, undo, occurrenceKey: key };
  }

  /**
   * The series' occurrence that starts when the draft does (the one the editor was on): the master's, by its key, or a
   * changed occurrence's own row (null when none starts then).
   */
  private async occurrenceAt(series: EventRecord, d: CalendarEventDraft): Promise<{ eventId: number; key: string } | null> {
    const cal = await this.cal.calendar(series.calendarId);
    const at = instantOf(storedTime(d.start, cal?.zone ?? deviceZone()) ?? series.start);
    if (at === null) return null;
    const family = new Set((await this.cal.eventsByUid(series.calendarId, series.uid)).map((e) => e.id));
    const near = await this.cal.range(at - DAY_MS, at + DAY_MS, [series.calendarId]);
    const hit = near.find((h) => h.eventId === series.id && h.startMs === at) ?? near.find((h) => family.has(h.eventId) && h.startMs === at);
    return hit ? { eventId: hit.eventId, key: hit.occurrenceKey } : null;
  }

  /** The rows of an event's family (a series' master and its overrides, or the one event). */
  private async familyOf(id: number): Promise<EventRecord[]> {
    const e = await this.cal.event(id);
    return e ? this.cal.eventsByUid(e.calendarId, e.uid) : [];
  }

  /** Keeps what a change replaced, and what it left, for its Undo (the newest few: an old one is let go). */
  private async remember(before: EventRecord[], after: readonly Pick<EventRecord, "calendarId" | "uid">[]): Promise<string> {
    const token = this.host.uuid();
    const places = [...before, ...after].map((e) => ({ calendarId: e.calendarId, uid: e.uid }));
    const rows = await this.rowsAt(places);
    this.undos.set(token, { before, places, after: fingerprint(rows) });
    await this.track(before, [...rows.values()]);
    if (this.undos.size > UNDO_MAX) this.undos.delete(this.undos.keys().next().value!);
    return token;
  }

  /** A change's rows in providers' calendars, recorded to send (and their accounts' syncs asked for once it's told). */
  private async track(before: readonly EventRecord[], after: readonly EventRecord[]): Promise<void> {
    const calendars = new Map((await this.cal.calendars()).map((c) => [c.id, c]));
    const provider = (id: number) => (calendars.get(id)?.source ?? "local") !== "local";
    if (!(await this.outbox.track(before, after, provider))) return;
    for (const e of [...before, ...after]) {
      const accountId = provider(e.calendarId) ? calendars.get(e.calendarId)?.accountId : null;
      if (accountId != null) this.toSend.add(accountId);
    }
  }

  private async rowsAt(places: readonly { calendarId: number; uid: string }[]): Promise<Map<number, EventRecord>> {
    const rows = new Map<number, EventRecord>();
    // each family read once (a long series' occurrences name the same one a thousand times: Astra's Outlook review #12)
    const seen = new Set<string>();
    for (const place of places) {
      const key = `${place.calendarId}\n${place.uid}`;
      if (seen.has(key)) continue;
      seen.add(key);
      for (const e of await this.cal.eventsByUid(place.calendarId, place.uid)) rows.set(e.id, e);
    }
    return rows;
  }

  /** Takes a save or delete back exactly: the family's rows as they were (gone ones made again), anything since removed. */
  async undo(token: string): Promise<boolean> {
    await this.on();
    const entry = this.undos.get(token);
    if (!entry) return false;
    const done = await this.serial(async () => {
      const store = this.cal;
      const now = this.host.now();
      const current = await this.rowsAt(entry.places);
      // changed since (another window, an import, a later edit): taking this back would undo that too (Astra review #7)
      if (fingerprint(current) !== entry.after) {
        this.undos.delete(token);
        return false;
      }
      const bySyncId = new Map([...current.values()].map((row) => [row.syncId, row.id]));
      const kept = new Set(entry.before.map((e) => bySyncId.get(e.syncId)));
      // removed first (the store's order): a row made since that holds a gone one's place makes way for it
      const remove = [...current.keys()].filter((id) => !kept.has(id));
      const inputs = entry.before.map((e) => {
        const input = inputOf(e, now);
        input.id = bySyncId.get(e.syncId);
        return { e, input };
      });
      const saves = inputs.map(({ e, input }) => {
        if (e.recurrenceId !== "") return withInstances(input, [], now, true);
        const overrides = entry.before.filter((o) => o.recurrenceId !== "" && o.uid === e.uid && o.calendarId === e.calendarId).map((o, i) => ({ ...o, id: -1 - i }));
        return withInstances(input, overrides, now);
      });
      await store.writeEvents(saves, remove);
      const restored = await this.rowsAt(entry.places);
      await this.track([...current.values()], [...restored.values()]);
      // Only a deletion can reallocate IDs. Normalize those and the fresh timestamps
      // for comparison, then update the predecessor to the actual restored revisions.
      const before = new Map(entry.before.map((row) => [row.syncId, row]));
      const previous = fingerprint(new Map(entry.before.map((row) => [row.id, row])));
      const comparable = new Map([...restored].map(([id, row]) => {
        const old = before.get(row.syncId);
        return [id, old ? { ...row, id: old.id, createdAt: old.createdAt, updatedAt: old.updatedAt } : row];
      }));
      if (before.size && fingerprint(comparable) === previous) {
        const after = fingerprint(restored);
        for (const prior of this.undos.values()) {
          if (prior.after === previous) prior.after = after;
        }
      }
      // let go once it's done (a write that failed keeps it, to try again)
      this.undos.delete(token);
      return true;
    });
    if (done) await this.changed();
    return done;
  }

  /** `local`: only a Terno calendar (files and invitations are Terno's own; a provider's events change the provider's way). */
  private async writableCalendar(id: number, local = false): Promise<CalendarRecord> {
    const cal = await this.cal.calendar(id);
    if (!cal) throw gone();
    if (local ? !writable(cal) : !this.editable(cal)) throw new RpcError("FORBIDDEN", L("calendar.refused.readonly"));
    return cal;
  }

  /** A provider's event with guests, or someone else's, isn't changed here (providerEventEditable). */
  private async assertEventEditable(cal: CalendarRecord, family: readonly EventRecord[]): Promise<void> {
    if (onlineMeeting(cal, family)) throw new RpcError("FORBIDDEN", L("calendar.refused.providerMeeting"));
    if (!(await this.providerEventEditable(cal, family))) throw new RpcError("FORBIDDEN", L("calendar.refused.providerGuests"));
  }

  private async write(p: { id?: number; occurrenceKey?: string; scope?: CalendarScope; draft: CalendarEventDraft }): Promise<EventRecord> {
    const store = this.cal;
    const now = this.host.now();
    const d = p.draft;
    const cal = await this.writableCalendar(d.calendarId);
    const zone = cal.zone ?? deviceZone();
    const start = storedTime(d.start, zone), end = storedTime(d.end, zone);
    if (!start || !end) throw invalid();
    const dates = start.kind === "date" && end.kind === "date";
    if (dates !== d.allDay || (!dates && (start.kind === "date" || end.kind === "date"))) throw invalid();
    const startMs = instantOf(start)!, endMs = instantOf(end)!;
    if (endMs < startMs || (d.allDay && endMs === startMs)) throw invalid();
    const fields = {
      title: d.title.trim(),
      location: d.location?.trim() || null,
      busy: d.busy !== false,
    };
    if (d.repeat && ((d.repeat.count && d.repeat.until) || (d.repeat.until && parseDate(d.repeat.until) === null) ||
        (d.repeat.monthly && d.repeat.freq !== "monthly") || (d.repeat.weekdays && d.repeat.freq !== "weekly"))) throw invalid();
    const google = cal.source === "google" || this.simulated.has(cal.id);
    const detailOf = (was: Record<string, unknown>, exception?: EventRecord) => {
      // Saving All from an exception must not copy its private overrides onto every occurrence.
      const leads = (key: "alerts" | "emailAlerts") => {
        const sent = d[key];
        return sent && (!exception || JSON.stringify(sent) !== JSON.stringify(calendarAlerts(exception.detail[key]))) ? sent : calendarAlerts(was[key]);
      };
      const alerts = leads("alerts");
      const emailAlerts = google ? leads("emailAlerts") : [];
      const visibility = exception && d.visibility === eventVisibility(exception.detail) ? undefined : d.visibility;
      if (alerts.length + emailAlerts.length > CALENDAR_ALERTS_MAX) throw invalid();
      const notes = d.notes?.trim() || undefined;
      const link = meetingLink(d.meetingUrl);
      if (d.meetingUrl?.trim() && !link) throw invalid();
      const meetingUrl = d.meetingUrl === undefined || (exception && (exception.detail.meetingUrl ?? null) === (link?.href ?? null))
        ? was.meetingUrl : link?.href;
      if ((calendarDescription({ notes, meetingUrl })?.length ?? 0) > CALENDAR_NOTES_MAX) throw new RpcError("BAD_REQUEST", L("calendar.link.tooLong"));
      const protection = cal.source === "local" && fields.busy
        ? calendarProtection(d.protection === undefined ? was.protection : d.protection) : undefined;
      return { ...was, notes, meetingUrl, alerts, protection,
        ...(google && { emailAlerts }),
        ...(cal.source !== "graph" && visibility && (visibility !== "default" || eventVisibility(was) !== "default" || !!was.visibility) && { visibility }),
      };
    };
    // stage 6: the guests, kept on the series or single event; only of an event the user organizes, from a calendar whose
    // account sends invitations (someone else's invitation keeps its own). Saving tells nobody: Send invitations does.
    const sender = await this.senderOf(cal);
    const withGuests = (head: Pick<EventRecord, "detail" | "organizer"> | null, detail: Record<string, unknown>, from: Account | null = sender): { detail: Record<string, unknown>; organizer: string | null } => {
      let organizer = head?.organizer ?? null;
      let given = d.guests;
      // an event of the user's own not sent yet, moved here from another account's calendar: this account's now, its
      // guests with it (Astra's stage 6 review #11)
      if (organizer !== null && from && from.id !== sender?.id && organizer.toLowerCase() === from.email.toLowerCase() && !sentOf(detail)) {
        organizer = null;
        given ??= guestsOf(detail);
      }
      if (given === undefined) return { detail, organizer };
      if (organizer !== null && organizer.toLowerCase() !== sender?.email.toLowerCase()) return { detail, organizer };
      if (!sender) {
        if (given.length) throw new RpcError("BAD_REQUEST", L("calendar.refused.noSender"));
        return { detail: { ...detail, guests: undefined }, organizer };
      }
      const guests = normalGuests(given, guestsOf(head?.detail ?? {}), sender.email);
      const sent = sentOf(detail) !== null;
      return { detail: { ...detail, guests: guests.length || sent ? guests : undefined }, organizer: guests.length || sent ? sender.email.toLowerCase() : null };
    };

    if (cal.source === "graph" && d.visibility && d.visibility !== "default")
      throw new RpcError("BAD_REQUEST", L("calendar.refused.visibilityMove"));
    if (p.id === undefined) {
      const anchor = d.repeat ? anchorRepeat(start, end, d.repeat) : { start, end };
      if (d.repeat?.until && d.repeat.until < (anchor.start.kind === "date" ? anchor.start.date : anchor.start.local.slice(0, 10))) throw invalid();
      const rrule = d.repeat ? ruleOf(d.repeat, anchor.start) : null;
      const invited = withGuests(null, detailOf({}));
      const input: EventInput = { syncId: this.host.uuid(), calendarId: cal.id, uid: `${this.host.uuid()}@terno`, ...anchor, allDay: d.allDay, firstMs: instantOf(anchor.start)!, rrule, untilMs: rrule ? untilOf(rrule, anchor.start) : null, ...fields, organizer: invited.organizer, sourceMessageId: d.sourceMessageId ?? null, detail: invited.detail, now };
      return (await store.writeEvents([withInstances(input, [], now)]))[0]!;
    }

    const target = await store.event(p.id);
    if (!target) throw gone();
    const home = await this.writableCalendar(target.calendarId);
    const family = await store.eventsByUid(target.calendarId, target.uid);
    await this.assertEventEditable(home, family);
    if (cal.id !== home.id && cal.source === "graph" && family.some((row) => eventVisibility(row.detail) !== "default"))
      throw new RpcError("BAD_REQUEST", L("calendar.refused.visibilityMove"));
    const master = family.find((e) => e.recurrenceId === "") ?? null;
    const overrides = family.filter((e) => e.recurrenceId !== "");
    const series = master?.rrule ? master : null;

    if (p.scope === "future") {
      if (!series || cal.id !== home.id || !writable(home) || d.allDay !== series.allDay || start.kind !== series.start.kind ||
        (start.kind === "zoned" && series.start.kind === "zoned" && start.zone !== series.start.zone) ||
        (d.repeat !== undefined && (!d.repeat || !sameRepeat(d.repeat, repeatOf(series.rrule!, series.start)))) || d.guests?.length) throw cannotSplit();
      const key = target.recurrenceId || p.occurrenceKey || "";
      const exception = overrides.find((o) => o.recurrenceId === key);
      const next: EventInput = { ...inputOf(series, now), ...fields, id: undefined, uid: this.host.uuid() + "@terno", syncId: this.host.uuid(),
        start, end, firstMs: startMs, detail: detailOf(series.detail, exception) };
      let selected: EventRecord | undefined;
      if (exception) {
        const at = this.occurrenceStart(series, key);
        if (at === null || startMs !== exception.firstMs || endMs !== instantOf(exception.end)) throw cannotSplit();
        selected = { ...exception, ...fields, detail: detailOf(exception.detail) };
        // Keep this occurrence's exceptions on its own row. Only the fields the editor changed become defaults.
        next.firstMs = at;
        next.start = timeAt(series.start, at);
        next.end = timeAt(series.end, at + instantOf(series.end)! - series.firstMs);
        if (fields.title === exception.title) next.title = series.title;
        if (fields.location === exception.location) next.location = series.location;
        if (fields.busy === exception.busy) next.busy = series.busy;
        for (const field of ["notes", "protection"]) {
          if (JSON.stringify(selected.detail[field]) === JSON.stringify(exception.detail[field]))
            next.detail![field] = series.detail[field];
        }
      }
      const { saves, remove } = splitSeries(series, family, key, now, next, selected);
      return (await store.writeEvents(saves, remove))[0]!;
    }

    // an occurrence whose series isn't here (Outlook gives occurrences, never their series; an invitation to one
    // occurrence): changed on its own, its siblings as they are; to another calendar, an event of its own there
    if (!series && target.recurrenceId !== "") {
      if (d.repeat) throw invalid();
      const own: EventInput = { ...inputOf(target, now), start, end, allDay: d.allDay, firstMs: startMs, rrule: null, untilMs: null, ...fields, detail: detailOf(target.detail), ...(d.sourceMessageId !== undefined && { sourceMessageId: d.sourceMessageId }), now };
      if (cal.id === target.calendarId) return (await store.writeEvents([withInstances(own, [], now, true)]))[0]!;
      const alone: EventInput = { ...own, id: undefined, syncId: this.host.uuid(), calendarId: cal.id, uid: `${this.host.uuid()}@terno`, recurrenceId: undefined, remoteId: null, etag: null, organizer: null, detail: { ...stripProvider(own.detail ?? {}), ...(google && { emailAlerts: own.detail?.emailAlerts }), recurrenceTime: undefined, attendees: undefined } };
      return (await store.writeEvents([withInstances(alone, [], now)], [target.id]))[0]!;
    }

    // a series changed with no word of which occurrences: the editor took it for one event (made repeating elsewhere since
    // it opened), and a whole series is never rewritten unasked (Astra's review of stage 5's phone tab, #1)
    if (series && !p.scope) throw whichOccurrences();
    // "this" with no occurrence to name would reach them all (Astra review #6)
    if (series && p.scope === "this" && target.recurrenceId === "" && !p.occurrenceKey) throw invalid();
    // one occurrence of a series: its override, written with the master's instances (without its slot) at once
    if (series && p.scope === "this" && (target.recurrenceId !== "" || p.occurrenceKey)) {
      const key = target.recurrenceId || p.occurrenceKey!;
      const was = overrides.find((o) => o.recurrenceId === key);
      const recurrenceTime = timeOfKey(key);
      if (!recurrenceTime) throw invalid();
      const input: EventInput = { ...(was ? inputOf(was, now) : { syncId: this.host.uuid(), calendarId: series.calendarId, uid: series.uid, recurrenceId: key, sourceMessageId: series.sourceMessageId, now }), start, end, allDay: d.allDay, firstMs: startMs, rrule: null, untilMs: null, ...fields, detail: detailOf({ ...(was?.detail ?? { notes: series.detail.notes, protection: series.detail.protection, meetingUrl: series.detail.meetingUrl, alerts: series.detail.alerts, visibility: series.detail.visibility, emailAlerts: series.detail.emailAlerts, demoSample: series.detail.demoSample }), recurrenceTime }), now };
      const others = overrides.filter((o) => o.recurrenceId !== key);
      // the guests are the whole series': one occurrence never changes them (Astra's stage 6 review #5)
      const ownSeries = sender !== null && (series.organizer === null || series.organizer.toLowerCase() === sender.email.toLowerCase());
      if (d.guests !== undefined && ownSeries && !sameGuests(normalGuests(d.guests, guestsOf(series.detail), sender.email), guestsOf(series.detail))) throw new RpcError("BAD_REQUEST", L("calendar.refused.guestsOfAll"));
      const saves = [withInstances(input, [], now, true), withInstances(inputOf(series, now), [...others, asRecord(input, -1)], now)];
      return (await store.writeEvents(saves))[0]!;
    }

    // the whole event, or a whole series (from any of its occurrences: moved by as much as that occurrence moved)
    const base = series ?? target;
    let bStart = start, bEnd = end;
    if (series && (p.occurrenceKey || target.recurrenceId)) {
      const from = target.recurrenceId ? instantOf(target.start) : this.occurrenceStart(series, p.occurrenceKey!);
      if (from === null) throw invalid();
      const s0 = instantOf(series.start)!;
      const shifted = s0 + (startMs - from);
      bStart = timeAt(start, shifted);
      bEnd = timeAt(end, shifted + (endMs - startMs));
    }
    // the repeat the editor was shown, sent back as it was, keeps the rule as written (its own parts, its end)
    const unchanged = d.repeat === undefined || (base.rrule !== null && d.repeat !== null && sameRepeat(d.repeat, repeatOf(base.rrule, base.start)));
    if (!unchanged && d.repeat) ({ start: bStart, end: bEnd } = anchorRepeat(bStart, bEnd, d.repeat));
    if (!unchanged && d.repeat?.until && d.repeat.until < (bStart.kind === "date" ? bStart.date : bStart.local.slice(0, 10))) throw invalid();
    const zoneChanged = base.start.kind !== bStart.kind || (bStart.kind === "zoned" && base.start.kind === "zoned" && bStart.zone !== base.start.zone);
    const rule = d.repeat === undefined && base.rrule ? repeatOf(base.rrule, base.start) : d.repeat;
    const rrule = unchanged && !(zoneChanged && rule?.until) ? base.rrule : rule ? ruleOf(rule, bStart) : null;
    // its occurrences' keys move with its start: what named the old ones (changes, exclusions) no longer means anything
    const moved = !sameTime(bStart, base.start) || (rrule === null && base.rrule !== null);
    if (base.rrule && (!unchanged || zoneChanged) && (overrides.length || (Array.isArray(base.detail.exdates) && base.detail.exdates.length)))
      throw new RpcError("BAD_REQUEST", L("calendar.refused.repeatExceptions"));
    const keep = moved ? [] : overrides;
    const exception = target.id === base.id ? undefined : target;
    if (exception && d.busy === exception.busy) fields.busy = base.busy;
    if (exception && fields.location === exception.location) fields.location = base.location;
    const detail: Record<string, unknown> = detailOf(base.detail, exception);
    if (moved) delete detail.exdates;
    const from = cal.id !== base.calendarId ? await this.senderOf((await store.calendar(base.calendarId))!) : sender;
    const invited = withGuests(base, detail, from);
    const input: EventInput = { ...inputOf(base, now), calendarId: cal.id, start: bStart, end: bEnd, allDay: d.allDay, firstMs: instantOf(bStart)!, rrule, untilMs: rrule ? untilOf(rrule, bStart) : null, ...fields, organizer: invited.organizer, detail: invited.detail, ...(d.sourceMessageId !== undefined && { sourceMessageId: d.sourceMessageId }), now };
    if (cal.id !== base.calendarId) {
      // stage 6: invitations went from the old calendar's account; the guests' copies name it as organizer
      if (sentOf(base.detail) && from?.id !== sender?.id) throw new RpcError("BAD_REQUEST", L("calendar.refused.invitedMove"));
      // never onto a copy of the same event there (by UID): that one's rows would be replaced, past Undo's reach (Astra's
      // stage 4 review #1)
      if ((await store.eventsByUid(cal.id, base.uid)).length) throw new RpcError("BAD_REQUEST", L("calendar.refused.alreadyThere"));
      // to another calendar: the event (and its changed occurrences) start again there, gone from the old one
      delete input.id;
      // a new event there: never the old one's provider id or version, which name another calendar's event (Astra's
      // stage 2 review #4); its new copy is made at the provider before the old one is deleted (google-push.ts)
      const away = (i: EventInput): EventInput => ({ ...i, remoteId: null, etag: null, detail: { ...stripProvider(i.detail ?? {}), ...(google && { google: i.detail?.google, emailAlerts: i.detail?.emailAlerts }), ...(cal.source === "graph" && { graph: i.detail?.graph }) } });
      const moves = keep.map((o) => away({ ...inputOf(o, now), calendarId: cal.id, id: undefined, syncId: this.host.uuid() }));
      const fresh = away({ ...input, syncId: this.host.uuid() });
      const saves = [withInstances(fresh, moves.map((m, i) => asRecord(m, -1 - i)), now), ...moves.map((m) => withInstances(m, [], now, true))];
      return (await store.writeEvents(saves, family.map((e) => e.id)))[0]!;
    }
    const dropped = overrides.filter((o) => !keep.includes(o)).map((o) => o.id);
    return (await store.writeEvents([withInstances(input, keep, now)], dropped))[0]!;
  }

  /** A save with its instances: a master's (its overrides' slots left out) up to its first horizon, or an override's own. */
  async delete(p: { id: number; occurrenceKey?: string; scope?: CalendarScope }): Promise<{ undo: string | null }> {
    await this.on();
    const undo = await this.serial(async (): Promise<string | null> => {
      const store = this.cal;
      const now = this.host.now();
      const target = await store.event(p.id);
      if (!target) return null;
      const cal = await this.writableCalendar(target.calendarId);
      const family = await store.eventsByUid(target.calendarId, target.uid);
      await this.assertEventEditable(cal, family);
      const master = family.find((e) => e.recurrenceId === "" && e.rrule) ?? null;
      if (p.scope === "future") {
        if (!master || !writable(cal)) throw cannotSplit();
        const { saves, remove } = splitSeries(master, family, target.recurrenceId || p.occurrenceKey || "", now);
        await store.writeEvents(saves, remove);
        return this.remember(family, []);
      }
      // an occurrence whose series isn't here: deleted on its own (Outlook deletes that occurrence alone)
      if (!master && target.recurrenceId !== "") {
        await store.writeEvents([], [target.id]);
        await this.dismiss([target]);
        // the whole family is what it was before (its siblings unchanged, so nothing of theirs is sent)
        return this.remember(family, []);
      }
      // a series deleted with no word of which occurrences: never all of them unasked (Astra's review of stage 5's phone tab, #1)
      if (master && !p.scope) throw whichOccurrences();
      // "this" with no occurrence to name would delete them all (Astra review #6)
      if (master && p.scope === "this" && target.recurrenceId === "" && !p.occurrenceKey) throw invalid();
      if (master && p.scope === "this" && (target.recurrenceId !== "" || p.occurrenceKey)) {
        // one occurrence: excluded from the series (and its change, if it had one, removed) in one write
        const key = target.recurrenceId || p.occurrenceKey!;
        const time = timeOfKey(key);
        if (!time) throw invalid();
        const exdates = [...(Array.isArray(master.detail.exdates) ? (master.detail.exdates as EventTimeValue[]) : []), time];
        const removed = family.filter((e) => e.recurrenceId === key).map((e) => e.id);
        const others = family.filter((e) => e.recurrenceId !== "" && e.recurrenceId !== key);
        const input = { ...inputOf(master, now), detail: { ...master.detail, exdates } };
        await store.writeEvents([withInstances(input, others, now)], removed);
        // a changed occurrence an invitation made stays gone when its mail is read again (Astra round 4 #6)
        await this.dismiss(family.filter((e) => e.recurrenceId === key));
        return this.remember(family, []);
      }
      await store.writeEvents([], family.map((e) => e.id));
      await this.dismiss(family);
      return this.remember(family, []);
    });
    await this.changed();
    return { undo };
  }

  // ───────────────────────────── as organizer (stage 6) ─────────────────────────────

  /** Whether what starts now may still write: false once Calendar went off or the backend stopped (Astra round 4 #10). */
  private live(): () => boolean {
    const generation = this.generation;
    return () => !this.stopped && generation === this.generation;
  }

  /**
   * Tells an event's guests (Send invitations, Send update): the whole event as a REQUEST to every guest and a CANCEL to
   * anyone taken off since, from the calendar's account; or with `cancel`, its cancellation to everyone it was sent to,
   * and the event deleted. Each goes as its own message through the account's outbox, as a reply does. What was sent is
   * remembered (`detail.sent`), and the SEQUENCE moves on when what guests see changed. Given the revision the editor
   * showed, a send is refused when the event changed since (another window, an agent: Astra's stage 6 review #3).
   */
  async tellGuests(p: { id: number; cancel?: boolean; revision?: string }): Promise<{ sent: number }> {
    await this.on();
    const live = this.live();
    const outcome = await this.serial(async (): Promise<{ sent: number; error: unknown }> => {
      const store = this.cal;
      const target = await store.event(p.id);
      if (!target) throw gone();
      const cal = await this.writableCalendar(target.calendarId, true);
      if (this.simulated.has(cal.id)) throw new RpcError("FORBIDDEN", L("calendar.demo.offline"));
      const account = await this.senderOf(cal);
      if (!account) throw new RpcError("BAD_REQUEST", L("calendar.refused.noSender"));
      const family = await store.eventsByUid(cal.id, target.uid);
      const head = headOf(family);
      if (!head || (head.organizer !== null && head.organizer.toLowerCase() !== account.email.toLowerCase())) throw new RpcError("FORBIDDEN", L("calendar.refused.notOrganizer"));
      if (p.revision !== undefined && p.revision !== familyRevision(family)) throw new RpcError("STALE", L("calendar.invites.changedElsewhere"));
      const organizer: Organizer = { email: account.email, name: account.senderName || account.displayName || null };
      const now = this.host.now();
      if (!live()) return { sent: 0, error: null };
      const was = sentOf(head.detail);
      const delivered = await this.deliveries([...(was?.parts ?? []), ...Object.values(was?.told ?? {})]);
      // a cancellation begun goes on as one (Send again too): only what of it didn't go, then the event goes (round 3 #6)
      const cancelling = p.cancel === true || was?.whole === true;
      const s = cancelling ? cancelSend(family, organizer, now, delivered) : inviteSend(family, organizer, now, delivered);
      if (!s) {
        if (cancelling) await store.writeEvents([], family.map((e) => e.id));
        return { sent: 0, error: null };
      }
      // each message is kept on the rows before it's queued (their SEQUENCE the one sent), its id once it is: a send cut
      // off between the two reads as one that may have gone, never as sent (verification #2); one queueing refuses is
      // failed, and so is every one after it, so Send again sends exactly those (never one that went)
      const sent: Sent = { ...s.sent, parts: [...s.sent.parts] };
      const record = () =>
        store.writeEvents(
          family.map((e) => {
            const input = { ...inputOf(e, now), sequence: s.sequence, ...(e === head && { organizer: account.email.toLowerCase(), detail: { ...e.detail, sent } }) };
            if (e.recurrenceId !== "") return withInstances(input, [], now, true);
            return withInstances(input, family.filter((o) => o.recurrenceId !== ""), now);
          }),
        );
      await record();
      let queued = 0;
      for (const [i, m] of s.queue.entries()) {
        const at = sent.parts.indexOf(m.part);
        try {
          const cancel = m.part.kind === "cancel";
          const shown = cancel ? { ...(m.part.shown ?? shownNow(head)), location: null, notes: "" } : { ...shownNow(head), location: head.location, notes: calendarDescription(head.detail) ?? "" };
          const op = await this.queueInvite(account, m.part.to, cancel ? "cancel" : was ? "update" : "invite", shown, cancel ? "CANCEL" : "REQUEST", m.ics, now);
          sent.parts[at] = { ...m.part, op };
          // who this REQUEST reached now has what it shows (what they had before kept, should it not go)
          if (!cancel) sent.told = toldAfter(sent, sent.parts[at]!, delivered);
          queued++;
        } catch (error) {
          for (const q of s.queue.slice(i)) sent.parts[sent.parts.indexOf(q.part)] = { ...q.part, failed: true };
          await record();
          return { sent: queued, error };
        }
        await record();
      }
      // the whole cancellation queued: the event goes
      if (cancelling) await store.writeEvents([], family.map((e) => e.id));
      return { sent: queued, error: null };
    });
    await this.changed();
    if (outcome.error) throw outcome.error;
    return { sent: outcome.sent };
  }

  /**
   * One invitation, update or cancellation, queued as a message from the account (its words in the mail's language):
   * what it shows is given (a cancellation: what guests were last shown). Its op's id, for its delivery.
   */
  private async queueInvite(account: Account, to: readonly string[], kind: "invite" | "update" | "cancel", shown: Shown & { location: string | null; notes: string }, method: "REQUEST" | "CANCEL", ics: string, now: number): Promise<string> {
    const { locale, catalog } = await mailLocale(this.host);
    const title = shown.title || tIn(locale, catalog, "calendar.untitled");
    const name = account.senderName || account.displayName || account.email;
    const when = inviteWhen(shown, locale);
    const lines = [tIn(locale, catalog, `calendar.invite.body.${kind}`, { name, title }), tIn(locale, catalog, "calendar.invite.when", { when })];
    if (shown.location && kind !== "cancel") lines.push(tIn(locale, catalog, "calendar.invite.where", { where: shown.location }));
    const queued = await this.host.store.compose.queueSend({
      accountId: account.id,
      to: to.map((email) => ({ name: "", email })),
      cc: [],
      bcc: [],
      subject: tIn(locale, catalog, `calendar.invite.subject.${kind}`, { title }),
      bodyText: [lines.join("\n"), ...(shown.notes && kind !== "cancel" ? [shown.notes] : [])].join("\n\n"),
      recordReply: false,
      calendar: { method, ics },
      now,
    });
    this.host.queued(queued.deltas, queued.threadId);
    return queued.opId;
  }

  /**
   * A guest's REPLY (RFC 5546 §3.2.3) read in the organizer's mail: their answer on the event they were invited to, when
   * it's theirs to give (from them, to an event of this account's that was sent to them, not older than what was sent).
   * Only an answer to the whole event: one to an occurrence alone isn't kept apart yet.
   */
  async fromReply(p: { accountId: number; ics: string; from: string }): Promise<void> {
    if (!(await this.host.enabled())) return;
    const live = this.live();
    const changed = await this.serial(async (): Promise<boolean> => {
      const inv = parseInvitation(p.ics);
      if (!inv || inv.method !== "REPLY") return false;
      const account = await this.host.store.accounts.get(p.accountId);
      if (!account || account.kind !== "imap") return false;
      const whole = inv.events.find((e) => e.recurrenceId === null);
      const attendee = whole?.attendees.length === 1 ? whole.attendees[0]! : null;
      const answer = attendee ? ANSWER_IN[attendee.partstat] : undefined;
      if (!whole || !attendee?.email || !answer) return false;
      for (const c of await this.cal.calendars()) {
        if (c.accountId !== p.accountId || !writable(c)) continue;
        const family = await this.cal.eventsByUid(c.id, inv.uid);
        const head = headOf(family);
        if (!head || head.organizer?.toLowerCase() !== account.email.toLowerCase()) continue;
        const guests = applyReply({ head, organizer: account.email, from: p.from, replyOrganizer: whole.organizer?.email ?? null, organizers: whole.organizers, attendee: attendee.email, answer, sequence: whole.sequence, stampMs: stampMs(whole.stamp) });
        if (!guests) continue;
        if (!live()) return false;
        const now = this.host.now();
        const input = { ...inputOf(head, now), detail: { ...head.detail, guests } };
        await this.cal.writeEvents([withInstances(input, family.filter((o) => o.recurrenceId !== ""), now)]);
        return true;
      }
      return false;
    });
    if (changed) await this.changed();
  }

  /**
   * Rows the user deleted, each component remembered at the revision it had (the series apart from its changes: Astra
   * round 4 #9), so reading their mail again doesn't bring them back (Astra round 3 #1). Only what an invitation or a
   * file wrote has a revision to remember. Stage 5: also what another device deleted (Astra's review of stage 5, 6).
   */
  async dismiss(rows: readonly Pick<EventRecord, "calendarId" | "uid" | "recurrenceId" | "sequence" | "detail">[]): Promise<void> {
    await this.rememberGone(rows.filter((e) => e.detail.invitation !== undefined).map((e) => ({ calendarId: e.calendarId, uid: e.uid, recurrenceId: e.recurrenceId, revision: appliedRevision(e) })));
  }

  private async rememberGone(gone: readonly { calendarId: number; uid: string; recurrenceId: string; revision: Gone }[], live: () => boolean = () => true): Promise<void> {
    if (!gone.length) return;
    const all = await this.dismissed();
    // (Calendar turned off while that read: nothing kept for it: Astra round 5 #8)
    if (!live()) return;
    for (const g of gone) {
      const key = dismissKey(g.calendarId, g.uid, g.recurrenceId);
      const was = all[key];
      delete all[key];
      all[key] = was && compareRevision(was, g.revision) > 0 ? was : g.revision;
    }
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - DISMISSED_MAX))) delete all[k];
    await this.host.store.settings.set(DISMISSED_KEY, all);
  }

  /** What's remembered gone of one event, by RECURRENCE-ID. */
  private static goneOf(all: Readonly<Record<string, Gone>>, calendarId: number, uid: string): Map<string, Gone> {
    const prefix = dismissKey(calendarId, uid, "");
    const out = new Map<string, Gone>();
    for (const [k, v] of Object.entries(all)) if (k.startsWith(prefix) && typeof v?.sequence === "number" && typeof v.stampMs === "number") out.set(k.slice(prefix.length), v);
    return out;
  }

  // ───────────────────────────── files ─────────────────────────────

  /** An .ics file's events added to a calendar (or updated, by UID); what was added and what was left out. */
  async importIcs(calendarId: number, ics: string): Promise<{ added: number; skipped: number }> {
    await this.on();
    const result = await this.serial(async () => {
      const cal = await this.writableCalendar(calendarId, true);
      // a cancellation's file (METHOD:CANCEL) cancels what it names here, never adds it (Astra round 3 #9)
      if (isCancellationFile(ics)) {
        const changed = await this.applyCancel(cal, ics, null, null, () => true);
        return { added: changed, skipped: 0 };
      }
      const read = readIcal(ics, { calendarId: String(calendarId) });
      if (read.kind === "unreadable") throw new RpcError("BAD_REQUEST", L("calendar.import.unreadable"));
      const zone = cal.zone ?? deviceZone();
      const now = this.host.now();
      let added = 0, skipped = read.skipped;
      for (const series of read.series) {
        const parts = [series.master, ...series.overrides].filter((e) => e !== null);
        // each with the revision it brings (SEQUENCE, DTSTAMP), as an invitation's rows keep theirs
        const inputs = parts.map((e) => {
          const input = importInput(e, cal.id, zone, this.host.uuid(), now);
          return input && { ...input, detail: { ...input.detail, invitation: { sequence: input.sequence ?? 0, stampMs: e.stampMs ?? -Infinity } } };
        });
        const read = series.master ? (inputs[0] ?? null) : null;
        if (inputs.some((i) => !i) || (series.master && !read)) { skipped += parts.length; continue; }
        try {
          // a series already here (by UID): its rows are updated in place (the store matches calendar, UID and RECURRENCE-ID),
          // each never by an older copy of itself (Astra round 2 #6), and not at all by the same one (Astra review #9)
          const stored = await this.cal.eventsByUid(cal.id, inputs[0]!.uid);
          const { master, overrides, older } = newerParts(read, (read ? inputs.slice(1) : inputs) as EventInput[], stored, (i) => i.detail!.invitation as Revision);
          const taken = (master ? 1 : 0) + overrides.length;
          // (what's here at that revision already is neither added nor left out)
          skipped += older;
          if (!taken) continue;
          const byKey = new Map(stored.map((e) => [e.recurrenceId, e]));
          // an event the user organizes keeps its guests and what was sent (keepPersonal); a file naming another organizer
          // for it is someone else's copy, never written over it (Astra's stage 6 review #6)
          const head = byKey.get("");
          const incomingOrganizer = (inputs[0]!.organizer ?? null)?.toLowerCase() ?? null;
          if (head && (head.detail.sent !== undefined || head.detail.guests !== undefined) && incomingOrganizer !== null && incomingOrganizer !== head.organizer?.toLowerCase()) { skipped += parts.length; continue; }
          // the user's own fields on what's here stay: their answer, notes and alerts (Astra round 3 #9); what that leaves
          // as it's stored is no change (Astra round 4 #12)
          const mine = (i: EventInput) => keepPersonal(i, byKey.get(i.recurrenceId ?? ""));
          const write = { master: master && mine(master), overrides: overrides.map(mine) };
          if (stored.length && [write.master, ...write.overrides].every((i) => !i || sameEvent(i, byKey.get(i.recurrenceId ?? "")))) continue;
          await writeSeries(this.cal, write.master, write.overrides, stored, now);
          added += taken;
        } catch {
          skipped += parts.length;
        }
        await this.host.yieldTurn();
      }
      return { added, skipped };
    });
    if (result.added) await this.changed();
    return result;
  }

  // ───────────────────────────── invitations ─────────────────────────────

  /**
   * Stage 1 (§6): an invitation on a plain IMAP account, as its Terno calendar should hold it (the plans are
   * `scheduling.ts`'s). Accepted or maybe makes the event; a newer revision updates each component it brings (the user's
   * notes and alerts stay), asking again unless answered; the same revision read again changes only its answer; a
   * cancellation cancels what's there, the series with its changed occurrences. A stored event from another organizer is
   * never touched, and one the user deleted isn't made again by the revision it had. Rechecked inside the calendar's
   * queue, so a call that waited there does nothing once Calendar is off (Astra round 3 #7).
   */
  async fromInvitation(p: { accountId: number; ics: string; method: "REQUEST" | "CANCEL"; answer: InvitationAnswer | "needsAction" | null; answeredInstance: boolean; organizer: string | null; messageId: number }): Promise<void> {
    const generation = this.generation;
    // (checked again before each write: Calendar turned off, or the backend stopping, while this reads writes nothing)
    const live = () => !this.stopped && generation === this.generation;
    const changed = await this.serial(async () => {
      if (!live() || !(await this.host.enabled())) return 0;
      const homes = (await this.cal.calendars()).filter((c) => writable(c) && c.accountId === p.accountId);
      let cal = homes.find((c) => c.primary);
      const uid = homes.length > 1 && parseInvitation(p.ics)?.uid;
      const organizer = p.organizer?.replace(/^mailto:/i, "").toLowerCase();
      if (uid && organizer) {
        for (const home of homes) {
          const stored = await this.cal.eventsByUid(home.id, uid);
          if (CalendarService.organizerOf(stored) === organizer && stored.some((e) => e.detail.invitation)) {
            cal = home;
            break;
          }
        }
      }
      if (!cal) return 0;
      return p.method === "CANCEL" ? this.applyCancel(cal, p.ics, p.organizer, p.messageId, live) : this.applyRequest(cal, p, live);
    });
    if (changed) await this.changed();
  }

  /** The organizer a stored family has (an invitation's), lowercased; null when none says. */
  private static organizerOf(stored: readonly EventRecord[]): string | null {
    return stored.find((e) => e.organizer)?.organizer?.replace(/^mailto:/i, "").toLowerCase() ?? null;
  }

  private async applyRequest(cal: CalendarRecord, p: { ics: string; answer: InvitationAnswer | "needsAction" | null; answeredInstance: boolean; organizer: string | null; messageId: number }, live: () => boolean): Promise<number> {
    const store = this.cal;
    const read = readIcal(p.ics, { calendarId: String(cal.id) });
    if (read.kind === "unreadable") return 0;
    const now = this.host.now();
    const dismissed = await this.dismissed();
    const organizer = p.organizer?.replace(/^mailto:/i, "").toLowerCase() ?? null;
    let changed = 0;
    for (const series of read.series) {
      const parts = [series.master, ...series.overrides].filter((e) => e !== null);
      const inputs = parts.map((e) => importInput(e, cal.id, cal.zone ?? deviceZone(), this.host.uuid(), now));
      if (!inputs.length || inputs.some((i) => !i)) continue;
      const incoming: Incoming[] = inputs.map((input, i) => ({ input: input!, revision: { sequence: input!.sequence ?? 0, stampMs: parts[i]!.stampMs ?? -Infinity } }));
      const uid = incoming[0]!.input.uid;
      const stored = await store.eventsByUid(cal.id, uid);
      // a stored family another organizer's mail mustn't touch (Astra round 3 #2)
      const own = CalendarService.organizerOf(stored);
      if (own !== null && own !== organizer) continue;
      // an event the user organizes (guests invited from here) is never rewritten by mail claiming to be theirs
      if (stored.some((e) => e.detail.guests !== undefined || e.detail.sent !== undefined)) continue;
      // the component answered: the series (or the single event), or the one occurrence an instance's card is about
      const overrides = incoming.filter((i) => (i.input.recurrenceId ?? "") !== "");
      const answered = !p.answeredInstance ? "" : overrides.length === 1 ? overrides[0]!.input.recurrenceId! : null;
      const plan = planRequest({ stored, incoming, answered, answer: p.answer, messageId: p.messageId, dismissed: CalendarService.goneOf(dismissed, cal.id, uid), inputOf: (row) => inputOf(row, now) });
      changed += await this.applyPlan(cal.id, uid, plan, stored, now, live);
    }
    return changed;
  }

  /**
   * A cancellation, from the mail (`organizer`: the stored event's own, or nothing changes: Astra round 4 #1) or a file
   * (null: the user's own pick): a whole one by its UID alone, an occurrence by its RECURRENCE-ID (its DTSTART is
   * optional: Astra round 3 #4). What changed (rows).
   */
  private async applyCancel(cal: CalendarRecord, ics: string, organizer: string | null, messageId: number | null, live: () => boolean): Promise<number> {
    const store = this.cal;
    const parsed = parseInvitation(ics);
    if (!parsed) return 0;
    const stored = await store.eventsByUid(cal.id, parsed.uid);
    if (messageId !== null && (organizer === null || (stored.length > 0 && CalendarService.organizerOf(stored) !== organizer.replace(/^mailto:/i, "").toLowerCase()))) return 0;
    if (messageId === null && !stored.length) return 0;
    const organized = stored.some((e) => e.detail.guests !== undefined || e.detail.sent !== undefined);
    if (messageId !== null && organized) return 0;
    // a file's cancellation of an event the user organizes: only one naming them, as its sole organizer (verification #8)
    if (messageId === null && organized && !parsed.events.every((e) => e.organizers === 1 && (e.organizer?.email ?? null) === CalendarService.organizerOf(stored))) return 0;
    const now = this.host.now();
    const whole = parsed.events.find((e) => e.recurrenceId === null);
    let occurrences: Incoming[] = [];
    if (!whole) {
      const read = readIcal(withOccurrenceStarts(ics), { calendarId: String(cal.id) });
      if (read.kind === "unreadable") return 0;
      occurrences = read.series.flatMap((series) => series.overrides.flatMap((e) => {
        const input = importInput(e, cal.id, cal.zone ?? deviceZone(), this.host.uuid(), now);
        return input && input.uid === parsed.uid ? [{ input, revision: { sequence: e.sequence, stampMs: e.stampMs ?? -Infinity } }] : [];
      }));
    }
    const plan = planCancel({ stored, whole: whole ? { sequence: whole.sequence, stampMs: stampMs(whole.stamp) ?? -Infinity } : null, occurrences, organizer, messageId: messageId ?? stored[0]?.sourceMessageId ?? 0, inputOf: (row) => inputOf(row, now) });
    // (a file's cancellation names no message: the link stays as it was)
    if (messageId === null) for (const x of [...plan.patches, ...plan.overrides]) x.sourceMessageId = stored.find((e) => e.recurrenceId === (x.recurrenceId ?? ""))?.sourceMessageId ?? null;
    return this.applyPlan(cal.id, parsed.uid, plan, stored, now, live);
  }

  /**
   * A plan written: the master (leaving out what it's told to) and changed occurrences, expanded; then the patches (their
   * instances kept); then what it remembers gone. Nothing once `live` says no. Rows written.
   */
  private async applyPlan(calendarId: number, uid: string, plan: Plan, stored: readonly EventRecord[], now: number, live: () => boolean): Promise<number> {
    const store = this.cal;
    if (!live()) return 0;
    let master = plan.master;
    if (master && plan.exclude.length) {
      const times = plan.exclude.map(timeOfKey).filter((t) => t !== null);
      master = { ...master, detail: { ...master.detail, exdates: [...(Array.isArray(master.detail?.exdates) ? (master.detail.exdates as EventTimeValue[]) : []), ...times] } };
    }
    if (master || plan.overrides.length) await writeSeries(this.cal, master, plan.overrides, stored.filter((e) => !plan.drop.includes(e.id)), now, plan.drop);
    if (plan.patches.length && live()) await store.writeEvents(plan.patches.map((input) => ({ input, instances: "keep" as const, expandedTo: stored.find((e) => e.id === input.id)?.expandedTo ?? null })));
    if (plan.remember.length && live()) await this.rememberGone(plan.remember.map((r) => ({ calendarId, uid, ...r })), live);
    const n = (master ? 1 : 0) + plan.overrides.length + plan.patches.length + plan.drop.length;
    if (n) await this.host.yieldTurn();
    return n;
  }

  /** The invitation components the user deleted (or a cancellation named before its event came), with their revisions. */
  private async dismissed(): Promise<Record<string, Gone>> {
    const all = (await this.host.store.settings.get<Record<string, Gone>>(DISMISSED_KEY, {})) ?? {};
    // JSON encodes the missing-DTSTAMP sentinel as null. Restore it before ordering or filtering revisions.
    for (const g of Object.values(all)) if (g?.stampMs === null) g.stampMs = -Infinity;
    return all;
  }

  /**
   * A message's calendar file ("Add to Calendar" on its tile): read here from the stored bytes, added to the account's
   * Terno calendar, else the first calendar shown that takes events (by UID, as any import: twice changes nothing).
   */
  async importFile(accountId: number, assetId: string): Promise<{ added: number; skipped: number; calendar: string }> {
    await this.on();
    const store = this.host.store;
    const info = await store.attachments.info(accountId, assetId);
    if (info.size > CALENDAR_FILE_MAX) throw new RpcError("BAD_REQUEST", L("calendar.import.unreadable"));
    // decoded a stored chunk at a time, a turn between (a whole file at once held the loop: Astra round 3 #12)
    const decoder = new TextDecoder("utf-8", { fatal: false });
    let text = "";
    for (let i = 0; i < Math.ceil(info.size / ATTACHMENT_CHUNK); i++) {
      const chunk = await store.attachments.read(accountId, assetId, i);
      if (chunk === null) throw new RpcError("NOT_FOUND", L("calendar.import.unreadable"));
      text += decoder.decode(base64Bytes(chunk), { stream: true });
      await this.host.yieldTurn();
    }
    text += decoder.decode();
    const calendars = (await store.calendar.calendars()).filter(writable);
    const target = calendars.find((c) => c.primary && c.accountId === accountId) ?? calendars.find((c) => c.visible && c.primary) ?? calendars.find((c) => c.visible) ?? calendars[0];
    if (!target) throw new RpcError("NOT_FOUND", L("calendar.noCalendar"));
    return { ...(await this.importIcs(target.id, text)), calendar: target.name };
  }

  private readonly feedReads = new Set<number>();

  async subscribe({ parentId, url }: ParamsOf<"calendar.subscribe">): Promise<{ ok: true }> {
    await this.on();
    const parent = await this.cal.calendar(parentId);
    if (!parent?.primary) throw gone();
    const source = feedUrl(url);
    if (!this.host.feedFetch) throw invalid();
    const { series, name } = await downloadRoster(this.host.feedFetch, source);
    await this.serial(async () => {
      await this.on();
      if ((await this.cal.calendar(parentId))?.syncId !== parent.syncId) throw gone();
      const calendars = await this.cal.calendars();
      const feeds = calendars.filter((c) => c.source === "feed");
      if (feeds.length >= 20 || feeds.some((c) => c.sync.url === source)) throw new RpcError("BAD_REQUEST", L("calendar.feedLimit"));
      const now = this.host.now();
      const cal = await this.cal.createCalendar({ name, source: "feed", accountId: parent.accountId, access: "reader", syncId: this.host.uuid(),
        position: Math.max(...calendars.filter((c) => c.accountId === parent.accountId).map((c) => c.position)) + 1, now });
      try {
        const saves = await rosterRows(series, cal, now, () => this.host.uuid(), () => this.host.yieldTurn());
        await this.cal.writeEvents(saves);
        await this.cal.updateCalendar(cal.id, { sync: { url: source, checkedAt: now }, now });
      } catch (error) {
        await this.cal.removeCalendar(cal.id);
        throw error;
      }
    });
    await this.changed();
    return { ok: true };
  }

  async refreshFeed(id: number): Promise<{ ok: true }> {
    await this.on();
    const c = await this.cal.calendar(id);
    if (c?.source !== "feed" || typeof c.sync.url !== "string" || !this.host.feedFetch || this.feedReads.has(id)) throw invalid();
    this.feedReads.add(id);
    try {
      const { series } = await downloadRoster(this.host.feedFetch, c.sync.url);
      const now = this.host.now();
      const writes = await rosterRows(series, c, now, () => this.host.uuid(), () => this.host.yieldTurn());
      await this.serial(async () => {
        await this.on();
        const current = await this.cal.calendar(id);
        if (current?.syncId !== c.syncId || current.sync.url !== c.sync.url || this.calendarOpen(id)) throw gone();
        const old = await this.cal.eventKeys(id);
        await this.cal.writeEvents(writes, old.map((e) => e.id));
        await this.cal.updateCalendar(id, { sync: { ...c.sync, checkedAt: now }, now });
      });
      await this.changed();
      return { ok: true };
    } finally { this.feedReads.delete(id); }
  }

  async refreshSubscriptions() {
    if (!(await this.host.enabled())) return;
    for (const c of await this.cal.calendars()) {
      if (c.source === "feed" && c.visible && this.host.now() - Number(c.sync.checkedAt ?? 0) >= 3600000)
        await this.refreshFeed(c.id).catch(() => {});
    }
  }

  async schedules(p: ParamsOf<"calendar.schedules">) {
    await this.on();
    const cal = await this.cal.calendar(p.calendarId);
    if (!cal || (cal.source !== "google" && cal.source !== "graph")) throw new RpcError("FORBIDDEN", L("calendar.scheduleUnavailable"));
    return this.remote.schedule(cal, { ...p, addresses: [...new Set(p.addresses.map((s) => s.toLowerCase()))], kind: "check" });
  }

  async protect(p: ParamsOf<"calendar.protect">): Promise<{ ok: true }> {
    await this.on();
    const destination = await this.writableCalendar(p.calendarId);
    if (destination.source !== "google" || destination.access !== "owner" || !destination.remoteId || !destination.primary)
      throw staleMeeting();
    const { locale, catalog } = await mailLocale(this.host);
    const title = tIn(locale, catalog, p.status === "focus" ? "calendar.field.focus" : "calendar.field.away");
    const revision = JSON.stringify([p.startMs, p.endMs]);
    await this.organizers.run("block:" + destination.syncId + ":" + p.id, {
      kind: "protect", calendar: destination.remoteId, requestId: this.host.uuid(), title,
      startMs: p.startMs, endMs: p.endMs, status: p.status, decline: p.decline, revision,
    }, async (command, beforeWrite) => {
      const row = await this.cal.event(p.id);
      if (!row || row.rrule || row.recurrenceId || row.allDay || !row.busy || row.status === "cancelled" ||
          row.firstMs !== p.startMs || instantOf(row.end) !== p.endMs || p.endMs <= Math.max(p.startMs, this.host.now()) ||
          calendarProtection(row.detail.protection)?.kind !== p.status) throw staleMeeting();
      await this.writableCalendar(row.calendarId, true);
      await this.remote.schedule(destination, command, beforeWrite);
    });
    return { ok: true };
  }

  async organize(p: ParamsOf<"calendar.organize">): Promise<{ ok: true }> {
    await this.on();
    const row = await this.cal.event(p.id);
    if (!row?.remoteId || !row.etag || row.etag !== p.revision || row.rrule || row.recurrenceId) throw staleMeeting();
    const cal = await this.writableCalendar(row.calendarId);
    const account = (await this.host.store.accounts.list()).find((a) => a.id === cal.accountId);
    if (!account || !cal.remoteId || cal.access !== "owner" || cal.source !== "google" || row.detail.selfOrganizer !== true) throw staleMeeting();
    const guests = [...new Set(p.guests.map((s) => s.toLowerCase()))];
    const room = p.room?.toLowerCase();
    if (room && guests.includes(room)) throw staleMeeting();
    await this.organizers.run(row.syncId, { kind: "organize", calendar: cal.remoteId, remoteId: row.remoteId, revision: row.etag,
      email: account.email, guests, room, moveTo: p.moveTo, conference: p.conference, requestId: this.host.uuid() }, async (intent, beforeWrite) => {
      const current = await this.cal.event(row.id);
      if (!current || current.updatedAt !== row.updatedAt || current.etag !== intent.revision || current.syncId !== row.syncId ||
        await this.outbox.holds([row], cal.id, row.remoteId)) throw staleMeeting();
      await this.remote.schedule(cal, intent, beforeWrite);
    });
    return { ok: true };
  }

  // Retain at most one page iterator. A new search supersedes an outstanding one at the next slice.
  private search?: { cursor: string; key: string; revision: number; pages: AsyncGenerator<CalendarHistory> };

  async history(ids: number[], query: string, cursor?: string): Promise<CalendarHistory> {
    await this.on();
    const key = JSON.stringify([ids, query]);
    const previous = this.search;
    if (cursor && (!previous || previous.cursor !== cursor || previous.key !== key || previous.revision !== this.revision))
      throw gone();
    const search = this.search = { key, revision: this.revision, cursor: this.host.uuid(),
      pages: cursor && previous ? previous.pages : this.historyPages(ids, query) };
    const page = await search.pages.next();
    if (this.search !== search || page.done || search.revision !== this.revision) throw gone();
    if (page.value.more) page.value.cursor = search.cursor;
    else this.search = undefined;
    return page.value;
  }

  private async *historyPages(ids: number[], query: string): AsyncGenerator<CalendarHistory> {
    const words = normalizeText(query).split(/\s+/);
    const empty = (): CalendarHistory => ({ matches: [], first: null, last: null, more: false });
    const pages = this.search?.pages;
    let result = empty(), slices = 0;
    const sorted = () => {
      result.matches.sort((a, b) => b.startMs - a.startMs || b.eventId - a.eventId);
      return result;
    };
    for (const id of new Set(ids)) {
      for await (const page of this.cal.scanEvents(id)) {
        if (this.search?.pages !== pages) return;
        for (const e of page) {
          if (e.status === "cancelled") continue;
          result.first = Math.min(result.first ?? Infinity, e.firstMs);
          result.last = Math.max(result.last ?? -Infinity, e.firstMs);
          const people = [...guestsOf(e.detail), ...providerGuests(e.detail.attendees)].map((g) => [g.email, g.name].join(" "));
          const haystack = normalizeText([e.title, e.location, e.detail.notes, e.organizer, ...people].join(" "));
          if (!words.every((w) => haystack.includes(w))) continue;
          result.matches.push({ eventId: e.id, calendarId: id, title: e.title, startMs: e.firstMs, allDay: e.allDay });
          if (result.matches.length === 25) {
            yield { ...sorted(), more: true };
            result = empty();
            slices = 0;
          }
        }
        await this.host.yieldTurn();
        if (++slices === 32) {
          yield { ...sorted(), more: true };
          result = empty();
          slices = 0;
        }
      }
    }
    yield sorted();
  }

  async exportCalendar(id: number, roster: boolean | "public" = false) {
    await this.on();
    return this.serial(async () => {
      const cal = await this.cal.calendar(id);
      if (!cal) throw gone();
      const events: ReturnType<typeof engineEvent>[] = [];
      if (roster) {
        // The publishable file contains effective intervals only. No recurrence keys or exception details.
        const now = this.host.now(), until = now + 90 * DAY_MS;
        const { locale, catalog } = await mailLocale(this.host);
        const title = tIn(locale, catalog, "calendar.field.busy");
        const zone = deviceZone();
        const range = paddedRange(now, until);
        await this.extend(range.endMs);
        const hits = await this.cal.range(range.startMs, range.endMs, [id]);
        const utc = (ms: number) => ({ kind: "zoned" as const, local: new Date(ms).toISOString().slice(0, 19), zone: "UTC" });
        const date = (ms: number) => ({ kind: "date" as const, date: new Date(ms).toISOString().slice(0, 10) });
        const publicIds = new Set<number>();
        if (roster === "public") {
          if (!writable(cal)) throw gone();
          // A private override of a public series has its own event ID. Never inherit the master's permission here.
          const requested = new Set(hits.map((h) => h.eventId));
          for await (const page of this.cal.scanEvents(id)) {
            for (const e of page) {
              if (requested.delete(e.id) && e.detail.visibility === "public") publicIds.add(e.id);
            }
            if (!requested.size) break;
            await this.host.yieldTurn();
          }
        }
        const today = Math.floor(zoneTimeline(zone)!.wallAt(now) / DAY_MS) * DAY_MS;
        type RosterSpan = Pick<CalendarInstance, "startMs" | "endMs"> & Partial<Pick<CalendarInstance, "title" | "allDay" | "busy" | "status">>;
        const spans: RosterSpan[] = roster === "public"
          ? hits.filter((h) => publicIds.has(h.eventId) && h.myAnswer !== "declined")
          : busyStretches(hits, zone);
        for (const span of spans) {
          const start = Math.max(span.allDay ? today : now, span.startMs);
          const end = Math.min(span.allDay ? today + 90 * DAY_MS : until, span.endMs);
          if (end <= start) continue;
          if (events.length >= 5000) throw new RpcError("BAD_REQUEST", L("calendar.exportLarge"));
          const uid = this.host.uuid() + "@terno";
          events.push({
            id: uid, calendarId: "", uid, title: span.title ?? title,
            start: span.allDay ? date(start) : utc(start),
            end: span.allDay ? date(end) : utc(end),
            recurrence: null, recurrenceId: null, busy: span.busy ?? true, status: span.status === "tentative" ? "tentative" : "confirmed", description: null, location: null,
            organizer: null, attendees: [], alerts: [], sequence: 0, stampMs: null, remoteId: null, etag: null, extra: {},
          });
          if (events.length % 64 === 0) await this.host.yieldTurn();
        }
        const ics = exportIcs(events, roster === "public" ? tIn(locale, catalog, "calendar.defaultName") : title, now);
        if (new TextEncoder().encode(ics).length > 1024 * 1024) throw new RpcError("BAD_REQUEST", L("calendar.exportLarge"));
        return { ics, filename: "availability.ics" };
      }
      let size = 0;
      for await (const page of this.cal.scanEvents(id)) {
        for (const row of page) {
          const event = engineEvent(row);
          size += JSON.stringify(event).length;
          if (events.length >= 5000 || size > CALENDAR_FILE_MAX) throw new RpcError("BAD_REQUEST", L("calendar.exportLarge"));
          events.push(event);
        }
        await this.host.yieldTurn();
      }
      const ics = exportIcs(events, cal.name, this.host.now());
      if (new TextEncoder().encode(ics).length > CALENDAR_FILE_MAX) throw new RpcError("BAD_REQUEST", L("calendar.exportLarge"));
      return { ics, filename: icsFilename(cal.name) };
    });
  }

  /** An event (with its series and changed occurrences) as an .ics file. */
  async exportIcs(id: number, schedule?: { at: number; locations: boolean }) {
    await this.on();
    const store = this.cal;
    if (schedule) return this.serial(async () => {
      const event = await store.event(id);
      if (!event) throw gone();
      // Keep nearby earlier exceptions when the user opens the menu mid-series.
      const family = await store.eventsByUid(event.calendarId, event.uid);
      const records = new Map(family.map((e) => [e.id, e]));
      const first = family.reduce((n, e) => Math.min(n, e.firstMs), schedule.at);
      const from = schedule.at - first < 89 * DAY_MS ? first : schedule.at - 7 * DAY_MS;
      const until = from + 90 * DAY_MS;
      await this.extend(until);
      const master = family.find((e) => !e.recurrenceId && e.rrule);
      if (master && ((await store.event(master.id))?.expandedTo ?? 0) < until) {
        throw new RpcError("BAD_REQUEST", L("calendar.exportIncomplete"));
      }
      const hits = await store.range(from, until, [event.calendarId]);
      const rows = [];
      const events: ReturnType<typeof engineEvent>[] = [];
      const time = (ms: number, allDay: boolean) => allDay
        ? { kind: "date" as const, date: new Date(ms).toISOString().slice(0, 10) }
        : { kind: "zoned" as const, local: new Date(ms).toISOString().slice(0, 19), zone: "UTC" };
      let size = 0;
      for (const h of hits) {
        const record = records.get(h.eventId);
        if (!record || h.myAnswer === "declined" || h.status === "cancelled") continue;
        const { startMs, endMs, title, allDay } = h;
        const location = schedule.locations && h.location && !/(?:[a-z]+:|www\.|\b[\w-]+\.[a-z]{2,}\b|@)/i.test(h.location) ? h.location : null;
        size += title.length + (location?.length ?? 0);
        if (rows.length >= 5000 || size > CALENDAR_FILE_MAX) throw new RpcError("BAD_REQUEST", L("calendar.exportLarge"));
        rows.push({ startMs, endMs, title, allDay, location, nonpublic: record.detail.visibility !== "public" });
        // A detached snapshot. Never carry through recurrence, provider IDs or private fields.
        const uid = this.host.uuid() + "@terno";
        events.push({
          id: uid, calendarId: "", uid, title, location, start: time(startMs, allDay), end: time(endMs, allDay),
          recurrence: null, recurrenceId: null, busy: true, status: "confirmed", description: null, organizer: null,
          attendees: [], alerts: [], sequence: 0, stampMs: null, remoteId: null, etag: null, extra: {},
        });
        if (events.length % 64 === 0) await this.host.yieldTurn();
      }
      const ics = exportIcs(events, "", this.host.now());
      if (new TextEncoder().encode(ics).length > CALENDAR_FILE_MAX) throw new RpcError("BAD_REQUEST", L("calendar.exportLarge"));
      return { ics, filename: "schedule.ics", schedule: rows };
    });
    const e = await store.event(id);
    if (!e) throw gone();
    const family = await store.eventsByUid(e.calendarId, e.uid);
    const cal = await store.calendar(e.calendarId);
    return { filename: icsFilename(e.title), ics: exportIcs(family.map(engineEvent), cal?.name ?? "", this.host.now()) };
  }

  /** The horizon from now: what's kept written ahead (for tests and the perf gate). */
  static readonly horizonMs = HORIZON_MS;
}
