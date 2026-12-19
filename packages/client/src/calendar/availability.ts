// Plan 475 §6.3: availability while replying. The user's free stretches over the coming days, computed here from the
// calendars in their Space (never another person's), for the composer to insert as text. Nothing is read until it's asked
// for, and nothing is sent by itself: what's inserted is the user's to edit or delete.

import { CALENDAR_RANGE_MAX_MS, type CalendarInfo, type CalendarEventDraft } from "@terno/core";
import { instantOfTime } from "@terno/calendar/zoned";
import { busyStretches, freeSlots, paddedRange, within, type Stretch } from "@terno/calendar/free";

export type { Stretch };
import { DAY_MS, HOUR_MS, MINUTE_MS, splitWall } from "@terno/calendar/wall";
import { zoneTimeline } from "@terno/calendar/zone-time";
import type { RpcLike } from "../rpc";
import { inScope } from "./engine";

/** What the composer offers: weekdays 09:00–18:00 over seven days from today, stretches of half an hour or more, the first dozen. */
export const AVAILABILITY = { days: 7, minutes: 30, dayStart: 9 * HOUR_MS, dayEnd: 18 * HOUR_MS, max: 12 } as const;

/** Why nothing is offered: Calendar is off, or no calendar is available (so nothing says when the user is busy). */
export type FreeTimes = { kind: "free"; slots: Stretch[] } | { kind: "off" } | { kind: "noCalendars" } | { kind: "incomplete" };

const HALF_HOUR = 30 * MINUTE_MS;

/**
 * The user's free stretches from `now` to the end of the seventh day (today the first), in their zone, between the events of
 * the calendars in `scope` (a space's accounts; undefined: every one).
 */
export async function freeTimes(rpc: RpcLike, o: { now: number; zone: string; scope?: readonly number[] }): Promise<FreeTimes> {
  const state = await rpc.call("calendar.state", {});
  if (!state.enabled) return { kind: "off" };
  const calendars = state.calendars.filter((c) => inScope(c, o.scope));
  // The provider adapters skip hidden calendars. A stale mirror cannot establish availability.
  if (calendars.some((c) => {
    if (c.source === "local") return false;
    const connection = state.connections.find((x) => x.accountId === c.accountId);
    return !c.visible || connection?.grant !== "granted" || connection.trouble || connection.checkedAt === null;
  })) return { kind: "incomplete" };
  const calendarIds = calendars.map((c) => c.id);
  if (!calendarIds.length) return { kind: "noCalendars" };
  const tl = zoneTimeline(o.zone) ?? zoneTimeline("UTC")!;
  // the first stretch starts on the next half hour of the user's clock: "free from 10:07" reads as a mistake
  const fromMs = Math.max(o.now, tl.instantOf(Math.ceil(tl.wallAt(o.now) / HALF_HOUR) * HALF_HOUR));
  const today = splitWall(tl.wallAt(o.now)).days;
  const toMs = tl.instantOf((today + AVAILABILITY.days) * DAY_MS);
  const read = paddedRange(fromMs, toMs);
  const hits = await rpc.call("calendar.range", { fromMs: read.startMs, toMs: read.endMs, calendarIds });
  const busy = busyStretches(within(hits, fromMs, toMs, o.zone), o.zone);
  const slots = freeSlots({ fromMs, toMs, busy, minutes: AVAILABILITY.minutes, dayStart: AVAILABILITY.dayStart, dayEnd: AVAILABILITY.dayEnd, weekends: false, zone: o.zone, max: AVAILABILITY.max });
  return { kind: "free", slots };
}

/** Only the saved occurrence is exempt. A sibling in the same series can be a real conflict. */
export async function overlapsBusy(rpc: RpcLike, calendars: readonly CalendarInfo[], zone: string,
  draft: CalendarEventDraft, eventId?: number, key?: string | null): Promise<boolean> {
  if (draft.busy === false || !calendars.length) return false;
  const start = instantOfTime(draft.start, zone);
  const end = instantOfTime(draft.end, zone);
  if (!(start < end)) return false;
  const { startMs: fromMs, endMs: toMs } = paddedRange(start, end);
  if (toMs - fromMs > CALENDAR_RANGE_MAX_MS) return false;
  const hits = await rpc.call("calendar.range", { fromMs, toMs, calendarIds: calendars.map((c) => c.id) });
  const others = hits.filter((i) => i.eventId !== eventId || (key != null && i.occurrenceKey !== key));
  return busyStretches(within(others, start, end, zone), zone).some((b) => b.endMs > start);
}
