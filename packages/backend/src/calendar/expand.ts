// Plan 475: a series' instances, from the store's events through the engine's expander. A series writes its instances
// from its start up to a horizon (two years ahead, or its end when it has one), at most the store's cap at a time; a view
// that reads past the horizon extends it (`CalendarService.range`). An override's instances are its own rows.

import { calendarDescription } from "@terno/core";
import type { CalendarEvent, EventTime } from "@terno/calendar/model";
import { expandSeries, prepareSeries, type ExpandCursor } from "@terno/calendar/recurrence";
import { CALENDAR_LIMITS, type EventRecord, type InstanceInput } from "@terno/store";
import { timeOfKey } from "./times";

/** How far ahead a running series is written when saved (a view further out extends it). */
export const HORIZON_MS = 2 * 365 * 86_400_000;
/** `expandedTo` of a series whose every instance is written */
export const EXPANDED_ALL = Number.MAX_SAFE_INTEGER;
/**
 * The engine's units of work one expansion may spend (a period walked, an occurrence tried): the instance cap alone
 * doesn't bound a sparse rule (MINUTELY filtered to one day a year walks millions of periods per instance), and an
 * expansion runs on the backend's loop (Astra review #3). Spent, the series is written to its last instance and a later
 * read goes on from there; spent without finding one, the rule is too costly to follow and stops being extended.
 */
export const EXPAND_STEPS = 40_000;

const times = (v: unknown): EventTime[] => (Array.isArray(v) ? (v as EventTime[]) : []);

/** The engine's event for a stored one (what the expander reads, and what an export writes). */
export function engineEvent(e: EventRecord): CalendarEvent {
  return {
    id: String(e.id),
    calendarId: String(e.calendarId),
    uid: e.uid,
    recurrenceId: e.recurrenceId ? ((e.detail.recurrenceTime as EventTime | undefined) ?? timeOfKey(e.recurrenceId)) : null,
    start: e.start,
    end: e.end,
    recurrence: e.rrule ? { rrule: e.rrule, rdates: times(e.detail.rdates), exdates: times(e.detail.exdates) } : null,
    status: e.status,
    busy: e.busy,
    title: e.title,
    location: e.location,
    description: calendarDescription(e.detail),
    organizer: e.organizer ? { email: e.organizer, name: null } : null,
    attendees: [],
    alerts: (Array.isArray(e.detail.alerts) ? e.detail.alerts : []).filter((n): n is number => typeof n === "number").map((minutesBefore) => ({ action: "display" as const, minutesBefore })),
    sequence: e.sequence,
    stampMs: null,
    remoteId: e.remoteId,
    etag: e.etag,
    extra: e.detail.visibility ? { visibility: e.detail.visibility } : {},
  };
}

export interface Expanded {
  /** each event's instances (the master's and each override's), by event id */
  byEvent: Map<number, InstanceInput[]>;
  /** how far the master's instances are written */
  expandedTo: number;
}

/**
 * The instances of a series (or a single event, or a lone override) starting in `[fromMs, toMs)`, at most the store's
 * cap; `expandedTo` is where they stop (`EXPANDED_ALL` when the rule ended first). Null: a rule this build can't expand,
 * which shows its first occurrence alone rather than nothing.
 */
export function expand(master: EventRecord | null, overrides: readonly EventRecord[], fromMs: number, toMs: number, budget = EXPAND_STEPS): Expanded | null {
  const ready = prepareSeries({ master: master && engineEvent(master), overrides: overrides.map(engineEvent) });
  if (ready.kind === "unsupported") return null;
  const byEvent = new Map<number, InstanceInput[]>();
  let count = 0;
  let cursor: ExpandCursor | null = null;
  let last = -Infinity;
  let full = false;
  let steps = 0;
  do {
    const batch = expandSeries(ready, fromMs, toMs, { cursor, maxSteps: Math.min(4096, Math.max(1, budget - steps)) });
    if (batch.kind === "unsupported") return null;
    steps += batch.steps;
    // the batch's own last (its instances are in start order; a first batch's RDATE far ahead mustn't carry `last` past
    // rule occurrences not walked yet: a later batch's last is never past them)
    let batchLast = -Infinity;
    for (const i of batch.instances) {
      // overlapping the range is the expander's test; written is by start, so an instance is never written twice
      if (i.startMs < fromMs || i.startMs >= toMs) continue;
      if (count >= CALENDAR_LIMITS.instancesPerSave) { full = true; break; }
      const id = Number(i.eventId);
      let list = byEvent.get(id);
      if (!list) byEvent.set(id, (list = []));
      list.push({ occurrenceKey: i.occurrenceKey, startMs: i.startMs, endMs: i.endMs, allDay: i.allDay });
      count++;
      if (master && id === master.id) batchLast = i.startMs;
    }
    if (batchLast > -Infinity) last = batchLast;
    cursor = batch.cursor;
    if (cursor && steps >= budget) full = true;
  } while (cursor && !full);
  // full (the cap or the budget): the master's written up to its last instance (the next slice starts after it), or, with
  // none found, as far as it will go; else up to the range's end
  const expandedTo = full ? (last > -Infinity ? last + 1 : EXPANDED_ALL) : toMs >= EXPANDED_ALL ? EXPANDED_ALL : toMs;
  return { byEvent, expandedTo };
}

/** Where a series' first write stops: its end when its rule has one, else the horizon from now. */
export function firstHorizon(master: EventRecord, now: number): number {
  if (!master.rrule) return EXPANDED_ALL;
  if (master.untilMs !== null || /(^|;)COUNT=/i.test(master.rrule)) return EXPANDED_ALL;
  return Math.max(now, master.firstMs) + HORIZON_MS;
}
