import { dayStart } from "@terno/client/calendar/view";
import type { CalendarInfo, CalendarInstance, CalendarState } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { agendaRows, calendarRunning, choosableCalendars, nowMinutes, phoneCalendar, readBusy, readonlyReason, swiped, swipeStep, SWIPE_DISTANCE } from "./calendar";

setLocale("en", en);

/** Plan 475 stage 5: the phone's Calendar model, on the shared engine and editing, against a fake connection. */

const DAY = new Date(2027, 2, 4).getTime();
const at = (h: number, m = 0, day = DAY) => new Date(new Date(day).getFullYear(), new Date(day).getMonth(), new Date(day).getDate(), h, m).getTime();
const next = (day: number, n = 1) => new Date(new Date(day).getFullYear(), new Date(day).getMonth(), new Date(day).getDate() + n).getTime();

const cal = (id: number, o: Partial<CalendarInfo> = {}): CalendarInfo => ({ id, accountId: id, source: "local", name: `Cal ${id}`, color: null, visible: true, primary: id === 1, writable: true, ...o });
const instance = (eventId: number, startMs: number, endMs: number, o: Partial<CalendarInstance> = {}): CalendarInstance => ({ eventId, occurrenceKey: "", calendarId: 1, startMs, endMs, allDay: false, title: `E${eventId}`, location: null, status: "confirmed", myAnswer: null, busy: true, recurring: false, ...o });

function fakeRpc(state: CalendarState, instances: CalendarInstance[] = []) {
  const calls: [string, unknown][] = [];
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const rpc = {
    call: vi.fn(async (method: string, params: unknown) => {
      calls.push([method, params]);
      if (method === "calendar.state") return state;
      if (method === "calendar.range") return instances;
      return { ok: true };
    }),
    on: vi.fn((event: string, l: (v: unknown) => void) => {
      const set = listeners.get(event) ?? new Set();
      set.add(l);
      listeners.set(event, set);
      return () => void set.delete(l);
    }),
  };
  const emit = (event: string, v: unknown) => listeners.get(event)?.forEach((l) => l(v));
  return { rpc, calls, emit, listening: (event: string) => listeners.get(event)?.size ?? 0 };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
const deps = { said: vi.fn(), error: vi.fn(), zone: () => "Europe/Madrid", weekStart: () => 1, now: () => at(10) };
const STATE: CalendarState = { enabled: true, calendars: [cal(1), cal(2), cal(3, { visible: false })], connections: [], revision: 1 };

describe("the phone's Calendar (plan 475 stage 5)", () => {
  it("opens on List, today", () => {
    const { rpc } = fakeRpc(STATE);
    const c = phoneCalendar(rpc as never, deps);
    expect(c.shown.get().view).toBe("list");
    expect(c.shown.get().anchor).toBe(DAY);
  });

  it("while the tab is in front it reads, the backend keeps connected calendars current, and a change re-reads the open event; leaving undoes all of it", async () => {
    const f = fakeRpc(STATE, [instance(1, at(9), at(10))]);
    const c = phoneCalendar(f.rpc as never, deps);
    const reread = vi.spyOn(c.edit, "rereadOpen").mockResolvedValue();
    const stop = calendarRunning(f.rpc as never, c);
    await settle();
    expect(f.calls).toContainEqual(["calendar.showing", { showing: true }]);
    expect(c.shown.get().instances).toHaveLength(1);
    // (once as it starts: it may have changed while the tab wasn't shown)
    expect(reread).toHaveBeenCalledTimes(1);
    f.emit("calendar", STATE);
    expect(reread).toHaveBeenCalledTimes(2);
    stop();
    expect(f.calls.at(-1)).toEqual(["calendar.showing", { showing: false }]);
    expect(f.listening("calendar")).toBe(0);
    const asked = f.calls.length;
    c.engine.goTo(next(DAY));
    await settle();
    expect(f.calls.length).toBe(asked);
  });

  it("back in front with the event sheet open: a change made elsewhere meanwhile is read at once, so a rename then never saves what it replaced; what was typed stays (Astra's verification of the phone tab's fixes, #2)", async () => {
    const f = fakeRpc(STATE, [instance(1, at(9), at(10))]);
    let location = "Room 1";
    const saved: unknown[] = [];
    const call = f.rpc.call.getMockImplementation()!;
    const event = () => ({ id: 1, calendarId: 1, uid: "u1", recurrenceId: "", seriesId: null, title: "E1", location, notes: null, start: { kind: "zoned", local: "2027-03-04T09:00", zone: "Europe/Madrid" }, end: { kind: "zoned", local: "2027-03-04T10:00", zone: "Europe/Madrid" }, allDay: false, repeat: null, rrule: null, alerts: [], busy: true, canInvite: false, attendees: [], invites: null, writable: true });
    f.rpc.call.mockImplementation(async (method: string, params: unknown) => {
      if (method === "calendar.event") return event();
      if (method === "calendar.save") return (saved.push(params), { event: { ...event(), ...(params as { draft: object }).draft }, undo: "u", occurrenceKey: null });
      return call(method, params);
    });
    const c = phoneCalendar(f.rpc as never, deps);
    const stop = calendarRunning(f.rpc as never, c);
    await c.edit.openInstance(instance(1, at(9), at(10)));
    c.edit.edit({ notes: "typed before leaving" });
    // behind other apps: nothing listens; the location changes on another device
    stop();
    location = "Room 2";
    const again = calendarRunning(f.rpc as never, c);
    await settle();
    await settle();
    expect(c.editing.get().editing?.draft).toMatchObject({ location: "Room 2", notes: "typed before leaving" });
    c.edit.edit({ title: "Renamed" });
    await c.edit.saveEditing();
    expect(saved.at(-1)).toMatchObject({ draft: { title: "Renamed", location: "Room 2", notes: "typed before leaving" } });
    again();
  });

  it("a space's accounts: only their visible calendars are read, and the same space again reads nothing more", async () => {
    const f = fakeRpc(STATE);
    const c = phoneCalendar(f.rpc as never, deps);
    const stop = calendarRunning(f.rpc as never, c);
    await settle();
    c.setScope([2]);
    await settle();
    expect(f.calls.filter(([m]) => m === "calendar.range").at(-1)?.[1]).toMatchObject({ calendarIds: [2] });
    const asked = f.calls.length;
    c.setScope([2]);
    await settle();
    expect(f.calls.length).toBe(asked);
    expect(c.scope()).toEqual([2]);
    stop();
  });

  it("another space: the last one's events go at once, not when the new read comes back (Astra's review of stage 5's phone tab, #9)", async () => {
    const f = fakeRpc(STATE, [instance(1, at(9), at(10)), instance(2, at(11), at(12), { calendarId: 2 })]);
    const c = phoneCalendar(f.rpc as never, deps);
    const stop = calendarRunning(f.rpc as never, c);
    await settle();
    expect(c.shown.get().instances).toHaveLength(2);
    c.setScope([2]);
    expect(c.shown.get().instances.map((i) => i.calendarId)).toEqual([2]);
    stop();
  });

  it("the event sheet offers the calendars Terno can change, of the space's accounts and of none (Astra's review of stage 5's phone tab, #10)", () => {
    const calendars = [cal(1), cal(2), cal(3, { writable: false }), cal(4, { accountId: null })];
    expect(choosableCalendars(calendars, [1]).map((c) => c.id)).toEqual([1, 4]);
    expect(choosableCalendars(calendars, undefined).map((c) => c.id)).toEqual([1, 2, 4]);
  });

  it("List: each day with events under its heading, in order; days with none left out; an event over midnight on both days", () => {
    const days = [DAY, next(DAY), next(DAY, 2)];
    const rows = agendaRows(days, [instance(2, at(15), at(16)), instance(1, at(9), at(10)), instance(3, at(23), at(1, 0, next(DAY)))]);
    expect(rows.map((r) => (r.kind === "day" ? `day ${days.indexOf(r.day)}` : `E${r.instance.eventId}`))).toEqual(["day 0", "E1", "E2", "E3", "day 1", "E3"]);
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
  });

  it("a swipe moves the strip a week and the day's hours a day, either way", () => {
    expect(swiped("list", at(15), 1)).toBe(next(DAY, 7));
    expect(swiped("list", DAY, -1)).toBe(next(DAY, -7));
    expect(swiped("day", DAY, 1)).toBe(next(DAY));
    expect(swiped("day", DAY, -1)).toBe(next(DAY, -1));
  });

  it("a swipe turns when it's gone far enough or flicked: finger to the left is the next one", () => {
    expect(swipeStep(-SWIPE_DISTANCE, 0)).toBe(1);
    expect(swipeStep(SWIPE_DISTANCE, 0)).toBe(-1);
    expect(swipeStep(-(SWIPE_DISTANCE - 1), 0)).toBe(0);
    expect(swipeStep(-SWIPE_DISTANCE / 3, -800)).toBe(1);
    expect(swipeStep(-SWIPE_DISTANCE / 3 + 1, -800)).toBe(0);
    expect(swipeStep(-SWIPE_DISTANCE / 3, -100)).toBe(0);
  });

  it("a swipe's step is a worklet, so the gesture can ask it on the UI thread (Astra's review of stage 5's phone tab, #2)", () => {
    // (the worklets Babel plugin, as the app's build runs it: a worklet's own code is kept for the UI thread)
    const mobile = fileURLToPath(new URL("../..", import.meta.url));
    const fromExpo = createRequire(createRequire(join(mobile, "package.json")).resolve("expo/package.json"));
    const babel = createRequire(fromExpo.resolve("babel-preset-expo"))("@babel/core") as typeof import("@babel/core");
    const out = babel.transformFileSync(join(mobile, "src/lib/calendar.ts"), { babelrc: false, configFile: false, parserOpts: { plugins: ["typescript"] }, plugins: [createRequire(join(mobile, "package.json")).resolve("react-native-worklets/plugin")] });
    expect(out?.code).toMatch(/code: "\(function swipeStep_\w+\(/);
  });

  it("an event that can't be changed here says why, in the desktop's words", () => {
    const google = cal(1, { source: "google" });
    expect(readonlyReason({ writable: true, calendarId: 1 }, [google])).toBeNull();
    expect(readonlyReason({ writable: false, calendarId: 1 }, [google])).toBe("This event has guests, so it’s changed in Google Calendar.");
    expect(readonlyReason({ writable: false, calendarId: 1, meeting: true }, [google])).toBe("This is an online meeting, so it’s changed in Google Calendar, which keeps its joining details.");
    expect(readonlyReason({ writable: false, calendarId: 1 }, [cal(1, { source: "graph" })])).toBe("This event has guests, so it’s changed in Outlook.");
    expect(readonlyReason({ writable: false, calendarId: 1 }, [cal(1, { source: "google", writable: false })])).toBe("This calendar can’t be changed from Terno.");
    expect(readonlyReason({ writable: false, calendarId: 1 }, [cal(1)])).toBe("This calendar can’t be changed from Terno.");
  });

  it("the Month sheet's dots: the days with an event, read for its weeks in the calendars the tab shows", async () => {
    const f = fakeRpc(STATE, [instance(1, at(9), at(10))]);
    const c = phoneCalendar(f.rpc as never, deps);
    c.shown.set({ ...c.shown.get(), state: STATE });
    c.setScope([1, 3]);
    const days = [DAY, next(DAY)];
    const busy = await readBusy(f.rpc as never, c, days);
    expect([...busy]).toEqual([DAY]);
    expect(f.calls.at(-1)).toEqual(["calendar.range", { fromMs: DAY, toMs: next(DAY, 2), calendarIds: [1] }]);
  });

  it("no dots, and nothing read, while Calendar is off or no calendar is shown", async () => {
    const f = fakeRpc(STATE, [instance(1, at(9), at(10))]);
    const c = phoneCalendar(f.rpc as never, deps);
    c.shown.set({ ...c.shown.get(), state: { ...STATE, enabled: false } });
    expect((await readBusy(f.rpc as never, c, [DAY])).size).toBe(0);
    c.shown.set({ ...c.shown.get(), state: { ...STATE, calendars: [cal(3, { visible: false })] } });
    expect((await readBusy(f.rpc as never, c, [DAY])).size).toBe(0);
    expect(f.calls.filter(([m]) => m === "calendar.range")).toHaveLength(0);
  });

  it("Day's now line: today's minutes, none on another day", () => {
    expect(nowMinutes(DAY, at(9, 30))).toBe(9 * 60 + 30);
    expect(nowMinutes(DAY, next(DAY))).toBeNull();
    expect(nowMinutes(next(DAY), at(9))).toBeNull();
    expect(nowMinutes(dayStart(at(0)), at(0))).toBe(0);
  });
});
