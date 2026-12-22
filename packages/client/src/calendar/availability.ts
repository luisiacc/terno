// Plan 475 §6.3: availability while replying. The user's free stretches over the coming days, computed here from the
// calendars in their Space (never another person's), for the composer to insert as text. Nothing is read until it's asked
// for, and nothing is sent by itself: what's inserted is the user's to edit or delete.

import { CALENDAR_RANGE_MAX_MS, type CalendarState, type WorkDay, type CalendarInfo, type CalendarInstance, type CalendarEventDraft } from "@terno/core";
import { instantOfTime } from "@terno/calendar/zoned";
import { hasCoverage, busyStretches, localDays, freeSlots, paddedRange, type Stretch } from "@terno/calendar/free";

import { DAY_MS, HOUR_MS, MINUTE_MS, splitWall } from "@terno/calendar/wall";
import { zoneTimeline } from "@terno/calendar/zone-time";
import type { RpcLike } from "../rpc";
import { inScope } from "./engine";
import { addDays } from "./view";

export type { Stretch };

export interface AvailabilityDay extends Stretch {
  dayMs: number;
  off: boolean;
  blocks: (Stretch & { event: CalendarInstance })[];
}

/** What the composer offers: weekdays 09:00–18:00 over seven days from today, stretches of half an hour or more, the first dozen. */
export const AVAILABILITY = { days: 7, minutes: 30, dayStart: 9 * HOUR_MS, dayEnd: 18 * HOUR_MS, max: 12 } as const;

/** Why nothing is offered: Calendar is off, or no calendar is available (so nothing says when the user is busy). */
export type FreeTimes = { kind: "free"; slots: Stretch[]; days?: AvailabilityDay[] } | { kind: "off" } | { kind: "noCalendars" } | { kind: "incomplete"; outsideWindow?: boolean };

export interface SlotRequest {
  startHour: number;
  endHour: number;
  /** Calendar offsets start at the first displayed date. Mail offsets start today. */
  baseMs?: number;
  offset: number;
  days: number;
  minutes: number;
  buffer: number;
  weekends: boolean;
  exclude: readonly number[];
  /** plan 514: an all-day event doesn't take its days (the user said so, when it left nothing) */
  allDayFree?: boolean;
}

export const DEFAULT_SLOTS: SlotRequest = { startHour: 9, endHour: 18, offset: 0, days: 7, minutes: 30, buffer: 0, weekends: false, exclude: [] };

/**
 * What a search leaves for the next one in its window and Space: its filters, the hours where they're the user's own
 * (`hours`: the mail's), never the Calendar view's dates (`dates`), and never all-day events as free: that was said of
 * the dates in front of the user, and a later search ignoring a day away would say it's free (plan 514, Astra's review).
 */
export function rememberedSearch(next: SlotRequest, mail: SlotRequest, o: { hours: boolean; dates: boolean }): SlotRequest {
  const keep: SlotRequest = { ...next, allDayFree: undefined, ...(o.hours && { startHour: mail.startHour, endHour: mail.endHour, weekends: mail.weekends }) };
  return o.dates ? { ...keep, baseMs: undefined, offset: mail.offset, days: mail.days } : keep;
}

/**
 * The user's free stretches from `now` to the end of the seventh day (today the first), in their zone, between the events of
 * the calendars in `scope` (a space's accounts; undefined: every one).
 */
export function freeTimes(rpc: RpcLike, o: { now: number; zone: string; scope?: readonly number[]; request?: SlotRequest; workDays?: readonly WorkDay[]; explain?: boolean }): Promise<FreeTimes> {
  return readTimes(rpc, o);
}

async function readTimes(rpc: RpcLike, o: Parameters<typeof freeTimes>[1], later?: number): Promise<FreeTimes> {
  const state = await rpc.call("calendar.state", {});
  if (!state.enabled) return { kind: "off" };
  const r = o.request ?? DEFAULT_SLOTS;
  const calendars = state.calendars.filter((c) => inScope(c, o.scope) && !r.exclude.includes(c.id));
  // The provider adapters skip hidden calendars. A stale mirror cannot establish availability.
  if (calendars.some((c) => !hasCoverage(state, c, o.now))) return { kind: "incomplete" };
  const calendarIds = calendars.map((c) => c.id);
  if (!calendarIds.length) return { kind: "noCalendars" };
  const tl = zoneTimeline(o.zone) ?? zoneTimeline("UTC")!;
  // the first stretch starts on the next half hour of the user's clock: "free from 10:07" reads as a mistake
  const step = (o.request ? 15 : 30) * MINUTE_MS;
  const today = splitWall(tl.wallAt(later ?? r.baseMs ?? o.now)).days;
  const first = today + r.offset;
  const fromMs = later ?? Math.max(o.now, tl.instantOf(Math.max(first * DAY_MS, Math.ceil(tl.wallAt(o.now) / step) * step)));
  const toMs = tl.instantOf((first + r.days) * DAY_MS);
  if (fromMs >= toMs) return { kind: "free", slots: [] };
  if (calendars.some((c) => !reaches(c, toMs)))
    return { kind: "incomplete", outsideWindow: true };
  const read = paddedRange(fromMs, toMs);
  const hits = await rpc.call("calendar.range", { fromMs: read.startMs, toMs: read.endMs, calendarIds });
  const pad = r.buffer * MINUTE_MS;
  // Previous feedback time counts toward spacing. New feedback must finish before the next trip starts.
  const busy = hits.filter((hit) => !(r.allDayFree && hit.allDay)).flatMap((hit) => busyStretches([hit], o.zone).map((b) => ({
    event: hit,
    startMs: b.startMs - pad,
    endMs: Math.max(b.endMs, (hit.allDay ? b : hit).endMs + pad),
  })));
  // A six-week grid can have many short gaps. Bound by the number of meetings that can fit.
  const duration = r.minutes * MINUTE_MS;
  const days: AvailabilityDay[] = [];
  const describeDays = o.request && later === undefined;
  const stretches = freeSlots({
    fromMs, toMs, busy, minutes: r.minutes, dayStart: r.startHour * HOUR_MS, dayEnd: r.endHour * HOUR_MS, weekends: r.weekends,
    zone: o.zone, workDays: o.workDays, max: o.request ? Math.ceil((toMs - fromMs) / duration) : AVAILABILITY.max,
    onDay: describeDays ? (day) => days.push(day) : undefined,
  });
  if (!o.request || later !== undefined) return { kind: "free", slots: stretches };
  const slots: Stretch[] = [];
  for (const stretch of stretches) {
    for (let startMs = stretch.startMs; startMs + duration <= stretch.endMs; startMs += duration + pad) {
      slots.push({ startMs, endMs: startMs + duration });
    }
  }
  const result: FreeTimes = { kind: "free", slots };
  if (o.explain) result.days = days;
  return result;
}

/** Outlook's copy is kept up to a day. Past it, an empty stretch says nothing. */
const reaches = (c: CalendarInfo, toMs: number) => c.source !== "graph" || !!c.simulated || (!!c.mirrorEndMs && toMs <= c.mirrorEndMs);

export interface Conflict {
  first: CalendarInstance;
  count: number;
  protectedOnly: boolean;
  /** every event in the way, `first` among them (plan 516: one of them may be this very meeting, put in another way) */
  hits: readonly CalendarInstance[];
}

/**
 * Whether something that lasts the day keeps the user from meeting. A birthday, a deadline or a trip says what day it is,
 * so it clashes with nothing by itself: only Out of office does (plan 529).
 */
const daysAway = (i: { allDay: boolean; protection?: { kind: string } | null }) => !i.allDay || i.protection?.kind === "away";

/** The working days of a search that offer no opening, each with what fills it: nothing, when too little of it is left. */
export function closedDays(days: readonly AvailabilityDay[], slots: readonly Stretch[]): AvailabilityDay[] {
  return days.filter((d) => !d.off && !slots.some((s) => s.startMs >= d.startMs && s.startMs < d.endMs));
}

type Timed = Pick<CalendarEventDraft, "start" | "end" | "allDay" | "busy" | "protection">;

/** The stretch a draft takes, with the time kept around it, and the meeting alone; undefined when it can't clash. */
function stretchOf(draft: Timed, zone: string): { at: Stretch; actual: Stretch } | undefined {
  if (draft.busy === false || !daysAway({ allDay: !!draft.allDay, protection: draft.protection })) return undefined;
  const actualStart = instantOfTime(draft.start, zone);
  const actualEnd = instantOfTime(draft.end, zone);
  const start = actualStart - (draft.allDay ? 0 : draft.protection?.before ?? 0) * MINUTE_MS;
  const end = actualEnd + (draft.allDay ? 0 : draft.protection?.after ?? 0) * MINUTE_MS;
  return start < end ? { at: { startMs: start, endMs: end }, actual: { startMs: actualStart, endMs: actualEnd } } : undefined;
}

/** What's in a draft's way among events already read. Only the saved occurrence is exempt: a sibling in the same series
 * can be a real conflict. */
export function conflictAmong(hits: readonly CalendarInstance[], calendars: readonly CalendarInfo[], zone: string, draft: Timed, eventId?: number, key?: string | null): Conflict | undefined {
  const span = stretchOf(draft, zone);
  if (!span) return undefined;
  const ids = new Set(calendars.map((c) => c.id));
  return conflictIn(hits.filter((hit) => ids.has(hit.calendarId) && daysAway(hit) && !(hit.eventId === eventId && (key == null || hit.occurrenceKey === key))), zone, span.at, span.actual);
}

export async function conflictingEvent(rpc: RpcLike, calendars: readonly CalendarInfo[], zone: string,
  draft: Timed | CalendarEventDraft, eventId?: number, key?: string | null): Promise<Conflict | undefined> {
  const span = calendars.length ? stretchOf(draft, zone) : undefined;
  if (!span) return undefined;
  const { startMs: fromMs, endMs: toMs } = paddedRange(span.at.startMs, span.at.endMs);
  if (toMs - fromMs > CALENDAR_RANGE_MAX_MS) return undefined;
  return conflictAmong(await rpc.call("calendar.range", { fromMs, toMs, calendarIds: calendars.map((c) => c.id) }), calendars, zone, draft, eventId, key);
}

/** The event most in the way of a stretch, and how many are. `actual`: the meeting alone, without the time kept around it. */
function conflictIn(hits: readonly CalendarInstance[], zone: string, at: Stretch, actual: Stretch = at): Conflict | undefined {
  let result: Conflict | undefined;
  for (const hit of hits) {
    const [busy] = busyStretches([hit], zone);
    if (!busy || busy.startMs >= at.endMs || busy.endMs <= at.startMs) continue;
    const own = hit.allDay ? localDays(hit, zone) : hit;
    const protectedOnly = own.startMs >= actual.endMs || own.endMs <= actual.startMs;
    if (!result || (result.first.allDay && !hit.allDay) ||
      (result.first.allDay === hit.allDay && result.protectedOnly && !protectedOnly)) {
      result = { first: hit, count: result?.count ?? 0, protectedOnly, hits: result?.hits ?? [] };
    }
    result.count++;
    (result.hits as CalendarInstance[]).push(hit);
  }
  return result;
}

/**
 * How a time sits among the user's events. `allDay`: only something that lasts the day, which says where they are or what
 * day it is more often than that they can't. `unknown`: a calendar there can't be read now, so nothing says it's free.
 */
export type Fit = { kind: "free" } | { kind: "busy"; conflict: Conflict } | { kind: "allDay"; event: CalendarInstance } | { kind: "unknown" };

/**
 * Plan 511: how each of a few times fits, from one read of the calendars in `scope` and one of the stretch they span (times
 * months apart: one a month). An event already there is busy even when some calendar can't be read. Null: Calendar is off.
 */
export async function fitsOf(rpc: RpcLike, o: { now: number; zone: string; scope?: readonly number[]; spans: readonly Stretch[]; without?: (hit: CalendarInstance) => boolean }): Promise<Fit[] | null> {
  const state = await rpc.call("calendar.state", {});
  if (!state.enabled) return null;
  const calendars = state.calendars.filter((c) => inScope(c, o.scope));
  if (!calendars.length) return o.spans.map(() => ({ kind: "unknown" }));
  const covered = calendars.every((c) => hasCoverage(state, c, o.now));
  const groups: (Stretch & { hits?: CalendarInstance[] })[] = [];
  for (const s of [...o.spans].sort((a, b) => a.startMs - b.startMs)) {
    const last = groups.at(-1);
    if (last && s.endMs - last.startMs <= 31 * DAY_MS) last.endMs = Math.max(last.endMs, s.endMs);
    else groups.push({ ...s });
  }
  for (const g of groups) {
    const read = paddedRange(g.startMs, g.endMs);
    g.hits = (await rpc.call("calendar.range", { fromMs: read.startMs, toMs: read.endMs, calendarIds: calendars.map((c) => c.id) })).filter((hit) => !o.without?.(hit));
  }
  return o.spans.map((s): Fit => {
    const hits = groups.find((g) => s.startMs >= g.startMs && s.endMs <= g.endMs)!.hits!;
    const conflict = conflictIn(hits.filter((hit) => !hit.allDay), o.zone, s);
    if (conflict) return { kind: "busy", conflict };
    const allDay = conflictIn(hits.filter((hit) => hit.allDay), o.zone, s);
    return allDay ? { kind: "allDay", event: allDay.first } : covered && calendars.every((c) => reaches(c, s.endMs)) ? { kind: "free" } : { kind: "unknown" };
  });
}

/** Intersect the offered times with explicit address lookups. No provider contact on opening a picker. */
export async function commonTimes(rpc: RpcLike, calendarId: number, addresses: string[], slots: Stretch[]) {
  if (!slots.length || !addresses.length) return { slots, unknown: [] };
  const end = slots[slots.length - 1]!.endMs;
  const busy: Stretch[] = [];
  for (let startMs = slots[0]!.startMs; startMs < end;) {
    const endMs = Math.min(startMs + 7 * DAY_MS, end);
    const rows = await rpc.call("calendar.schedules", { calendarId, addresses, startMs, endMs });
    const known = new Set<string>();
    for (const row of rows) {
      if (!row.busy) continue;
      known.add(row.email.toLowerCase());
      busy.push(...row.busy);
    }
    const unknown = addresses.filter((email) => !known.has(email.toLowerCase()));
    if (unknown.length) return { slots: [], unknown };
    startMs = endMs;
  }
  return { slots: slots.filter((s) => !busy.some((b) => s.startMs < b.endMs && b.startMs < s.endMs)), unknown: [] };
}

// Keep whole openings until the other calendars have been subtracted. A meeting can fit
// between two busy blocks even if neither endpoint falls on a half hour.
export async function laterOpening(rpc: RpcLike, o: {
  now: number; zone: string; scope?: readonly number[]; workDays?: readonly WorkDay[]; calendarId: number; addresses: string[]; startMs: number; endMs: number;
}) {
  const duration = o.endMs - o.startMs;
  const from = Math.max(o.now, o.endMs);
  const request = { ...DEFAULT_SLOTS, weekends: true, days: 1, minutes: duration / MINUTE_MS };
  const free = await readTimes(rpc, { now: o.now, zone: o.zone, scope: o.scope, workDays: o.workDays, request }, from);
  if (free.kind !== "free") return undefined;
  if (!free.slots.length) return null;
  const rows = await rpc.call("calendar.schedules", {
    calendarId: o.calendarId, addresses: o.addresses, startMs: free.slots[0]!.startMs, endMs: free.slots.at(-1)!.endMs,
  });
  const known = new Set(rows.filter((row) => row.busy).map((row) => row.email.toLowerCase()));
  if (o.addresses.some((email) => !known.has(email))) return undefined;
  const busy = rows.flatMap((row) => row.busy ?? []).sort((a, b) => a.startMs - b.startMs);
  const minute = (at: number) => Math.ceil(at / MINUTE_MS) * MINUTE_MS;
  for (const slot of free.slots) {
    let start = minute(slot.startMs);
    for (const block of busy) {
      if (start + duration <= block.startMs) break;
      if (block.endMs > start) start = minute(block.endMs);
    }
    if (start + duration <= slot.endMs) return start;
  }
  return null;
}

/**
 * Everything on a stretch, in the calendars not shown as well: an hour they fill isn't free. Null when some calendar can't
 * be read that far, so nothing says what's free.
 */
export async function wholeStretch(rpc: RpcLike, state: CalendarState, calendars: readonly CalendarInfo[], span: Stretch, now: number): Promise<readonly CalendarInstance[] | null> {
  if (!calendars.every((c) => hasCoverage(state, c, now) && reaches(c, span.endMs))) return null;
  if (!calendars.length) return null;
  return rpc.call("calendar.range", { fromMs: span.startMs, toMs: span.endMs, includeProtection: true, calendarIds: calendars.map((c) => c.id) });
}

/** What's left free of a day from `now`, half an hour or more, in its working hours (nine to six until they're set). An
 * all-day event marks the day, it doesn't fill its hours, unless it's away. */
export function dayOpenings(instances: readonly CalendarInstance[], day: number, now: number, zone: string, workDays?: readonly WorkDay[]): Stretch[] {
  const quarter = 15 * 60_000, toMs = addDays(day, 1);
  const fromMs = Math.max(day, Math.ceil(now / quarter) * quarter);
  if (fromMs >= toMs) return [];
  const busy = busyStretches(instances.filter((i) => !i.allDay || i.protection?.kind === "away"), zone);
  return freeSlots({ fromMs, toMs, busy, minutes: 30, zone, max: 6, weekends: true, workDays, dayStart: DEFAULT_SLOTS.startHour * 3_600_000, dayEnd: DEFAULT_SLOTS.endHour * 3_600_000 });
}
