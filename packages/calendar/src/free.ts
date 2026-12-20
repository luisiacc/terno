// Plan 475 §6.3 and §6.7: free time between the user's events, in their own zone. One rule for the composer's "Insert
// free times" and the agents' find_free_time, so the two never disagree about when the user is free.

import type { CalendarInstance, CalendarState, CalendarInfo, WorkDay } from "@terno/core";
import { DAY_MS, MINUTE_MS, splitWall, weekdayOf } from "./wall";
import { zoneTimeline } from "./zone-time";

/** A connection can be current before a newly shown calendar has completed its own read. */
export function hasCoverage(state: CalendarState, c: CalendarInfo, now: number) {
  if (c.source === "local" || c.simulated) return true;
  if (c.source === "feed") return c.feedCheckedAt !== undefined && now - c.feedCheckedAt <= 3600000;
  const connection = state.connections.find((x) => x.accountId === c.accountId);
  return c.visible && c.mirrorReady && connection?.grant === "granted" && !connection.trouble && connection.checkedAt !== null;
}

export interface Stretch {
  startMs: number;
  endMs: number;
}

const timeline = (zone: string) => zoneTimeline(zone) ?? zoneTimeline("UTC")!;

/** An all-day instance's stretch in the user's zone: from its first day's midnight there to the midnight after its last. */
export const localDays = (i: Pick<CalendarInstance, "startMs" | "endMs">, zone: string): Stretch => ({
  startMs: timeline(zone).instantOf(Math.floor(i.startMs / DAY_MS) * DAY_MS),
  endMs: timeline(zone).instantOf(Math.ceil(i.endMs / DAY_MS) * DAY_MS),
});

/**
 * What keeps the user busy: events not marked free, not declined, not cancelled. An all-day one blocks its whole days in
 * the user's zone (its dates are dates, not instants).
 */
export function busyStretches(instances: readonly Pick<CalendarInstance, "startMs" | "endMs" | "allDay" | "busy" | "status" | "myAnswer" | "protection">[], zone: string): Stretch[] {
  return instances.filter((h) => h.busy && h.status !== "cancelled" && h.myAnswer !== "declined").map((h) => (h.allDay ? localDays(h, zone) : { startMs: h.startMs - (h.protection?.before ?? 0) * MINUTE_MS, endMs: h.endMs + (h.protection?.after ?? 0) * MINUTE_MS }));
}

/**
 * The range to read for [fromMs, toMs): a day each side, since an all-day instance is stored by its date and belongs to
 * the user's own days, whichever zone they're in.
 */
export const paddedRange = (fromMs: number, toMs: number): Stretch => ({ startMs: fromMs - DAY_MS, endMs: toMs + DAY_MS });

/** The instances of a padded read that fall in [fromMs, toMs), an all-day one by the user's own days. */
export function within<T extends Pick<CalendarInstance, "startMs" | "endMs" | "allDay">>(hits: readonly T[], fromMs: number, toMs: number, zone: string): T[] {
  return hits.filter((h) => {
    const at = h.allDay ? localDays(h, zone) : h;
    return at.startMs < toMs && (at.endMs > fromMs || at.startMs >= fromMs);
  });
}

// A shift ending in a missing hour stops at the jump. Event timestamps use RFC 5545's different gap rule.
function boundary(tl: ReturnType<typeof timeline>, wall: number) {
  const instant = tl.instantOf(wall);
  if (tl.wallAt(instant) === wall) return instant;
  return tl.transitions(instant - DAY_MS, instant + 1)
    .find((t) => t.atMs + t.from <= wall && wall < t.atMs + t.to)?.atMs ?? instant;
}

/** Free stretches of at least `minutes` within each day's hours, in the user's zone, between busy ones. */
export function freeSlots<T extends Stretch>(o: {
  fromMs: number; toMs: number; busy: readonly T[]; minutes: number; dayStart: number; dayEnd: number; weekends: boolean; zone: string; max: number;
  workDays?: readonly WorkDay[];
  onDay?: (day: Stretch & { dayMs: number; off: boolean; blocks: T[] }) => void;
}): Stretch[] {
  const tl = zoneTimeline(o.zone);
  if (!tl) return [];
  const busy = [...o.busy].sort((a, b) => a.startMs - b.startMs);
  const out: Stretch[] = [];
  const firstDay = splitWall(tl.wallAt(o.fromMs)).days;
  const lastDay = splitWall(tl.wallAt(o.toMs - 1)).days;
  for (let d = firstDay; d <= lastDay && out.length < o.max; d++) {
    const wd = weekdayOf(d);
    const hours = o.workDays?.[wd];
    const off = hours ? !hours.enabled : !o.weekends && (wd === 0 || wd === 6);
    const startMs = Math.max(o.fromMs, hours ? boundary(tl, d * DAY_MS + hours.start * MINUTE_MS) : tl.instantOf(d * DAY_MS + o.dayStart));
    const to = Math.min(o.toMs, hours ? boundary(tl, d * DAY_MS + hours.end * MINUTE_MS) : tl.instantOf(d * DAY_MS + o.dayEnd));
    const closed = off || startMs >= to;
    const blocks = o.onDay ? (closed ? [] : busy.filter((b) => b.endMs > startMs && b.startMs < to)) : busy;
    o.onDay?.({ dayMs: tl.instantOf(d * DAY_MS), startMs, endMs: to, off, blocks });
    if (closed) continue;
    let from = startMs;
    for (const b of blocks) {
      if (b.startMs >= to) break;
      if (b.endMs <= from) continue;
      if (b.startMs - from >= o.minutes * MINUTE_MS) out.push({ startMs: from, endMs: b.startMs });
      from = Math.max(from, b.endMs);
      if (out.length >= o.max) break;
    }
    if (out.length < o.max && to - from >= o.minutes * MINUTE_MS) out.push({ startMs: from, endMs: to });
  }
  return out.slice(0, o.max);
}
