// Plan 475: the calendar on the backend. It keeps the Terno calendars (one per IMAP account, or one of its own when
// there's none), saves events with their instances (a series expanded up to a horizon, extended as views read past it),
// and tells the windows when anything changed. Nothing runs while Calendar is off: no timer, no read, no write.

import type { CalendarEventDraft, CalendarEventView, CalendarInfo, CalendarInstance, CalendarScope, CalendarState } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { L, tIn } from "@terno/i18n";
import type { CalendarRecord, EventInput, EventRecord, EventSave, EventTimeValue, MailStore } from "@terno/store";
import { EXPANDED_ALL, HORIZON_MS, engineEvent, expand, firstHorizon } from "./expand";
import { mailLocale } from "../mail-locale";
import { exportIcs, icsFilename, importInput, readIcal } from "./transfer";
import { deviceZone, instantOf, repeatOf, ruleOf, storedTime, timeAt, timeOfKey, untilOf } from "./times";

export interface CalendarHost {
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
}

/** Series extended per range read at most (the rest on the next read: a view never waits on all of them). */
const EXTEND_PER_READ = 200;
/** A view reading past a series' horizon extends it this far beyond what it reads. */
const EXTEND_AHEAD_MS = 180 * 86_400_000;

const invalid = () => new RpcError("BAD_REQUEST", L("calendar.refused.invalid"));
const gone = () => new RpcError("NOT_FOUND", L("calendar.refused.gone"));

const writable = (c: CalendarRecord) => c.source === "local" && (c.access === "owner" || c.access === "writer");

/** The stored event as a save's input (what isn't changing kept as it is). */
function inputOf(e: EventRecord, now: number): EventInput {
  return {
    id: e.id,
    syncId: e.syncId,
    calendarId: e.calendarId,
    remoteId: e.remoteId,
    uid: e.uid,
    recurrenceId: e.recurrenceId,
    start: e.start,
    end: e.end,
    allDay: e.allDay,
    firstMs: e.firstMs,
    rrule: e.rrule,
    untilMs: e.untilMs,
    status: e.status === "unknown" ? undefined : e.status,
    myAnswer: e.myAnswer === "unknown" ? undefined : e.myAnswer,
    busy: e.busy,
    title: e.title,
    location: e.location,
    organizer: e.organizer,
    etag: e.etag,
    sequence: e.sequence,
    sourceMessageId: e.sourceMessageId,
    detail: e.detail,
    now,
  };
}

/**
 * A save's input as the record it will be, for the expander before the store gives it an id. Stand-in ids are distinct
 * (0 a new master, below 0 its overrides): instances are told apart by event, so two sharing one would swap rows.
 */
function asRecord(input: EventInput, id: number): EventRecord {
  return {
    id,
    syncId: input.syncId,
    calendarId: input.calendarId,
    remoteId: input.remoteId ?? null,
    uid: input.uid,
    recurrenceId: input.recurrenceId ?? "",
    start: input.start,
    end: input.end,
    allDay: input.allDay,
    firstMs: input.firstMs,
    rrule: input.rrule ?? null,
    untilMs: input.untilMs ?? null,
    expandedTo: null,
    status: input.status ?? "confirmed",
    myAnswer: input.myAnswer ?? null,
    busy: input.busy !== false,
    title: input.title,
    location: input.location ?? null,
    organizer: input.organizer ?? null,
    etag: input.etag ?? null,
    sequence: input.sequence ?? 0,
    sourceMessageId: input.sourceMessageId ?? null,
    detail: input.detail ?? {},
    createdAt: input.now,
    updatedAt: input.now,
  };
}

const sameTime = (a: EventTimeValue, b: EventTimeValue) => JSON.stringify(a) === JSON.stringify(b);
const alertsOf = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0) : []);

/** Changes kept for Undo (each a family's rows as they were). */
const UNDO_MAX = 50;

export class CalendarService {
  private revision = 0;
  private readonly undos = new Map<string, { before: EventRecord[]; places: { calendarId: number; uid: string }[] }>();
  /** writes run one at a time: a series is never expanded twice at once */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly host: CalendarHost) {}

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => {});
    return run;
  }

  private async on(): Promise<void> {
    if (!(await this.host.enabled())) throw new RpcError("FORBIDDEN", L("calendar.refused.off"));
  }

  // ───────────────────────────── state ─────────────────────────────

  async state(): Promise<CalendarState> {
    if (!(await this.host.enabled())) return { enabled: false, calendars: [], revision: this.revision };
    const calendars = await this.host.store.calendar.calendars();
    return { enabled: true, calendars: calendars.map((c) => this.info(c)), revision: this.revision };
  }

  private info(c: CalendarRecord): CalendarInfo {
    return { id: c.id, accountId: c.accountId, source: c.source, name: c.name, color: c.color, visible: c.visible, primary: c.primary, writable: writable(c) };
  }

  private async changed(): Promise<void> {
    this.revision++;
    this.host.emit(await this.state());
  }

  /** Calendar turned on or off on this device (or the backend started with it on): the Terno calendars, then the windows. */
  async settingsChanged(): Promise<void> {
    if (await this.host.enabled()) await this.serial(() => this.ensureTernoCalendars());
    await this.changed();
  }

  /** Accounts came or went: an IMAP account added while Calendar is on gets its Terno calendar. */
  async accountsChanged(): Promise<void> {
    if (!(await this.host.enabled())) return;
    if (await this.serial(() => this.ensureTernoCalendars())) await this.changed();
  }

  /**
   * One Terno calendar per IMAP account, named for it; with no IMAP account and no Terno calendar at all, one of its
   * own ("Calendar") so events always have somewhere to go. Never removes one: its events are the user's alone.
   */
  private async ensureTernoCalendars(): Promise<boolean> {
    const store = this.host.store;
    const [accounts, calendars] = await Promise.all([store.accounts.list(), store.calendar.calendars()]);
    const local = calendars.filter((c) => c.source === "local");
    const now = this.host.now();
    let made = false;
    for (const a of accounts) {
      if (a.kind !== "imap" || local.some((c) => c.accountId === a.id)) continue;
      await store.calendar.createCalendar({ syncId: this.host.uuid(), accountId: a.id, source: "local", name: a.email, primary: true, zone: deviceZone(), position: local.length, now });
      made = true;
    }
    if (!made && local.length === 0) {
      const { locale, catalog } = await mailLocale(this.host);
      await store.calendar.createCalendar({ syncId: this.host.uuid(), accountId: null, source: "local", name: tIn(locale, catalog, "calendar.defaultName"), primary: true, zone: deviceZone(), now });
      made = true;
    }
    return made;
  }

  async updateCalendar(id: number, patch: { name?: string; color?: string | null; visible?: boolean }): Promise<CalendarInfo> {
    await this.on();
    const c = await this.host.store.calendar.updateCalendar(id, { ...patch, now: this.host.now() });
    await this.changed();
    return this.info(c);
  }

  // ───────────────────────────── reading ─────────────────────────────

  /** The instances overlapping [fromMs, toMs): the series reaching into it extended first (bounded per read). */
  async range(fromMs: number, toMs: number, calendarIds?: readonly number[]): Promise<CalendarInstance[]> {
    await this.on();
    await this.serial(() => this.extend(toMs));
    const hits = await this.host.store.calendar.range(fromMs, toMs, calendarIds);
    return hits.map((h) => ({ eventId: h.eventId, occurrenceKey: h.occurrenceKey, calendarId: h.calendarId, startMs: h.startMs, endMs: h.endMs, allDay: h.allDay, title: h.title, location: h.location, status: h.status, myAnswer: h.myAnswer, busy: h.busy, recurring: h.recurring }));
  }

  private async extend(toMs: number): Promise<void> {
    const store = this.host.store.calendar;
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
    return {
      id: e.id,
      calendarId: e.calendarId,
      uid: e.uid,
      recurrenceId: e.recurrenceId,
      title: e.title,
      location: e.location,
      notes: typeof e.detail.notes === "string" ? e.detail.notes : null,
      start,
      end,
      allDay: e.allDay,
      repeat: e.rrule ? repeatOf(e.rrule, e.start) : null,
      rrule: e.rrule,
      status: e.status,
      myAnswer: e.myAnswer,
      busy: e.busy,
      organizer: e.organizer,
      attendees: [],
      alerts: alertsOf(e.detail.alerts),
      sourceMessageId: source ? e.sourceMessageId : null,
      sourceThreadId: source?.threadId ?? null,
      writable: writable(cal),
    };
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

  async save(p: { id?: number; occurrenceKey?: string; scope?: CalendarScope; draft: CalendarEventDraft }): Promise<{ event: CalendarEventView; undo: string }> {
    await this.on();
    const { saved, undo } = await this.serial(async () => {
      const before = p.id === undefined ? [] : await this.familyOf(p.id);
      const saved = await this.write(p);
      return { saved, undo: this.remember(before, [saved]) };
    });
    await this.changed();
    return { event: (await this.event(saved.id))!, undo };
  }

  /** The rows of an event's family (a series' master and its overrides, or the one event). */
  private async familyOf(id: number): Promise<EventRecord[]> {
    const e = await this.host.store.calendar.event(id);
    return e ? this.host.store.calendar.eventsByUid(e.calendarId, e.uid) : [];
  }

  /** Keeps what a change replaced, for its Undo (the newest few: an old one is let go). */
  private remember(before: EventRecord[], after: readonly Pick<EventRecord, "calendarId" | "uid">[]): string {
    const token = this.host.uuid();
    const places = [...before, ...after].map((e) => ({ calendarId: e.calendarId, uid: e.uid }));
    this.undos.set(token, { before, places });
    if (this.undos.size > UNDO_MAX) this.undos.delete(this.undos.keys().next().value!);
    return token;
  }

  /** Takes a save or delete back exactly: the family's rows as they were (gone ones made again), anything since removed. */
  async undo(token: string): Promise<boolean> {
    await this.on();
    const entry = this.undos.get(token);
    if (!entry) return false;
    this.undos.delete(token);
    await this.serial(async () => {
      const store = this.host.store.calendar;
      const now = this.host.now();
      const current = new Map<number, EventRecord>();
      for (const place of entry.places) for (const e of await store.eventsByUid(place.calendarId, place.uid)) current.set(e.id, e);
      const kept = new Set(entry.before.map((e) => e.id));
      // removed first (the store's order): a row made since that holds a gone one's place makes way for it
      const remove = [...current.keys()].filter((id) => !kept.has(id));
      const inputs = entry.before.map((e) => {
        const input = inputOf(e, now);
        if (!current.has(e.id)) delete input.id;
        return { e, input };
      });
      const saves = inputs.map(({ e, input }) => {
        if (e.recurrenceId !== "") return this.withInstances(input, [], now, true);
        const overrides = entry.before.filter((o) => o.recurrenceId !== "" && o.uid === e.uid && o.calendarId === e.calendarId).map((o, i) => ({ ...o, id: -1 - i }));
        return this.withInstances(input, overrides, now);
      });
      await store.writeEvents(saves, remove);
    });
    await this.changed();
    return true;
  }

  private async writableCalendar(id: number): Promise<CalendarRecord> {
    const cal = await this.host.store.calendar.calendar(id);
    if (!cal) throw gone();
    if (!writable(cal)) throw new RpcError("FORBIDDEN", L("calendar.refused.readonly"));
    return cal;
  }

  private async write(p: { id?: number; occurrenceKey?: string; scope?: CalendarScope; draft: CalendarEventDraft }): Promise<EventRecord> {
    const store = this.host.store.calendar;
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
    const detailOf = (was: Record<string, unknown>) => ({ ...was, notes: d.notes?.trim() || undefined, alerts: d.alerts ?? alertsOf(was.alerts) });

    if (p.id === undefined) {
      const rrule = d.repeat ? ruleOf(d.repeat, start) : null;
      const input: EventInput = { syncId: this.host.uuid(), calendarId: cal.id, uid: `${this.host.uuid()}@terno`, start, end, allDay: d.allDay, firstMs: startMs, rrule, untilMs: rrule ? untilOf(rrule, start) : null, ...fields, sourceMessageId: d.sourceMessageId ?? null, detail: detailOf({}), now };
      return (await store.writeEvents([this.withInstances(input, [], now)]))[0]!;
    }

    const target = await store.event(p.id);
    if (!target) throw gone();
    await this.writableCalendar(target.calendarId);
    const family = await store.eventsByUid(target.calendarId, target.uid);
    const master = family.find((e) => e.recurrenceId === "") ?? null;
    const overrides = family.filter((e) => e.recurrenceId !== "");
    const series = master?.rrule ? master : null;

    // one occurrence of a series: its override, written with the master's instances (without its slot) at once
    if (series && p.scope === "this" && (target.recurrenceId !== "" || p.occurrenceKey)) {
      const key = target.recurrenceId || p.occurrenceKey!;
      const was = overrides.find((o) => o.recurrenceId === key);
      const recurrenceTime = timeOfKey(key);
      if (!recurrenceTime) throw invalid();
      const input: EventInput = { ...(was ? inputOf(was, now) : { syncId: this.host.uuid(), calendarId: series.calendarId, uid: series.uid, recurrenceId: key, now }), start, end, allDay: d.allDay, firstMs: startMs, rrule: null, untilMs: null, ...fields, detail: detailOf({ ...(was?.detail ?? { notes: series.detail.notes, alerts: series.detail.alerts }), recurrenceTime }), now };
      const others = overrides.filter((o) => o.recurrenceId !== key);
      const saves = [this.withInstances(input, [], now, true), this.withInstances(inputOf(series, now), [...others, asRecord(input, -1)], now)];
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
    const rrule = d.repeat === undefined ? base.rrule : d.repeat ? ruleOf(d.repeat, bStart) : null;
    // its occurrences' keys move with its start: what named the old ones (changes, exclusions) no longer means anything
    const moved = !sameTime(bStart, base.start) || (rrule === null && base.rrule !== null);
    const keep = moved ? [] : overrides;
    const detail: Record<string, unknown> = detailOf(base.detail);
    if (moved) delete detail.exdates;
    const input: EventInput = { ...inputOf(base, now), calendarId: cal.id, start: bStart, end: bEnd, allDay: d.allDay, firstMs: instantOf(bStart)!, rrule, untilMs: rrule ? untilOf(rrule, bStart) : null, ...fields, detail, ...(d.sourceMessageId !== undefined && { sourceMessageId: d.sourceMessageId }), now };
    if (cal.id !== base.calendarId) {
      // to another calendar: the event (and its changed occurrences) start again there, gone from the old one
      delete input.id;
      const moves = keep.map((o) => ({ ...inputOf(o, now), calendarId: cal.id, id: undefined, syncId: this.host.uuid() }));
      const fresh = { ...input, syncId: this.host.uuid() };
      const saves = [this.withInstances(fresh, moves.map((m, i) => asRecord(m, -1 - i)), now), ...moves.map((m) => this.withInstances(m, [], now, true))];
      return (await store.writeEvents(saves, family.map((e) => e.id)))[0]!;
    }
    const dropped = overrides.filter((o) => !keep.includes(o)).map((o) => o.id);
    return (await store.writeEvents([this.withInstances(input, keep, now)], dropped))[0]!;
  }

  /** A save with its instances: a master's (its overrides' slots left out) up to its first horizon, or an override's own. */
  private withInstances(input: EventInput, overrides: readonly EventRecord[], now: number, lone = false): EventSave {
    const me = asRecord(input, input.id ?? 0);
    const r = lone ? expand(null, [me], -8.64e15, EXPANDED_ALL) : expand(me, overrides, me.firstMs, firstHorizon(me, now));
    // a rule this build can't expand: its first occurrence alone, never nothing
    if (!r) return { input, instances: [{ occurrenceKey: "first", startMs: me.firstMs, endMs: Math.max(me.firstMs, instantOf(me.end) ?? me.firstMs), allDay: me.allDay }], expandedTo: EXPANDED_ALL };
    return { input, instances: r.byEvent.get(me.id) ?? [], expandedTo: lone ? null : r.expandedTo };
  }

  async delete(p: { id: number; occurrenceKey?: string; scope?: CalendarScope }): Promise<{ undo: string | null }> {
    await this.on();
    const undo = await this.serial(async (): Promise<string | null> => {
      const store = this.host.store.calendar;
      const now = this.host.now();
      const target = await store.event(p.id);
      if (!target) return null;
      await this.writableCalendar(target.calendarId);
      const family = await store.eventsByUid(target.calendarId, target.uid);
      const token = this.remember(family, []);
      const master = family.find((e) => e.recurrenceId === "" && e.rrule) ?? null;
      if (master && p.scope === "this" && (target.recurrenceId !== "" || p.occurrenceKey)) {
        // one occurrence: excluded from the series (and its change, if it had one, removed) in one write
        const key = target.recurrenceId || p.occurrenceKey!;
        const time = timeOfKey(key);
        if (!time) throw invalid();
        const exdates = [...(Array.isArray(master.detail.exdates) ? (master.detail.exdates as EventTimeValue[]) : []), time];
        const removed = family.filter((e) => e.recurrenceId === key).map((e) => e.id);
        const others = family.filter((e) => e.recurrenceId !== "" && e.recurrenceId !== key);
        const input = { ...inputOf(master, now), detail: { ...master.detail, exdates } };
        await store.writeEvents([this.withInstances(input, others, now)], removed);
        return token;
      }
      await store.writeEvents([], family.map((e) => e.id));
      return token;
    });
    await this.changed();
    return { undo };
  }

  // ───────────────────────────── files ─────────────────────────────

  /** An .ics file's events added to a calendar (or updated, by UID); what was added and what was left out. */
  async importIcs(calendarId: number, ics: string): Promise<{ added: number; skipped: number }> {
    await this.on();
    const result = await this.serial(async () => {
      const cal = await this.writableCalendar(calendarId);
      const read = readIcal(ics, { calendarId: String(calendarId) });
      if (read.kind === "unreadable") throw new RpcError("BAD_REQUEST", L("calendar.import.unreadable"));
      const zone = cal.zone ?? deviceZone();
      const now = this.host.now();
      let added = 0, skipped = read.skipped;
      for (const series of read.series) {
        const parts = [series.master, ...series.overrides].filter((e) => e !== null);
        const inputs = parts.map((e) => importInput(e, cal.id, zone, this.host.uuid(), now));
        const master = series.master ? inputs[0] : null;
        if (inputs.some((i) => !i) || (series.master && !master)) { skipped += parts.length; continue; }
        const overrides = (master ? inputs.slice(1) : inputs) as EventInput[];
        try {
          // a series already here (by UID): its rows are updated in place (the store matches calendar, UID and RECURRENCE-ID)
          const saves = master ? [this.withInstances(master, overrides.map((o, i) => asRecord(o, -1 - i)), now)] : [];
          saves.push(...overrides.map((o) => this.withInstances(o, [], now, true)));
          await this.host.store.calendar.writeEvents(saves);
          added += parts.length;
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

  /** An event (with its series and changed occurrences) as an .ics file. */
  async exportIcs(id: number): Promise<{ filename: string; ics: string }> {
    await this.on();
    const store = this.host.store.calendar;
    const e = await store.event(id);
    if (!e) throw gone();
    const family = await store.eventsByUid(e.calendarId, e.uid);
    const cal = await store.calendar(e.calendarId);
    return { filename: icsFilename(e.title), ics: exportIcs(family.map(engineEvent), cal?.name ?? "", this.host.now()) };
  }

  /** The horizon from now: what's kept written ahead (for tests and the perf gate). */
  static readonly horizonMs = HORIZON_MS;
}
