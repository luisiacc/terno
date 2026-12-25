// Plan 475: the calendar's tables (`cal_calendars`, `cal_events`, `cal_instances`). Both stores keep the same rows
// through these functions over each engine's own primitives (`CalendarRows`); the conformance suite holds them to the
// same answers. Descriptive values (a source, a status, an answer, an access) are checked here, never by the schema
// (plan 267): one this build doesn't know reads as "unknown".

import { calendarProtection, type CalendarProtection } from "@terno/core";
import { L } from "@terno/i18n";
import { RpcError } from "@terno/core/rpc";

export const CALENDAR_SOURCES = ["local", "google", "graph", "feed"] as const;
export type CalendarSource = (typeof CALENDAR_SOURCES)[number] | "unknown";
export const EVENT_STATUSES = ["confirmed", "tentative", "cancelled"] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number] | "unknown";
export const EVENT_ANSWERS = ["accepted", "tentative", "declined", "needsAction"] as const;
export type EventAnswer = (typeof EVENT_ANSWERS)[number] | "unknown";
export const CALENDAR_ACCESS = ["owner", "writer", "reader", "freeBusy"] as const;
export type CalendarAccess = (typeof CALENDAR_ACCESS)[number] | "unknown";

const known = <T extends string>(list: readonly T[], v: unknown): T | "unknown" => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : "unknown");

/** A time as the event's author wrote it: a wall time in a zone, a floating wall time, or a date (all-day). */
export type EventTimeValue = { kind: "zoned"; local: string; zone: string } | { kind: "floating"; local: string } | { kind: "date"; date: string };

const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A stored time read back; anything else is null (the event isn't shown rather than shown wrong). */
export function eventTimeOf(raw: unknown): EventTimeValue | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Record<string, unknown>;
  if (t.kind === "zoned" && typeof t.local === "string" && LOCAL.test(t.local) && typeof t.zone === "string" && t.zone.length > 0 && t.zone.length <= 64) return { kind: "zoned", local: t.local, zone: t.zone };
  if (t.kind === "floating" && typeof t.local === "string" && LOCAL.test(t.local)) return { kind: "floating", local: t.local };
  if (t.kind === "date" && typeof t.date === "string" && DATE.test(t.date)) return { kind: "date", date: t.date };
  return null;
}

/** Span over which an instance is long: found by its end, not its start (plan 475, Codex's review point 10). */
export const LONG_SPAN_MS = 24 * 60 * 60 * 1000;
/** caps a store keeps: a calendar's name, an event's title, location and notes, a rule's text */
export const CALENDAR_LIMITS = { name: 200, title: 1000, location: 1000, uid: 1024, rrule: 2000, detailBytes: 64 * 1024, instancesPerSave: 5000, rangeMs: 400 * 24 * 60 * 60 * 1000 } as const;

export interface CalendarRow {
  id: number;
  sync_id: string;
  account_id: number | null;
  source: string;
  remote_id: string | null;
  name: string;
  color: string | null;
  zone: string | null;
  access: string;
  is_primary: number;
  visible: number;
  position: number;
  sync_json: string;
  created_at: number;
  updated_at: number;
}

export interface EventRow {
  id: number;
  sync_id: string;
  calendar_id: number;
  remote_id: string | null;
  uid: string;
  recurrence_id: string;
  start_json: string;
  end_json: string;
  all_day: number;
  first_ms: number;
  rrule: string | null;
  until_ms: number | null;
  expanded_to: number | null;
  status: string;
  my_answer: string | null;
  busy: number;
  title: string;
  location: string | null;
  organizer: string | null;
  etag: string | null;
  sequence: number;
  source_message_id: number | null;
  detail_json: string;
  created_at: number;
  updated_at: number;
}

export interface InstanceRow {
  event_id: number;
  occurrence_key: string;
  calendar_id: number;
  start_ms: number;
  end_ms: number;
  all_day: number;
  long: number;
}

export interface CalendarRecord {
  id: number;
  syncId: string;
  accountId: number | null;
  source: CalendarSource;
  remoteId: string | null;
  name: string;
  color: string | null;
  zone: string | null;
  access: CalendarAccess;
  primary: boolean;
  visible: boolean;
  position: number;
  sync: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

export interface EventRecord {
  id: number;
  syncId: string;
  calendarId: number;
  remoteId: string | null;
  uid: string;
  /** "" a single event or a series' master; else the override's RECURRENCE-ID */
  recurrenceId: string;
  start: EventTimeValue;
  end: EventTimeValue;
  allDay: boolean;
  /** the instant the event (or its series) starts */
  firstMs: number;
  /** RRULE/RDATE/EXDATE lines, null for a single event */
  rrule: string | null;
  /** the series' last instant, null forever (or a single event) */
  untilMs: number | null;
  /** how far its instances are written (a series'), null not yet */
  expandedTo: number | null;
  status: EventStatus;
  myAnswer: EventAnswer | null;
  busy: boolean;
  title: string;
  location: string | null;
  organizer: string | null;
  etag: string | null;
  sequence: number;
  sourceMessageId: number | null;
  detail: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

export interface InstanceRecord {
  eventId: number;
  occurrenceKey: string;
  calendarId: number;
  startMs: number;
  endMs: number;
  allDay: boolean;
}

/** Valid non-negative integer alert leads in minutes from `detail.alerts` (or `emailAlerts`). */
export function calendarAlerts(value: unknown): number[] {
  return Array.isArray(value) ? value.filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0) : [];
}

/** Optional projections on `CalendarStore.range` / `rangeRows`. */
export interface RangeOptions {
  /** Include normalized `alerts` and `demoSample` from `detail_json` for reminder scheduling (plan 564); declined events skip alert/demoSample projection. */
  alerts?: boolean;
}

/** Projected event columns `rangeRows` reads, fetched once per distinct event id (plan 560, 564). */
export interface RangeEventRow {
  id: number;
  title: string;
  location: string | null;
  status: string;
  my_answer: string | null;
  busy: number;
  rrule: string | null;
  recurrence_id: string;
  /** `detail_json` only when it contains `"protection":` (or `"alerts":` / `"demoSample":` when `options.alerts` is set), else null. */
  protection_json: string | null;
}

/** Filtered instances in a range together with their distinct projected event rows (plan 560). */
export interface RangeBatch {
  instances: Omit<InstanceRow, "long">[];
  events: RangeEventRow[];
}

/** One instance a range read returns, with what painting it needs from its event. */
export interface RangeHit extends InstanceRecord {
  title: string;
  location: string | null;
  status: EventStatus;
  myAnswer: EventAnswer | null;
  busy: boolean;
  protection?: CalendarProtection;
  /** normalized alert leads in minutes; populated only when `range(..., { alerts: true })` (plan 564) */
  alerts?: readonly number[];
  /** true for seeded demo sample events (skipped by reminders); populated only when `range(..., { alerts: true })` (plan 564) */
  demoSample?: boolean;
  /** a series' instance */
  recurring: boolean;
}

export interface CalendarInput {
  syncId: string;
  accountId: number | null;
  source: Exclude<CalendarSource, "unknown">;
  remoteId?: string | null;
  name: string;
  color?: string | null;
  zone?: string | null;
  access?: Exclude<CalendarAccess, "unknown">;
  primary?: boolean;
  visible?: boolean;
  position?: number;
  now: number;
}

/** `accountId`: a Terno calendar bound to an account again, or unbound (plan 475 stage 5: one another device made for it) */
export type CalendarPatch = Partial<Pick<CalendarRecord, "name" | "color" | "zone" | "visible" | "position" | "accountId">> & { sync?: Record<string, unknown>; access?: Exclude<CalendarAccess, "unknown">; now: number };

export interface EventInput {
  /** absent: a new event */
  id?: number;
  syncId: string;
  calendarId: number;
  remoteId?: string | null;
  uid: string;
  recurrenceId?: string;
  start: EventTimeValue;
  end: EventTimeValue;
  allDay: boolean;
  firstMs: number;
  rrule?: string | null;
  untilMs?: number | null;
  status?: Exclude<EventStatus, "unknown">;
  myAnswer?: Exclude<EventAnswer, "unknown"> | null;
  busy?: boolean;
  title: string;
  location?: string | null;
  organizer?: string | null;
  etag?: string | null;
  sequence?: number;
  sourceMessageId?: number | null;
  detail?: Record<string, unknown>;
  now: number;
}

export interface InstanceInput {
  occurrenceKey: string;
  startMs: number;
  endMs: number;
  allDay: boolean;
}

export interface EventSave {
  input: EventInput;
  instances: readonly InstanceInput[] | "keep";
  expandedTo: number | null;
}

/** An event's keys: its row, its series (UID) and occurrence, and its id at its provider. */
export interface EventKey {
  id: number;
  uid: string;
  recurrenceId: string;
  remoteId: string | null;
}

/** What the backend asks of the store (`MailStore.calendar`). */
/** A conversation's own events, at most: more than one is already rare. */
export const EVENTS_OF_MESSAGES_MAX = 20;

export interface CalendarStore {
  calendars(): Promise<CalendarRecord[]>;
  calendar(id: number): Promise<CalendarRecord | null>;
  createCalendar(input: CalendarInput): Promise<CalendarRecord>;
  updateCalendar(id: number, patch: CalendarPatch): Promise<CalendarRecord>;
  removeCalendar(id: number): Promise<void>;
  /** plan 534: every calendar's position in the given order, in one transaction; any left out keep theirs after those */
  reorderCalendars(ids: readonly number[]): Promise<void>;
  event(id: number): Promise<EventRecord | null>;
  /** a series' master and its overrides (or one event), by UID */
  eventsByUid(calendarId: number, uid: string): Promise<EventRecord[]>;
  /** a provider's event by its id there (a deletion a sync reads may name nothing else) */
  eventByRemote(calendarId: number, remoteId: string): Promise<EventRecord | null>;
  /** plan 511: the events made from any of these messages, newest first, at most `EVENTS_OF_MESSAGES_MAX` */
  eventsOfMessages(messageIds: readonly number[]): Promise<EventRecord[]>;
  /** every event of a calendar, by its keys alone (a full sync's sweep of what the provider no longer has) */
  /** A live walk in small pages. Serialize against writes for a consistent export. */
  scanEvents(calendarId: number): AsyncIterable<EventRecord[]>;
  eventKeys(calendarId: number): Promise<EventKey[]>;
  /**
   * Saves an event and, in the same transaction, its instances (`instances`: replaces them all, up to `expandedTo`;
   * "keep": the times didn't change). An override's instances are its own; its master's slot is the expander's to skip.
   */
  saveEvent(input: EventInput, instances: readonly InstanceInput[] | "keep", expandedTo: number | null): Promise<EventRecord>;
  /** Adds instances past a series' horizon (a slice of expansion), moving its `expandedTo` on. */
  extendInstances(eventId: number, instances: readonly InstanceInput[], expandedTo: number): Promise<void>;
  removeEvent(id: number): Promise<void>;
  /**
   * A series' change in one transaction: events removed first (an override dropped), then each saved in order (an
   * override, then its master's instances without its slot), so a crash never leaves an occurrence twice or not at all.
   */
  writeEvents(saves: readonly EventSave[], remove?: readonly number[]): Promise<EventRecord[]>;
  /** the instances overlapping `[fromMs, toMs)` (half-open), in start order, from visible calendars or those given */
  range(fromMs: number, toMs: number, calendarIds?: readonly number[], options?: RangeOptions): Promise<RangeHit[]>;
  /** series whose instances stop before `beforeMs` (a horizon to extend), oldest horizon first */
  seriesToExtend(beforeMs: number, limit: number): Promise<EventRecord[]>;
}

/** How a store reads and writes its rows, inside its own transaction. */
export interface CalendarRows {
  calendars(): CalendarRow[];
  calendar(id: number): CalendarRow | undefined;
  insertCalendar(row: Omit<CalendarRow, "id">): number;
  putCalendar(row: CalendarRow): void;
  deleteCalendar(id: number): void;
  event(id: number): EventRow | undefined;
  eventByKey(calendarId: number, uid: string, recurrenceId: string): EventRow | undefined;
  eventsByUid(calendarId: number, uid: string): EventRow[];
  eventByRemote(calendarId: number, remoteId: string): EventRow | undefined;
  eventsOfMessages(messageIds: readonly number[], limit: number): EventRow[];
  scanEvents(calendarId: number, limit: number): () => EventRow[];
  eventKeys(calendarId: number): Pick<EventRow, "id" | "uid" | "recurrence_id" | "remote_id">[];
  insertEvent(row: Omit<EventRow, "id">): number;
  putEvent(row: EventRow): void;
  deleteEvent(id: number): void;
  seriesBefore(beforeMs: number, limit: number): EventRow[];
  replaceInstances(eventId: number, rows: readonly InstanceRow[]): void;
  addInstances(rows: readonly InstanceRow[]): void;
  /** short instances starting in [fromMs − LONG_SPAN_MS, toMs) and long ones ending after fromMs and starting before toMs */
  instancesIn(fromMs: number, toMs: number): InstanceRow[];
  /** plan 560/564: optional batched read of filtered instances and distinct projected event rows for `calendarIds`. */
  rangeBatch?(fromMs: number, toMs: number, calendarIds: readonly number[], options?: RangeOptions): RangeBatch;
}

const safeJson = (text: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

export function toCalendarRecord(r: CalendarRow): CalendarRecord {
  return {
    id: r.id,
    syncId: r.sync_id,
    accountId: r.account_id,
    source: known(CALENDAR_SOURCES, r.source),
    remoteId: r.remote_id,
    name: r.name,
    color: r.color,
    zone: r.zone,
    access: known(CALENDAR_ACCESS, r.access),
    primary: r.is_primary === 1,
    visible: r.visible === 1,
    position: r.position,
    sync: safeJson(r.sync_json),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** An event read back, or null when its times can't be read (it isn't shown rather than shown wrong). */
export function toEventRecord(r: EventRow): EventRecord | null {
  let start: EventTimeValue | null = null, end: EventTimeValue | null = null;
  try { start = eventTimeOf(JSON.parse(r.start_json)); end = eventTimeOf(JSON.parse(r.end_json)); } catch { /* unreadable: null */ }
  if (!start || !end) return null;
  return {
    id: r.id,
    syncId: r.sync_id,
    calendarId: r.calendar_id,
    remoteId: r.remote_id,
    uid: r.uid,
    recurrenceId: r.recurrence_id,
    start,
    end,
    allDay: r.all_day === 1,
    firstMs: r.first_ms,
    rrule: r.rrule,
    untilMs: r.until_ms,
    expandedTo: r.expanded_to,
    status: known(EVENT_STATUSES, r.status),
    myAnswer: r.my_answer === null ? null : known(EVENT_ANSWERS, r.my_answer),
    busy: r.busy === 1,
    title: r.title,
    location: r.location,
    organizer: r.organizer,
    etag: r.etag,
    sequence: r.sequence,
    sourceMessageId: r.source_message_id,
    detail: safeJson(r.detail_json),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const bad = () => new RpcError("BAD_REQUEST", L("calendar.refused.invalid"));
const cut = (s: string | null | undefined, max: number) => (s == null ? null : s.slice(0, max));
const finite = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n);

function checkInstances(instances: readonly InstanceInput[]): void {
  if (instances.length > CALENDAR_LIMITS.instancesPerSave) throw bad();
  for (const i of instances) if (!finite(i.startMs) || !finite(i.endMs) || i.endMs < i.startMs || !i.occurrenceKey || i.occurrenceKey.length > 64) throw bad();
}

const instanceRow = (eventId: number, calendarId: number, i: InstanceInput): InstanceRow => ({
  event_id: eventId,
  occurrence_key: i.occurrenceKey,
  calendar_id: calendarId,
  start_ms: i.startMs,
  end_ms: i.endMs,
  all_day: i.allDay ? 1 : 0,
  long: i.endMs - i.startMs > LONG_SPAN_MS ? 1 : 0,
});

export function createCalendarRow(rows: CalendarRows, input: CalendarInput): CalendarRecord {
  const name = input.name.trim().slice(0, CALENDAR_LIMITS.name);
  if (!name || !input.syncId) throw bad();
  const row: Omit<CalendarRow, "id"> = {
    sync_id: input.syncId,
    account_id: input.accountId,
    source: input.source,
    remote_id: input.remoteId ?? null,
    name,
    color: input.color ?? null,
    zone: input.zone ?? null,
    access: input.access ?? "owner",
    is_primary: input.primary ? 1 : 0,
    visible: input.visible === false ? 0 : 1,
    position: input.position ?? 0,
    sync_json: "{}",
    created_at: input.now,
    updated_at: input.now,
  };
  return toCalendarRecord({ ...row, id: rows.insertCalendar(row) });
}

export function updateCalendarRow(rows: CalendarRows, id: number, patch: CalendarPatch): CalendarRecord {
  const row = rows.calendar(id);
  if (!row) throw new RpcError("NOT_FOUND", L("calendar.refused.gone"));
  const name = patch.name === undefined ? row.name : patch.name.trim().slice(0, CALENDAR_LIMITS.name);
  if (!name) throw bad();
  const next: CalendarRow = {
    ...row,
    name,
    ...(patch.color !== undefined && { color: patch.color }),
    ...(patch.zone !== undefined && { zone: patch.zone }),
    ...(patch.visible !== undefined && { visible: patch.visible ? 1 : 0 }),
    ...(patch.position !== undefined && { position: patch.position }),
    ...(patch.access !== undefined && { access: patch.access }),
    ...(patch.accountId !== undefined && { account_id: patch.accountId }),
    ...(patch.sync !== undefined && { sync_json: JSON.stringify(patch.sync) }),
    updated_at: patch.now,
  };
  rows.putCalendar(next);
  return toCalendarRecord(next);
}

export function reorderCalendarRows(rows: CalendarRows, ids: readonly number[]): void {
  const all = rows.calendars();
  const byId = new Map(all.map((row) => [row.id, row]));
  const order = new Set([...ids.filter((id) => byId.has(id)), ...byId.keys()]);
  for (const [position, id] of [...order].entries()) {
    const row = byId.get(id)!;
    if (row.position !== position) rows.putCalendar({ ...row, position });
  }
}

/** Saves an event and its instances in the caller's transaction (`CalendarStore.saveEvent`). */
export function saveEventRows(rows: CalendarRows, input: EventInput, instances: readonly InstanceInput[] | "keep", expandedTo: number | null): EventRecord {
  const calendar = rows.calendar(input.calendarId);
  if (!calendar) throw new RpcError("NOT_FOUND", L("calendar.refused.gone"));
  if (!input.uid || input.uid.length > CALENDAR_LIMITS.uid || (input.recurrenceId ?? "").length > CALENDAR_LIMITS.uid) throw bad();
  if (!eventTimeOf(input.start) || !eventTimeOf(input.end) || !finite(input.firstMs)) throw bad();
  if (input.rrule && input.rrule.length > CALENDAR_LIMITS.rrule) throw bad();
  const detail = JSON.stringify(input.detail ?? {});
  if (detail.length > CALENDAR_LIMITS.detailBytes) throw bad();
  if (instances !== "keep") checkInstances(instances);
  const was = input.id !== undefined ? rows.event(input.id) : rows.eventByKey(input.calendarId, input.uid, input.recurrenceId ?? "");
  if (input.id !== undefined && (!was || was.calendar_id !== input.calendarId)) throw new RpcError("NOT_FOUND", L("calendar.refused.gone"));
  const row: Omit<EventRow, "id"> = {
    sync_id: was?.sync_id ?? input.syncId,
    calendar_id: input.calendarId,
    remote_id: input.remoteId === undefined ? (was?.remote_id ?? null) : input.remoteId,
    uid: input.uid,
    recurrence_id: input.recurrenceId ?? "",
    start_json: JSON.stringify(input.start),
    end_json: JSON.stringify(input.end),
    all_day: input.allDay ? 1 : 0,
    first_ms: input.firstMs,
    rrule: input.rrule ?? null,
    until_ms: input.untilMs ?? null,
    expanded_to: instances === "keep" ? (was?.expanded_to ?? null) : expandedTo,
    status: input.status ?? "confirmed",
    my_answer: input.myAnswer ?? null,
    busy: input.busy === false ? 0 : 1,
    title: cut(input.title, CALENDAR_LIMITS.title) ?? "",
    location: cut(input.location, CALENDAR_LIMITS.location),
    organizer: input.organizer ?? null,
    etag: input.etag === undefined ? (was?.etag ?? null) : input.etag,
    sequence: input.sequence ?? was?.sequence ?? 0,
    source_message_id: input.sourceMessageId === undefined ? (was?.source_message_id ?? null) : input.sourceMessageId,
    detail_json: detail,
    created_at: was?.created_at ?? input.now,
    updated_at: input.now,
  };
  let id: number;
  if (was) { id = was.id; rows.putEvent({ ...row, id }); }
  else id = rows.insertEvent(row);
  if (instances !== "keep") rows.replaceInstances(id, instances.map((i) => instanceRow(id, input.calendarId, i)));
  return toEventRecord({ ...row, id })!;
}

export function extendInstanceRows(rows: CalendarRows, eventId: number, instances: readonly InstanceInput[], expandedTo: number): void {
  const row = rows.event(eventId);
  if (!row) return;
  checkInstances(instances);
  rows.addInstances(instances.map((i) => instanceRow(eventId, row.calendar_id, i)));
  if (row.expanded_to === null || expandedTo > row.expanded_to) rows.putEvent({ ...row, expanded_to: expandedTo });
}

/** The instances overlapping [fromMs, toMs), in start order, each with what painting it needs. */
export function rangeRows(rows: CalendarRows, fromMs: number, toMs: number, calendarIds?: readonly number[], options?: RangeOptions): RangeHit[] {
  if (!finite(fromMs) || !finite(toMs) || toMs <= fromMs || toMs - fromMs > CALENDAR_LIMITS.rangeMs) throw bad();
  const shown = new Set(calendarIds ?? rows.calendars().filter((c) => c.visible === 1).map((c) => c.id));
  if (shown.size === 0) return [];
  const withAlerts = options?.alerts === true;
  type EventView = Pick<RangeHit, "title" | "location" | "status" | "myAnswer" | "busy" | "protection" | "alerts" | "demoSample" | "recurring">;
  const decode = (
    e: Pick<EventRow, "title" | "location" | "status" | "my_answer" | "busy" | "rrule" | "recurrence_id">,
    detailJson: string | null,
  ): EventView | null => {
    const status = known(EVENT_STATUSES, e.status);
    if (status === "cancelled") return null;
    const myAnswer = e.my_answer === null ? null : known(EVENT_ANSWERS, e.my_answer);
    const includeAlerts = withAlerts && myAnswer !== "declined";
    // Parse detail_json at most once per distinct event_id.
    const raw = detailJson !== null ? safeJson(detailJson) : null;
    const protection = raw ? calendarProtection(raw.protection) : undefined;
    const alerts = withAlerts ? (includeAlerts && raw ? calendarAlerts(raw.alerts) : []) : undefined;
    const demoSample = includeAlerts && Boolean(raw?.demoSample);
    return {
      title: e.title,
      location: e.location,
      status,
      myAnswer,
      busy: e.busy === 1,
      ...(protection && { protection }),
      ...(withAlerts && { alerts }),
      ...(demoSample && { demoSample: true }),
      recurring: e.rrule !== null || e.recurrence_id !== "",
    };
  };
  const out: RangeHit[] = [];
  const push = (i: Omit<InstanceRow, "long">, e: EventView) => {
    out.push({
      eventId: i.event_id,
      occurrenceKey: i.occurrence_key,
      calendarId: i.calendar_id,
      startMs: i.start_ms,
      endMs: i.end_ms,
      allDay: i.all_day === 1,
      title: e.title,
      location: e.location,
      status: e.status,
      myAnswer: e.myAnswer,
      busy: e.busy,
      ...(e.protection && { protection: e.protection }),
      ...(e.alerts !== undefined && { alerts: e.alerts }),
      ...(e.demoSample && { demoSample: true }),
      recurring: e.recurring,
    });
  };
  if (rows.rangeBatch) {
    const { instances, events } = rows.rangeBatch(fromMs, toMs, [...shown], options);
    const byId = new Map<number, EventView | null>();
    for (const e of events) byId.set(e.id, decode(e, typeof e.protection_json === "string" ? e.protection_json : null));
    for (const i of instances) {
      if (!shown.has(i.calendar_id) || i.start_ms >= toMs || (i.end_ms <= fromMs && !(i.end_ms === i.start_ms && i.start_ms >= fromMs))) continue;
      const e = byId.get(i.event_id);
      if (e) push(i, e);
    }
  } else {
    const needsDetail = (row: EventRow) =>
      row.detail_json.includes('"protection":') ||
      (withAlerts && row.my_answer !== "declined" && (row.detail_json.includes('"alerts":') || row.detail_json.includes('"demoSample":')));
    const events = new Map<number, EventView | null>();
    for (const i of rows.instancesIn(fromMs, toMs)) {
      // exact half-open overlap after the index's bound; a zero-length instance at fromMs counts (it's in the range)
      if (!shown.has(i.calendar_id) || i.start_ms >= toMs || (i.end_ms <= fromMs && !(i.end_ms === i.start_ms && i.start_ms >= fromMs))) continue;
      if (!events.has(i.event_id)) {
        const row = rows.event(i.event_id);
        events.set(i.event_id, row ? decode(row, needsDetail(row) ? row.detail_json : null) : null);
      }
      const e = events.get(i.event_id);
      if (e) push(i, e);
    }
  }
  return out.sort((a, b) => a.startMs - b.startMs || b.endMs - a.endMs || a.eventId - b.eventId || (a.occurrenceKey < b.occurrenceKey ? -1 : 1));
}

/**
 * The store's calendar over an engine's rows: `read` and `write` run a function in one of the engine's transactions
 * (a write's, for anything that changes rows). Both engines build theirs here, so the rules can't drift.
 */
export function calendarStore(read: <V>(fn: (rows: CalendarRows) => V) => Promise<V>, write: <V>(fn: (rows: CalendarRows) => V) => Promise<V>): CalendarStore {
  return {
    calendars: () => read((r) => r.calendars().map(toCalendarRecord)),
    calendar: (id) => read((r) => { const row = r.calendar(id); return row ? toCalendarRecord(row) : null; }),
    createCalendar: (input) => write((r) => createCalendarRow(r, input)),
    updateCalendar: (id, patch) => write((r) => updateCalendarRow(r, id, patch)),
    removeCalendar: (id) => write((r) => { r.deleteCalendar(id); }),
    reorderCalendars: (ids) => write((r) => reorderCalendarRows(r, ids)),
    event: (id) => read((r) => { const row = r.event(id); return row ? toEventRecord(row) : null; }),
    eventsByUid: (calendarId, uid) => read((r) => r.eventsByUid(calendarId, uid).flatMap((row) => toEventRecord(row) ?? [])),
    eventByRemote: (calendarId, remoteId) => read((r) => { const row = r.eventByRemote(calendarId, remoteId); return row ? toEventRecord(row) : null; }),
    eventsOfMessages: (messageIds) => (messageIds.length ? read((r) => r.eventsOfMessages(messageIds, EVENTS_OF_MESSAGES_MAX).flatMap((row) => toEventRecord(row) ?? [])) : Promise.resolve([])),
    async *scanEvents(calendarId) {
      const next = await read((r) => r.scanEvents(calendarId, 64));
      for (;;) {
        const rows = await read(next);
        if (!rows.length) break;
        yield rows.flatMap((row) => toEventRecord(row) ?? []);
      }
    },
    eventKeys: (calendarId) => read((r) => r.eventKeys(calendarId).map((k) => ({ id: k.id, uid: k.uid, recurrenceId: k.recurrence_id, remoteId: k.remote_id }))),
    saveEvent: (input, instances, expandedTo) => write((r) => saveEventRows(r, input, instances, expandedTo)),
    extendInstances: (eventId, instances, expandedTo) => write((r) => extendInstanceRows(r, eventId, instances, expandedTo)),
    removeEvent: (id) => write((r) => { r.deleteEvent(id); }),
    writeEvents: (saves, remove = []) => write((r) => {
      for (const id of remove) r.deleteEvent(id);
      return saves.map((s) => saveEventRows(r, s.input, s.instances, s.expandedTo));
    }),
    range: (fromMs, toMs, calendarIds, options) => read((r) => rangeRows(r, fromMs, toMs, calendarIds, options)),
    seriesToExtend: (beforeMs, limit) => read((r) => r.seriesBefore(beforeMs, limit).flatMap((row) => toEventRecord(row) ?? [])),
  };
}
