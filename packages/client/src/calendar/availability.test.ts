import type { CalendarInfo, CalendarInstance, CalendarState } from "@terno/core";
import { zoneTimeline } from "@terno/calendar/zone-time";
import { describe, expect, it } from "vitest";
import { DEFAULT_SLOTS, commonTimes, rememberedSearch, laterOpening, closedDays, conflictingEvent, dayOpenings, fitsOf, freeTimes, wholeStretch } from "./availability";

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
  it("the free stretches including hidden calendars, in the user's days and hours, from the next half hour, over seven days", async () => {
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
    // all calendars of the space's accounts (and those of none)
    expect(r.asked[1]!.params.calendarIds).toEqual([1, 2, 4]);
    expect(got.kind).toBe("free");
    const slots = got.kind === "free" ? got.slots.map((s) => `${hm(s.startMs)}–${hm(s.endMs).slice(4)}`) : [];
    expect(slots).toEqual(["Mon 15:30–18:00", "Tue 09:00–10:00", "Tue 11:00–18:00", "Thu 09:00–18:00", "Fri 09:00–18:00"]);
  });

  it("says why there's nothing: Calendar off, or no calendar in scope", async () => {
    expect(await freeTimes(rpc({ enabled: false, calendars: [], connections: [], revision: 0 }, []).rpc, { now: at(1, 9), zone: MADRID })).toEqual({ kind: "off" });
    const hidden = rpc({ enabled: true, calendars: [cal(1, 7, false)], connections: [], revision: 1 }, []);
    expect(await freeTimes(hidden.rpc, { now: at(1, 9), zone: MADRID, scope: [99] })).toEqual({ kind: "noCalendars" });
    expect(hidden.asked).toHaveLength(1);
  });

  it("requires the newly shown mirror, while offline demo calendars are complete", async () => {
    const calendar: CalendarInfo = { ...cal(1, 7), source: "google" };
    const state: CalendarState = { enabled: true, calendars: [calendar], revision: 1, connections: [
      { accountId: 7, provider: "google", grant: "granted", checkedAt: at(1, 9), trouble: null },
    ] };
    const check = async () => (await freeTimes(rpc(state, []).rpc, { now: at(1, 9), zone: MADRID })).kind;
    expect(await check()).toBe("incomplete");
    calendar.mirrorReady = true;
    expect(await check()).toBe("free");
    state.connections = [];
    calendar.simulated = true;
    expect(await check()).toBe("free");
  });

  it("withholds suggestions when a provider mirror is hidden or disconnected", async () => {
    for (const visible of [true, false]) {
      const state: CalendarState = { enabled: true, revision: 1, connections: [], calendars: [{ ...cal(1, 7, visible), source: "graph" }] };
      if (!visible) state.connections.push({ accountId: 7, provider: "outlook", grant: "granted", checkedAt: at(1, 9), trouble: null });
      const r = rpc(state, []);
      expect(await freeTimes(r.rpc, { now: at(1, 9), zone: MADRID })).toEqual({ kind: "incomplete" });
      expect(r.asked).toHaveLength(1);
    }
  });
});

it("warns about a hidden sibling, ignoring the moved instance, adjacent and declined events", async () => {
  const calendars = [cal(1, 7, false)];
  const state = { enabled: true, revision: 1, connections: [], calendars };
  const draft = { calendarId: 1, title: "Review", allDay: false, start: { kind: "zoned", local: "2027-03-02T10:00", zone: MADRID }, end: { kind: "zoned", local: "2027-03-02T11:00", zone: MADRID } } as const;
  const own = inst(at(2, 10), at(2, 11), { recurring: true, occurrenceKey: "one" });
  const rows = [own, inst(at(2, 9), at(2, 10)), inst(at(2, 11), at(2, 12)), inst(at(2, 10), at(2, 11), { myAnswer: "declined" })];
  const check = async () => (await conflictingEvent(rpc(state, rows).rpc, calendars, MADRID, draft, own.eventId, "one"))?.first;
  expect(await check()).toBeUndefined();
  rows.push({ ...own, occurrenceKey: "two" });
  expect(await conflictingEvent(rpc(state, rows).rpc, calendars, MADRID, draft, own.eventId, "one"))
    .toMatchObject({ first: { occurrenceKey: "two" }, count: 1, protectedOnly: false });
});

it("an all-day event clashes only when it says Out of office, whichever of the two it is (plan 529)", async () => {
  const calendars = [cal(1, 7)];
  const state = { enabled: true, revision: 1, connections: [], calendars };
  const away = { before: 0, after: 0, kind: "away", departure: false } as const;
  const day = (o: object) => inst(Date.UTC(2027, 2, 2), Date.UTC(2027, 2, 3), { allDay: true, ...o });
  const timed = { allDay: false, start: { kind: "zoned", local: "2027-03-02T10:00", zone: MADRID }, end: { kind: "zoned", local: "2027-03-02T11:00", zone: MADRID } } as const;
  const allDay = { allDay: true, start: { kind: "date", date: "2027-03-02" }, end: { kind: "date", date: "2027-03-03" } } as const;
  const clash = async (row: ReturnType<typeof inst>, draft: Parameters<typeof conflictingEvent>[3]) => !!(await conflictingEvent(rpc(state, [row]).rpc, calendars, MADRID, draft));
  expect(await clash(day({}), timed)).toBe(false);
  expect(await clash(day({ protection: away }), timed)).toBe(true);
  expect(await clash(inst(at(2, 10), at(2, 11)), allDay)).toBe(false);
  expect(await clash(inst(at(2, 10), at(2, 11)), { ...allDay, protection: away })).toBe(true);
  expect(await clash(day({}), allDay)).toBe(false);
});

it("names the working days a search leaves out, with what fills them (plan 529)", async () => {
  const state = { enabled: true, revision: 1, connections: [], calendars: [cal(1, 7)] };
  const full = inst(Date.UTC(2027, 2, 2), Date.UTC(2027, 2, 3), { allDay: true, title: "Contract due" });
  const found = await freeTimes(rpc(state, [full, inst(at(3, 10), at(3, 11))]).rpc, { now: at(1, 8), zone: MADRID, request: { ...DEFAULT_SLOTS, days: 3 }, explain: true });
  if (found.kind !== "free") throw new Error(found.kind);
  expect(closedDays(found.days!, found.slots)).toMatchObject([{ dayMs: at(2, 0), blocks: [{ event: { title: "Contract due" } }] }]);
  // a working day with too little left of it is named as well, with nothing in the way
  const late = await freeTimes(rpc(state, []).rpc, { now: at(1, 17, 50), zone: MADRID, request: { ...DEFAULT_SLOTS, days: 2 }, explain: true });
  if (late.kind !== "free") throw new Error(late.kind);
  expect(closedDays(late.days!, late.slots)).toMatchObject([{ dayMs: at(1, 0), blocks: [] }]);
});

it("a day's free time counts what a hidden calendar holds, and says nothing while one can't be read (plan 529)", async () => {
  const calendars = [cal(1, 7), cal(2, 7, false)];
  const state = { enabled: true, revision: 1, connections: [], calendars };
  const meeting = inst(at(2, 10), at(2, 11), { calendarId: 2 });
  const r = rpc(state, [meeting]);
  const span = { startMs: at(2, 0), endMs: at(3, 0) };
  expect(await wholeStretch(r.rpc, state, calendars, span, at(1, 8))).toEqual([meeting]);
  // the time kept around an event over midnight comes with it
  expect(r.asked.map((a) => a.params)).toMatchObject([{ calendarIds: [1, 2], includeProtection: true }]);
  expect(await wholeStretch(r.rpc, state, [cal(1, 7), { ...cal(3, 9, false), source: "google" }], span, at(1, 8))).toBeNull();
});

it("distinguishes a clash involving only reserved time on either or both events", async () => {
  const calendars = [cal(1, 7)];
  const protection = { before: 15, after: 15, kind: "busy", departure: false } as const;
  for (const [mine, theirs, gap] of [[true, false, 10], [false, true, 10], [true, true, 25]] as const) {
    const provider = rpc({ enabled: true, revision: 1, calendars, connections: [] }, [
      inst(at(2, 11, gap), at(2, 12), theirs ? { protection } : {}),
    ]);
    const conflict = await conflictingEvent(provider.rpc, calendars, MADRID, {
      allDay: false, start: { kind: "zoned", local: "2027-03-02T10:00", zone: MADRID },
      end: { kind: "zoned", local: "2027-03-02T11:00", zone: MADRID }, ...(mine && { protection }),
    });
    expect(conflict).toMatchObject({ count: 1, protectedOnly: true });
  }
});

it("withholds openings beyond the last mirrored Outlook month", async () => {
  const r = rpc({ enabled: true, revision: 1,
    calendars: [{ ...cal(1, 7), source: "graph", mirrorReady: true, mirrorEndMs: at(30, 0) }],
    connections: [{ accountId: 7, provider: "outlook", grant: "granted", checkedAt: at(1, 8), trouble: null }],
  }, []);
  const found = await freeTimes(r.rpc, { now: at(1, 8), zone: MADRID, request: { ...DEFAULT_SLOTS, days: 42 } });
  expect(found).toMatchObject({ kind: "incomplete" });
  expect(r.asked).toHaveLength(1);
});

it("keeps the displayed week across midnight and skips expired range reads", async () => {
  const r = rpc({ enabled: true, revision: 1, connections: [], calendars: [cal(1, 7)] }, []);
  const request = { ...DEFAULT_SLOTS, baseMs: at(4, 0), offset: -3, weekends: true };
  const found = await freeTimes(r.rpc, { now: at(5, 10), zone: MADRID, request });
  expect(found.kind === "free" && found.slots[0]?.startMs).toBe(at(5, 10));
  expect(found.kind === "free" && found.slots.at(-1)?.endMs).toBe(at(7, 18));
  for (const now of [at(7, 23, 55), at(9, 12)]) {
    expect(await freeTimes(r.rpc, { now, zone: MADRID, request })).toEqual({ kind: "free", slots: [] });
  }
  expect(r.asked.filter((a) => a.method === "calendar.range")).toHaveLength(1);
});

it("offers times through day 42 of a fragmented calendar across DST", async () => {
  const busy = Array.from({ length: 42 }, (_, i) => [10, 12, 14, 16].map((h) => inst(at(i + 1, h), at(i + 1, h + 1)))).flat();
  const r = rpc({ enabled: true, revision: 1, connections: [], calendars: [cal(1, 7)] }, busy);
  const result = await freeTimes(r.rpc, { now: at(1, 8), zone: MADRID, request: { ...DEFAULT_SLOTS, days: 42, weekends: true } });
  expect(result.kind === "free" && result.slots.at(-1)?.endMs).toBe(at(42, 18));
});

it("fits exact durations and buffers, with only explicit exclusions", async () => {
  const state = { enabled: true, revision: 1, connections: [], calendars: [cal(1, 7, false), cal(2, 7)] };
  const r = rpc(state, [inst(at(1, 10), at(1, 11))]);
  const found = await freeTimes(r.rpc, { now: at(1, 8), zone: MADRID,
    request: { days: 1, startHour: 9, endHour: 12, minutes: 45, buffer: 15, offset: 0, weekends: false, exclude: [2] } });
  expect(r.asked[1]?.params.calendarIds).toEqual([1]);
  expect(found).toEqual({ kind: "free", slots: [{ startMs: at(1, 9), endMs: at(1, 9, 45) }, { startMs: at(1, 11, 15), endMs: at(1, 12) }] });
});

it("includes both private margins in conflict checks, with a half-open end", async () => {
  const from = Date.parse("2027-01-05T09:00:00Z");
  const calendars = [cal(1, 7)];
  const provider = rpc({ enabled: true, revision: 1, calendars, connections: [] }, [
    inst(from, from + 3600000, { protection: { before: 30, after: 15, kind: "busy", departure: false } }),
  ]);
  const busy = (start: string, end: string) => conflictingEvent(provider.rpc, calendars, "UTC", {
    title: "Review", calendarId: 1, allDay: false, start: { kind: "zoned", zone: "UTC", local: "2027-01-05T" + start },
    end: { kind: "zoned", zone: "UTC", local: "2027-01-05T" + end },
  });
  expect(await busy("08:15", "08:31")).toBeDefined();
  expect(await busy("10:00", "10:15")).toBeDefined();
  expect(await busy("10:15", "10:30")).toBeUndefined();
});

it("intersects guest and room availability across week boundaries without treating missing replies as free", async () => {
  const slots = [1, 2, 9].map((day) => ({ startMs: at(day, 9), endMs: at(day, 10) }));
  const addresses = ["a@example.test", "room@example.test"];
  const queries: number[] = [];
  const provider = { call: async (_: string, p: { startMs: number }) => {
    queries.push(p.startMs);
    return [{ email: addresses[0], busy: [] }, { email: addresses[1], busy: [
      { startMs: at(1, 10), endMs: at(1, 11) }, { startMs: at(2, 9), endMs: at(2, 10) },
    ] }];
  } } as unknown as Parameters<typeof commonTimes>[0];
  expect((await commonTimes(provider, 1, addresses, slots)).slots).toEqual([slots[0], slots[2]]);
  expect(queries).toEqual([at(1, 9), at(8, 9)]);
  const unknown = "unknown@example.test";
  expect(await commonTimes(provider, 1, [...addresses, unknown], slots)).toEqual({ slots: [], unknown: [unknown] });
});

it("lets all-day events count as free and counts an existing feedback buffer only once", async () => {
  const state = { enabled: true, calendars: [cal(1, 7)], connections: [], revision: 1 };
  const query = { now: at(1, 8), zone: MADRID, request: { ...DEFAULT_SLOTS, days: 1, buffer: 15 } };
  const blocker = inst(Date.UTC(2027, 2, 1), Date.UTC(2027, 2, 2), { allDay: true, title: "Trip" });
  expect(await freeTimes(rpc(state, [blocker]).rpc, query)).toEqual({ kind: "free", slots: [] });
  // plan 514: the user's word that what lasts the day doesn't take it
  const counted = await freeTimes(rpc(state, [blocker]).rpc, { ...query, request: { ...query.request, allDayFree: true } });
  expect(counted.kind === "free" && counted.slots.length).toBeGreaterThan(0);
  const meeting = inst(at(1, 9), at(1, 10), { protection: { before: 0, after: 15, kind: "busy", departure: false } });
  const result = await freeTimes(rpc(state, [meeting]).rpc, query);
  expect(result.kind === "free" && result.slots[0]?.startMs).toBe(at(1, 10, 15));
  const trip = inst(at(1, 10), at(1, 11), { protection: { before: 15, after: 0, kind: "busy", departure: false } });
  const before = await freeTimes(rpc(state, [trip]).rpc, { ...query, now: at(1, 9, 15) });
  expect(before.kind === "free" && before.slots[0]?.startMs).toBe(at(1, 11, 15));
});

it("finds a future shared half hour between meetings and rounds busy seconds up, never down", async () => {
  const now = at(1, 8);
  const state = { enabled: true, calendars: [{ ...cal(1, 7), source: "feed", feedCheckedAt: now }], connections: [], revision: 1 };
  const address = "room@example.org";
  let until = at(2, 10, 15);
  const provider = { call: async (method: string) => {
    if (method === "calendar.state") return state;
    if (method === "calendar.range") return [inst(at(2, 10, 46), at(2, 18))];
    return [{ email: address, busy: [{ startMs: at(2, 10), endMs: until }] }];
  } } as unknown as Parameters<typeof laterOpening>[0];
  const args = { now, zone: MADRID, calendarId: 1, startMs: at(2, 9, 30), endMs: at(2, 10), addresses: [address] };
  expect(await laterOpening(provider, args)).toBe(at(2, 10, 15));
  until += 45000;
  expect(await laterOpening(provider, args)).toBe(at(2, 10, 16));
  until += 60000;
  expect(await laterOpening(provider, args)).toBeNull();
  expect(await laterOpening(provider, { ...args, addresses: [address, "missing@example.org"] })).toBeUndefined();
  expect(await laterOpening(provider, { ...args, now: at(1, 11) })).toBeUndefined();
});

describe("how the times an email names fit (plan 511)", () => {
  const span = (day: number, h: number) => ({ startMs: at(day, h), endMs: at(day, h + 1) });

  it("one read for times close together, one a month for those apart; each with its own answer", async () => {
    const r = rpc({ enabled: true, calendars: [cal(1, 7)], connections: [], revision: 1 }, [inst(at(2, 10), at(2, 11), { title: "Standup" })]);
    const far = { startMs: at(2, 10) + 90 * 86_400_000, endMs: at(2, 11) + 90 * 86_400_000 };
    expect(await fitsOf(r.rpc, { now: at(1, 9), zone: MADRID, spans: [span(5, 9), far, span(2, 10)] })).toMatchObject([{ kind: "free" }, { kind: "free" }, { kind: "busy", conflict: { first: { title: "Standup" }, count: 1 } }]);
    expect(r.asked.map((a) => a.method)).toEqual(["calendar.state", "calendar.range", "calendar.range"]);
    expect(await fitsOf(r.rpc, { now: at(1, 9), zone: MADRID, spans: [span(2, 10)], without: (hit) => hit.title === "Standup" })).toEqual([{ kind: "free" }]);
  });

  it("a day-long event is said apart: never in the way, nor counted with what is (the test team)", async () => {
    const trip = inst(at(2, 0), at(3, 0), { title: "Off-site", allDay: true, start: { kind: "date", date: "2026-11-02" }, end: { kind: "date", date: "2026-11-03" } } as never);
    const r = rpc({ enabled: true, calendars: [cal(1, 7)], connections: [], revision: 1 }, [trip, inst(at(2, 10), at(2, 11), { title: "Standup" })]);
    const fits = await fitsOf(r.rpc, { now: at(1, 9), zone: MADRID, spans: [span(2, 10), span(2, 14)] });
    expect(fits).toMatchObject([{ kind: "busy", conflict: { first: { title: "Standup" }, count: 1 } }, { kind: "allDay", event: { title: "Off-site" } }]);
  });

  it("never free when a calendar there can't be read, still busy when something's there; null with Calendar off", async () => {
    const connected = (more: object) => ({ enabled: true, calendars: [{ ...cal(1, 7), source: "google" as const, ...more }], connections: [{ accountId: 7, provider: "google" as const, grant: "granted" as const, checkedAt: at(1, 9), trouble: null }], revision: 1 });
    const read = (state: CalendarState) => fitsOf(rpc(state, [inst(at(2, 10), at(2, 11))]).rpc, { now: at(1, 9), zone: MADRID, spans: [span(2, 10), span(5, 9)] });
    expect((await read(connected({})))!.map((f) => f.kind)).toEqual(["busy", "unknown"]);
    expect((await read(connected({ mirrorReady: true })))!.map((f) => f.kind)).toEqual(["busy", "free"]);
    // Outlook's copy ends at a day: past it, an empty stretch says nothing
    const outlook: CalendarState = { enabled: true, calendars: [{ ...cal(1, 7), source: "graph" as const, mirrorReady: true, mirrorEndMs: at(4, 0) }], connections: [{ accountId: 7, provider: "outlook" as const, grant: "granted" as const, checkedAt: at(1, 9), trouble: null }], revision: 1 };
    expect((await read(outlook))!.map((f) => f.kind)).toEqual(["busy", "unknown"]);
    expect(await read({ enabled: true, calendars: [], connections: [], revision: 1 })).toEqual([{ kind: "unknown" }, { kind: "unknown" }]);
    expect(await read({ enabled: false, calendars: [], connections: [], revision: 0 })).toBeNull();
  });
});

it("explains the actual working windows, including travel, overlapping events and spacing, from one range", async () => {
  const state = { enabled: true, calendars: [cal(1, 7)], connections: [], revision: 1 };
  const workDays = Array.from({ length: 7 }, (_, i) => ({ enabled: i === 2 || i === 4, start: 14 * 60, end: 17 * 60 }));
  const meeting = inst(at(2, 15), at(2, 16), { title: "Private review", protection: { kind: "busy", before: 15, after: 30, departure: false } });
  const other = inst(at(2, 15, 30), at(2, 16));
  const r = rpc(state, [other, meeting, inst(at(2, 16), at(2, 17), { busy: false }), inst(at(3, 15), at(3, 16))]);
  const query = { zone: MADRID, now: at(1, 8), workDays };
  const result = await freeTimes(r.rpc, { ...query, request: { ...DEFAULT_SLOTS, buffer: 10 }, explain: true });
  expect(r.asked.filter((a) => a.method === "calendar.range")).toHaveLength(1);
  if (result.kind !== "free") throw new Error(result.kind);
  expect(result.days?.map((d) => d.off)).toEqual([true, false, true, false, true, true, true]);
  expect(result.days?.[1]?.blocks).toEqual([
    { event: meeting, startMs: at(2, 14, 35), endMs: at(2, 16, 30) },
    { event: other, startMs: at(2, 15, 20), endMs: at(2, 16, 10) },
  ]);
  expect(result.days?.[2]?.blocks).toEqual([]);
  expect(result.slots.map((s) => s.startMs)).toEqual([at(2, 14), at(2, 16, 30), at(4, 14), at(4, 14, 40), at(4, 15, 20), at(4, 16)]);
  expect(JSON.stringify(result.slots)).not.toContain("Private review");
  expect(await freeTimes(rpc(state, []).rpc, query)).toEqual({ kind: "free", slots: [
    { startMs: at(2, 14), endMs: at(2, 17) }, { startMs: at(4, 14), endMs: at(4, 17) },
  ] });
});

it("opens enabled Sundays through midnight across the DST change and the final week of a six-week view", async () => {
  const state = { enabled: true, calendars: [cal(1, 7)], connections: [], revision: 1 };
  const workDays = Array.from({ length: 7 }, (_, i) => ({ enabled: i === 0, start: 60, end: 1440 }));
  const result = await freeTimes(rpc(state, []).rpc, { now: at(1, 8), zone: MADRID, workDays, request: { ...DEFAULT_SLOTS, days: 42, minutes: 60 }, explain: true });
  if (result.kind !== "free") throw new Error(result.kind);
  expect(result.days).toHaveLength(42);
  expect(result.slots).toHaveLength(6 * 23 - 1);
  expect(result.slots.at(-1)).toEqual({ startMs: at(42, 23), endMs: at(43, 0) });
});

it("clips a missing 2:30 AM boundary at the clock jump and respects an entirely disabled week", async () => {
  const state = { enabled: true, calendars: [cal(1, 7)], connections: [], revision: 1 };
  const workDays = Array.from({ length: 7 }, () => ({ enabled: false, start: 60, end: 150 }));
  const query = { zone: MADRID, now: at(28, 0), workDays, request: { ...DEFAULT_SLOTS, days: 1 } };
  expect(await freeTimes(rpc(state, []).rpc, query)).toEqual({ kind: "free", slots: [] });
  workDays[0]!.enabled = true;
  expect(await freeTimes(rpc(state, []).rpc, query)).toEqual({ kind: "free", slots: [
    { startMs: at(28, 1), endMs: at(28, 1, 30) }, { startMs: at(28, 1, 30), endMs: at(28, 3) },
  ] });
  workDays[0] = { enabled: true, start: 150, end: 210 };
  expect(await freeTimes(rpc(state, []).rpc, query)).toEqual({ kind: "free", slots: [
    { startMs: at(28, 3), endMs: at(28, 3, 30) },
  ] });
});

describe("what a search leaves for the next one (plan 514, Astra's review)", () => {
  it("never all-day events as free, nor the Calendar view's dates; the mail's own hours where they're the user's", () => {
    const next = { ...DEFAULT_SLOTS, minutes: 60, allDayFree: true, startHour: 7, baseMs: 1, offset: 3, days: 5 };
    expect(rememberedSearch(next, DEFAULT_SLOTS, { hours: false, dates: false })).toEqual({ ...next, allDayFree: undefined });
    expect(rememberedSearch(next, DEFAULT_SLOTS, { hours: true, dates: true })).toEqual({ ...DEFAULT_SLOTS, minutes: 60, allDayFree: undefined, baseMs: undefined });
  });
});

describe("what's left free of a day (plan 529)", () => {
  // the device's own day, as Day shows it
  const day = new Date(2027, 2, 2).getTime(), zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const h = (hours: number) => day + hours * 3_600_000;
  const hours = (slots: { startMs: number; endMs: number }[]) => slots.map((s) => [(s.startMs - day) / 3_600_000, (s.endMs - day) / 3_600_000]);
  const meeting = inst(h(11), h(12));

  it("the gaps between events in nine to six, from the next quarter hour", () => {
    expect(hours(dayOpenings([meeting, inst(h(12.25), h(17))], day, 0, zone))).toEqual([[9, 11], [17, 18]]);
    expect(hours(dayOpenings([meeting], day, h(9) + 60_000, zone))).toEqual([[9.25, 11], [12, 18]]);
    expect(dayOpenings([meeting], day, h(18), zone)).toEqual([]);
  });
  it("the user's own hours, and nothing on a day off", () => {
    const work = Array.from({ length: 7 }, () => ({ enabled: true, start: 8 * 60, end: 13 * 60 }));
    expect(hours(dayOpenings([meeting], day, 0, zone, work))).toEqual([[8, 11], [12, 13]]);
    expect(dayOpenings([meeting], day, 0, zone, work.map((d) => ({ ...d, enabled: false })))).toEqual([]);
  });
  it("a birthday leaves the day free; being away doesn't", () => {
    const allDay = { allDay: true, startMs: Date.UTC(2027, 2, 2), endMs: Date.UTC(2027, 2, 3) };
    expect(dayOpenings([inst(0, 0, allDay)], day, 0, zone)).toHaveLength(1);
    expect(dayOpenings([inst(0, 0, { ...allDay, protection: { kind: "away", before: 0, after: 0, departure: false } })], day, 0, zone)).toEqual([]);
  });
});
