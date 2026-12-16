// Plan 475 §6.3: availability while replying. The user's free stretches over the coming days, computed here from the
// calendars they show (never another person's), for the composer to insert as text. Nothing is read until it's asked
// for, and nothing is sent by itself: what's inserted is the user's to edit or delete.

import { busyStretches, freeSlots, paddedRange, within, type Stretch } from "@terno/calendar/free";

export type { Stretch };
import { DAY_MS, HOUR_MS, MINUTE_MS, splitWall } from "@terno/calendar/wall";
import { zoneTimeline } from "@terno/calendar/zone-time";
import type { RpcLike } from "../rpc";
import { inScope } from "./engine";

/** What the composer offers: weekdays 09:00–18:00 over seven days from today, stretches of half an hour or more, the first dozen. */
export const AVAILABILITY = { days: 7, minutes: 30, dayStart: 9 * HOUR_MS, dayEnd: 18 * HOUR_MS, max: 12 } as const;

/** Why nothing is offered: Calendar is off, or no calendar is shown (so nothing says when the user is busy). */
export type FreeTimes = { kind: "free"; slots: Stretch[] } | { kind: "off" } | { kind: "noCalendars" };

const HALF_HOUR = 30 * MINUTE_MS;

/**
 * The user's free stretches from `now` to the end of the seventh day (today the first), in their zone, between the events of
 * the calendars they show in `scope` (a space's accounts; undefined: every one).
 */
export async function freeTimes(rpc: RpcLike, o: { now: number; zone: string; scope?: readonly number[] }): Promise<FreeTimes> {
  const state = await rpc.call("calendar.state", {});
  if (!state.enabled) return { kind: "off" };
  const calendarIds = state.calendars.filter((c) => c.visible && inScope(c, o.scope)).map((c) => c.id);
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
