import type { CalendarInfo, CalendarInstance, CalendarState } from "@terno/core";
import { zoneTimeline } from "@terno/calendar/zone-time";
import { describe, expect, it } from "vitest";
import { freeTimes } from "./availability";

const MADRID = "Europe/Madrid";
const tl = zoneTimeline(MADRID)!;
/** Madrid's wall clock on a day of March 2027 (1 March is a Monday) */
const at = (day: number, h: number, m = 0) => tl.instantOf(Date.UTC(2027, 2, day, h, m));
const cal = (id: number, accountId: number | null, visible = true): CalendarInfo => ({ id, accountId, source: "local", name: `c${id}`, color: null, visible, primary: false, writable: true });
const inst = (startMs: number, endMs: number, more: Partial<CalendarInstance> = {}): CalendarInstance => ({ eventId: startMs, occurrenceKey: "", calendarId: 1, startMs, endMs, allDay: false, title: "", location: null, status: "confirmed", myAnswer: null, busy: true, recurring: false, ...more });

function rpc(state: CalendarState, instances: CalendarInstance[]) {
  const asked: { method: string; params: { fromMs?: number; toMs?: number; calendarIds?: number[] } }[] = [];
  return {
    asked,
    rpc: {
      call: async (method: string, params: never) => {
        asked.push({ method, params });
        return method === "calendar.state" ? state : instances;
      },
      on: () => () => {},
    } as never,
  };
}

const hm = (ms: number) => new Intl.DateTimeFormat("en-GB", { timeZone: MADRID, weekday: "short", hour: "2-digit", minute: "2-digit" }).format(ms);

describe("availability while replying (plan 475 §6.3)", () => {
  it("the free stretches of the shown calendars, in the user's days and hours, from the next half hour, over seven days", async () => {
    const state: CalendarState = { enabled: true, calendars: [cal(1, 7), cal(2, 7, false), cal(3, 9), cal(4, null)], connections: [], revision: 1 };
    const day = (d: number) => Date.UTC(2027, 2, d);
    const r = rpc(state, [
      inst(at(2, 10), at(2, 11)), // Tuesday 10–11 busy
      inst(day(3), day(4), { allDay: true }), // Wednesday all day: busy by Madrid's day
      inst(at(4, 9), at(4, 18), { myAnswer: "declined" }), // Thursday: declined, doesn't count
      inst(at(5, 9), at(5, 12), { busy: false }), // Friday: marked free
      inst(at(5, 13), at(5, 14), { status: "cancelled" }),
    ]);
    const got = await freeTimes(r.rpc, { now: at(1, 15, 7), zone: MADRID, scope: [7] });
    // only the shown calendars of the space's accounts (and those of none)
    expect(r.asked[1]!.params.calendarIds).toEqual([1, 4]);
    expect(got.kind).toBe("free");
    const slots = got.kind === "free" ? got.slots.map((s) => `${hm(s.startMs)}–${hm(s.endMs).slice(4)}`) : [];
    expect(slots).toEqual(["Mon 15:30–18:00", "Tue 09:00–10:00", "Tue 11:00–18:00", "Thu 09:00–18:00", "Fri 09:00–18:00"]);
  });

  it("says why there's nothing: Calendar off, or no calendar shown", async () => {
    expect(await freeTimes(rpc({ enabled: false, calendars: [], connections: [], revision: 0 }, []).rpc, { now: at(1, 9), zone: MADRID })).toEqual({ kind: "off" });
    const hidden = rpc({ enabled: true, calendars: [cal(1, 7, false)], connections: [], revision: 1 }, []);
    expect(await freeTimes(hidden.rpc, { now: at(1, 9), zone: MADRID })).toEqual({ kind: "noCalendars" });
    expect(hidden.asked).toHaveLength(1);
  });
});
