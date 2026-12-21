import type { CalendarEventDraft, CalendarInfo, CalendarInstance, SchedulingView, TimeOption } from "@terno/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Fit } from "./calendar/availability";
import { calendarFor, draftClash, NO_SCHEDULING, offeredTimes, scheduling, schedulingLine, timesText, yesText, type NewScheduled, type SchedulingState } from "./scheduling";

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const HOUR = 3_600_000;
const NOW = new Date(2026, 9, 26, 9).getTime();
const THU = new Date(2026, 9, 29, 15).getTime();
const FRI = new Date(2026, 9, 30, 10).getTime();
beforeEach(() => void vi.useFakeTimers({ now: NOW, toFake: ["Date"] }));
afterEach(() => void vi.useRealTimers());

const option = (startMs: number, over: Partial<TimeOption> = {}): TimeOption => ({ startMs, endMs: null, window: false, zone: null, ...over });
const view = (over: Partial<SchedulingView> = {}): SchedulingView => ({ threadId: 1, accountId: 7, messageId: 11, sourceMessageId: 11, kind: "proposed", options: [option(THU)], answered: false, unsure: false, doubt: null, place: null, name: null, title: "Design review", meetingUrl: null, language: "en", person: { name: "Ana", email: "ana@example.org" }, event: null, ...over });
const event = (over: object = {}) => ({ id: 5, calendarId: 1, title: "Design review", startMs: THU, endMs: THU + HOUR, allDay: false, messageId: 11, plain: true, updatedMs: 0, ...over });
const hit = (startMs: number, endMs: number, over: Partial<CalendarInstance> = {}): CalendarInstance => ({ eventId: 90, occurrenceKey: "", calendarId: 1, startMs, endMs, allDay: false, title: "Standup", location: null, status: "confirmed", myAnswer: null, busy: true, recurring: false, ...over });
const busy = (h: CalendarInstance, count = 1, others: CalendarInstance[] = []): Fit => ({ kind: "busy", conflict: { first: h, count, protectedOnly: false, hits: [h, ...others] } });
/** (a range's thin spaces read as plain ones here) */
const line = (v: SchedulingView, fits: [number, Fit][] = []) => JSON.parse(JSON.stringify(schedulingLine({ view: v, fits: new Map(fits) }, NOW)).replace(/[\u2009\u202f]/g, " ")) as ReturnType<typeof schedulingLine>;

describe("the times a reply answers (plan 523)", () => {
  const state = (v: SchedulingView, over: Partial<SchedulingState> = {}): SchedulingState => ({ ...NO_SCHEDULING, byThread: new Map([[1, { view: v, fits: null }]]), ...over });
  it("are those the line shows, a change at the length its event has", () => {
    expect(offeredTimes(state(view({ options: [option(NOW - HOUR), option(THU)] })), 1, NOW)).toEqual([{ startMs: THU, endMs: THU + HOUR / 2, window: false }]);
    const long = event({ endMs: THU + 2 * HOUR });
    expect(offeredTimes(state(view({ kind: "moved", options: [option(THU + HOUR)], event: long })), 1, NOW)).toEqual([{ startMs: THU + HOUR, endMs: THU + 3 * HOUR, window: false }]);
    expect(offeredTimes(state(view()), 2, NOW)).toEqual([]);
  });
  it("are none while it's read again, cancelled, or not plain", () => {
    expect(offeredTimes(state(view(), { reading: new Map([[1, "messages"]]) }), 1, NOW)).toEqual([]);
    expect(offeredTimes(state(view({ kind: "saved", unsure: true, event: event() })), 1, NOW)).toEqual([]);
    expect(offeredTimes(state(view({ kind: "cancelled", options: [], event: event() })), 1, NOW)).toEqual([]);
  });
});

describe("what the line says (plan 511)", () => {
  it("a free time is added first; a busy one is answered first, and says what's there", () => {
    expect(line(view(), [[THU, { kind: "free" }]])).toMatchObject({ rows: [{ when: "Thu, Oct 29, 3:00 PM", status: "You’re free", inTheWay: false }], actions: ["add", "suggest"] });
    expect(line(view(), [[THU, busy(hit(THU - HOUR, THU + HOUR))]])).toMatchObject({ rows: [{ status: "Overlaps Standup", inTheWay: true }], actions: ["suggest", "add"] });
    expect(line(view(), [[THU, busy(hit(THU, THU + HOUR))]])!.rows[0]!.status).toBe("Same time as Standup");
    expect(line(view(), [[THU, busy(hit(THU, THU + HOUR), 3)]])!.rows[0]!.status).toBe("Overlaps Standup and 2 more");
  });

  it("claims nothing when a calendar can't be read, or hasn't been yet", () => {
    expect(line(view(), [[THU, { kind: "unknown" }]])!.rows[0]!.status).toBeNull();
    expect(schedulingLine({ view: view(), fits: null }, NOW)!.rows[0]).toMatchObject({ status: null, inTheWay: false });
  });

  it("says the mail's own length, another zone, and a whole afternoon as one", () => {
    expect(line(view({ options: [option(THU, { endMs: THU + HOUR, zone: "Europe/London" })] }))!.rows[0]).toMatchObject({ when: "Thu, Oct 29, 3:00 – 4:00 PM", elsewhere: expect.stringMatching(/ (?:GMT|BST)$/) });
    const afternoon = option(THU, { endMs: THU + 2 * HOUR, window: true });
    expect(line(view({ options: [afternoon] }), [[THU, busy(hit(THU, THU + HOUR))]])).toMatchObject({ rows: [{ when: "Thu, Oct 29, between 3:00 PM and 5:00 PM", status: null }], actions: ["suggest"] });
  });

  it("of several times, each has its state and one Suggest is for all; those past are gone", () => {
    const v = view({ options: [option(NOW - HOUR), option(THU), option(FRI)] });
    expect(line(v, [[THU, { kind: "free" }], [FRI, busy(hit(FRI, FRI + HOUR))]])).toMatchObject({ rows: [{ status: "You’re free" }, { status: "Same time as Standup" }], actions: ["suggest"] });
    expect(line(view({ options: [option(NOW - HOUR)] }))).toBeNull();
  });

  it("a settled time is only added, and mail no one reads isn't answered", () => {
    expect(line(view({ kind: "agreed", answered: true }), [[THU, { kind: "free" }]])!.actions).toEqual(["add"]);
    expect(line(view({ kind: "agreed", answered: true }), [[THU, busy(hit(THU, THU + HOUR))]])!.actions).toEqual(["suggest", "add"]);
    expect(line(view({ kind: "agreed", person: null }), [[THU, busy(hit(THU, THU + HOUR))]])!.actions).toEqual(["add"]);
  });

  it("a saved one offers the reply it still needs; a change and a cancellation open what isn't plain", () => {
    expect(line(view({ kind: "saved", options: [], event: event() }))).toMatchObject({ lead: "In your calendar", rows: [{ when: "Thu, Oct 29, 3:00 – 4:00 PM" }], actions: ["reply", "open"] });
    expect(line(view({ kind: "saved", options: [], answered: true, event: event() }))!.actions).toEqual(["open"]);
    expect(line(view({ kind: "moved", options: [option(FRI)], event: event() }), [[FRI, { kind: "free" }]])).toMatchObject({ note: "was Thu, 3:00 PM", actions: ["update", "suggest"] });
    expect(line(view({ kind: "moved", options: [option(FRI)], event: event({ plain: false }) }))!.actions).toEqual(["open", "suggest"]);
    expect(line(view({ kind: "cancelled", options: [], event: event() }))).toMatchObject({ lead: "Cancelled", note: event().title, actions: ["remove"] });
    expect(line(view({ kind: "cancelled", options: [], event: event({ plain: false }) }))!.actions).toEqual(["open"]);
  });

  it("something that lasts the day is said, and isn't in the way", () => {
    const holiday: Fit = { kind: "allDay", event: hit(THU, THU + HOUR, { title: "Off-site week", allDay: true }) };
    expect(line(view(), [[THU, holiday]])).toMatchObject({ rows: [{ status: "Off-site week, all day", inTheWay: false }], actions: ["add", "suggest"] });
  });

  it("says a saved one may have changed when the mail doesn't plainly say how", () => {
    expect(line(view({ kind: "saved", options: [], unsure: true, event: event() }))).toMatchObject({ lead: "This may have changed", note: "still in your calendar", actions: ["open"] });
  });

  it("a change to one of several times has Update on each, and none on an event a press may not change", () => {
    const several = view({ kind: "moved", options: [option(THU + HOUR), option(FRI)], event: event() });
    expect(line(several)).toMatchObject({ each: "update", note: null, actions: ["suggest"] });
    expect(line({ ...several, event: event({ plain: false }) })).toMatchObject({ each: null, actions: ["open", "suggest"] });
    expect(line(view({ options: [option(THU), option(FRI)] }))!.each).toBe("add");
    expect(line(view())!.each).toBeNull();
  });

  it("words that read two ways are quoted for the user to check (plan 514)", () => {
    expect(line(view({ doubt: "Could we meet Friday at 4?" }), [[THU, { kind: "free" }]])).toMatchObject({ lead: "Check the time", quote: "Could we meet Friday at 4?", actions: ["add", "suggest"] });
    expect(line(view())!.quote).toBeNull();
  });

  it("an event already there at that time that looks like this one is opened, never answered or moved (plan 514)", () => {
    const dinner = hit(THU, THU + 2 * HOUR, { eventId: 44, title: "Dinner with Ana" });
    expect(line(view({ title: "Friday" }), [[THU, busy(dinner)]])).toMatchObject({ rows: [{ status: "Already in your calendar as Dinner with Ana", inTheWay: false, opens: { id: 44, startMs: THU } }], actions: ["open"], opens: { id: 44, startMs: THU } });
    // another time, or another thing, is in the way as before
    expect(line(view({ title: "Friday" }), [[THU, busy({ ...dinner, title: "Standup" })]])).toMatchObject({ rows: [{ inTheWay: true }], actions: ["suggest", "add"], opens: null });
    expect(line(view({ title: "Friday" }), [[THU, busy({ ...dinner, startMs: THU - HOUR })]])!.rows[0]!.inTheWay).toBe(true);
  });

  it("the event already there is found among others in the way, by its title or place; one only, never one declined (plan 516)", () => {
    const climbing = hit(THU - HOUR, THU + HOUR, { eventId: 43, title: "Climbing gym" });
    const dinner = hit(THU, THU + 2 * HOUR, { eventId: 44, title: "Dinner with Ana", location: "Oliva" });
    // Sofia's "Cena de hoy en Oliva" from Ana, and Dev's reservation that names only the restaurant
    expect(line(view({ title: "Cena de hoy en Oliva" }), [[THU, busy(climbing, 2, [dinner])]])).toMatchObject({ rows: [{ status: "Already in your calendar as Dinner with Ana", inTheWay: false }], actions: ["open"], opens: { id: 44 } });
    expect(line(view({ title: "Your reservation at Oliva is confirmed", person: null }), [[THU, busy(climbing, 2, [dinner])]])!.rows[0]!.status).toBe("Already in your calendar as Dinner with Ana");
    expect(line(view({ title: "Reminder: Your dentist appointment tomorrow", person: null }), [[THU, busy(hit(THU, THU + HOUR, { title: "Dentist" }))]])!.rows[0]!.inTheWay).toBe(false);
    // words every such mail has, days and months, tell nothing
    const friday = hit(THU, THU + HOUR, { title: "Friday standup", location: "Office" });
    expect(line(view({ title: "Dinner Friday at the office?", person: null }), [[THU, busy(friday)]])!.rows[0]!.inTheWay).toBe(true);
    expect(line(view({ title: "Appointment confirmed", person: null }), [[THU, busy(hit(THU, THU + HOUR, { title: "Doctor appointment" }))]])!.rows[0]!.inTheWay).toBe(true);
    // two that both look like it, or one the user declined: in the way, as before
    expect(line(view({ title: "Cena de hoy en Oliva" }), [[THU, busy(dinner, 2, [{ ...dinner, eventId: 45 }])]])!.rows[0]!.inTheWay).toBe(true);
    expect(line(view({ title: "Cena de hoy en Oliva" }), [[THU, busy({ ...dinner, myAnswer: "declined" })]])!.rows[0]!.inTheWay).toBe(true);
  });

  it("by the name a booking is under, one event only (plan 523)", () => {
    const lunch = hit(THU, THU + HOUR, { eventId: 44, title: "Lunch: Mr. Hale / Dr. Brandt" });
    const booking = view({ title: "Your reservation at Contramar", person: null, name: "Brandt" });
    expect(line(booking, [[THU, busy(lunch)]])).toMatchObject({ rows: [{ status: "Already in your calendar as Lunch: Mr. Hale / Dr. Brandt", opens: { id: 44 } }], actions: ["open"] });
    // the whole last name, or nothing (Astra's review)
    expect(line({ ...booking, name: "Smith-Jones" }, [[THU, busy({ ...lunch, title: "Call with Bob Smith" })]])!.rows[0]).toMatchObject({ inTheWay: true });
    expect(line({ ...booking, name: "Smith-Jones" }, [[THU, busy({ ...lunch, title: "Lunch: Ms. Smith-Jones" })]])!.rows[0]).toMatchObject({ inTheWay: false });
    expect(line({ ...booking, name: null }, [[THU, busy(lunch)]])!.rows[0]).toMatchObject({ inTheWay: true, opens: null });
    expect(line(booking, [[THU, busy(lunch, 2, [{ ...lunch, eventId: 45 }])]])!.rows[0]).toMatchObject({ inTheWay: true, opens: null });
  });

  it("of several times, each one already there opens its own event, and the others are added (plan 523)", () => {
    const dinner = hit(THU, THU + HOUR, { eventId: 44, title: "Dinner with Ana" }), brunch = hit(FRI, FRI + HOUR, { eventId: 45, title: "Brunch with Ana" });
    const SAT = FRI + 24 * HOUR;
    expect(line(view({ title: "Food?", options: [option(THU), option(FRI), option(SAT)] }), [[THU, busy(dinner)], [FRI, busy(brunch)], [SAT, { kind: "free" }]])).toMatchObject({
      rows: [{ opens: { id: 44, startMs: THU } }, { opens: { id: 45, startMs: FRI } }, { opens: null }],
      each: "add", actions: ["suggest"], opens: null,
    });
  });

  it("by the person alone, untitled by its place; never by a room, a building or May (Astra's review)", () => {
    expect(line(view({ title: "Catching up" }), [[THU, busy(hit(THU, THU + HOUR, { title: "Lunch with Ana" }))]])!.rows[0]!.inTheWay).toBe(false);
    expect(line(view({ title: "Tonight at Oliva!" }), [[THU, busy(hit(THU, THU + HOUR, { title: "", location: "Oliva" }))]])!.rows[0]!.status).toBe("Already in your calendar as Untitled event");
    expect(line(view({ title: "Interview", place: "Conference Room A", person: null }), [[THU, busy(hit(THU, THU + HOUR, { title: "Budget review", location: "Conference Room B" }))]])!.rows[0]!.inTheWay).toBe(true);
    expect(line(view({ title: "May planning", person: null }), [[THU, busy(hit(THU, THU + HOUR, { title: "May concert" }))]])!.rows[0]!.inTheWay).toBe(true);
  });

  it("times to offer are in the email's language, with their zone as people say it", async () => {
    const slots = [{ startMs: Date.UTC(2026, 9, 29, 21), endMs: Date.UTC(2026, 9, 29, 22) }];
    expect((await timesText(slots, "America/Mexico_City", "en")).split("\n").at(-1)).toBe("(Mexico City time)");
    expect((await timesText(slots, "America/Mexico_City", "es")).replace(/[\u2009\u202f]/g, " ")).toMatch(/^jue, 29 oct, 15:00\s?[–-]\s?16:00\n\(hora de Ciudad de México\)$/);
  });

  it("the yes is in the email's language and on its clock", async () => {
    expect(await yesText(view(), option(THU))).toBe("Thursday, October 29 at 3:00 PM works for me.");
    expect(await yesText(view({ language: "es" }), option(THU))).toMatch(/^Me va bien el jueves 29 de octubre a las 15:00\.$/);
    expect(await yesText(view(), { startMs: Date.UTC(2026, 9, 29, 20), zone: "America/Los_Angeles" })).toBe("Thursday, October 29 at 1:00 PM PDT works for me.");
    expect(await yesText(view(), { startMs: Date.UTC(2026, 9, 29, 15), zone: "Europe/London" })).toBe("Thursday, October 29 at 3:00 PM GMT works for me.");
    expect(await yesText(view(), { startMs: Date.UTC(2026, 9, 29, 15), zone: "America/Bogota" })).toBe("Thursday, October 29 at 10:00 AM Bogota time works for me.");
  });
});

const cal = (id: number, accountId: number, over: Partial<CalendarInfo> = {}): CalendarInfo => ({ id, accountId, source: "local", name: `Calendar ${id}`, color: null, visible: true, primary: false, writable: true, ...over });

function setup(o: { view?: SchedulingView | null; calendars?: CalendarInfo[]; hits?: CalendarInstance[]; ai?: boolean; dwellMs?: number } = {}) {
  let shown: SchedulingState = NO_SCHEDULING;
  const w = { view: o.view === undefined ? view() : o.view, calendars: o.calendars ?? [cal(1, 7, { primary: true }), cal(2, 7)], hits: o.hits ?? [], unclear: false, read: null as SchedulingView | null };
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const listeners = new Map<string, () => void>();
  const said: { text: string; undo: () => Promise<void> }[] = [], errors: string[] = [], picked: NewScheduled[] = [];
  /** what each state published says of conversation 1's reading */
  const trail: (string | undefined)[] = [];
  let gate: Promise<void> | null = null;
  const gates: Record<string, Promise<unknown> | undefined> = {};
  const answers: Record<string, () => unknown> = {
    "scheduling.read": () => (calls.at(-1)!.params.ai ? { accountId: 7, view: w.read, unclear: false } : { accountId: 7, view: w.unclear ? null : w.view, unclear: w.unclear }),
    "calendar.state": () => ({ enabled: true, calendars: w.calendars, connections: [], revision: 1 }),
    "calendar.range": () => w.hits,
    "calendar.save": () => ({ event: {}, undo: "token", occurrenceKey: null }),
    "calendar.delete": () => ({ undo: "token" }),
    "calendar.undo": () => true,
    "calendar.event": () => ({ id: 5, calendarId: 1, title: "Design review", start: { kind: "zoned", local: "2026-10-29T15:00", zone: ZONE }, end: { kind: "zoned", local: "2026-10-29T16:00", zone: ZONE }, allDay: false, repeat: null, rrule: null, seriesId: null, attendees: [], alerts: [10], busy: true, location: null, notes: "Bring the deck", writable: true, canInvite: false }),
  };
  const engine = scheduling({
    rpc: {
      call: async (method: string, params: Record<string, unknown>) => {
        calls.push({ method, params });
        if (method === "calendar.save") await gate;
        await gates[method];
        return answers[method]!();
      },
      on: (name: string, f: () => void) => (listeners.set(name, f), () => listeners.delete(name)),
    } as never,
    state: { get: () => shown, set: (next) => void ((shown = next), trail.push(next.reading.get(1))) },
    zone: () => ZONE,
    weekStartsOn: () => 1,
    scope: () => undefined,
    said: (text, undo) => said.push({ text, undo }),
    error: (text) => errors.push(text),
    pick: (draft) => picked.push(draft),
    ai: () => o.ai ?? false,
    dwellMs: o.dwellMs ?? 0,
  });
  const settled = (ms = 0) => new Promise((r) => setTimeout(r, ms));
  return { engine, w, calls, said, errors, picked, listeners, settled, answers, trail, shown: () => shown, hold: (p: Promise<void> | null) => (gate = p), holdOn: (method: string, p: Promise<unknown> | undefined) => (gates[method] = p), count: (m: string) => calls.filter((c) => c.method === m).length, seen: () => shown.byThread.get(1)!.view };
}

describe("the engine (plan 511)", () => {
  it("reads a conversation once it shows, its calendars in one read, and again when they change while it's on screen", async () => {
    const t = setup({ view: view({ options: [option(THU), option(FRI)] }), hits: [hit(FRI, FRI + HOUR)] });
    const release = t.engine.watch(1);
    await t.settled();
    expect(t.count("calendar.range")).toBe(1);
    expect(t.shown().byThread.get(1)!.fits).toEqual(new Map([[THU, { kind: "free" }], [FRI, expect.objectContaining({ kind: "busy" })]]));
    t.w.hits = [];
    t.listeners.get("calendar")!();
    await t.settled();
    expect(t.shown().byThread.get(1)!.fits!.get(FRI)).toEqual({ kind: "free" });
    release();
    t.listeners.get("calendar")!();
    await t.settled();
    expect(t.count("scheduling.read")).toBe(2);
  });

  it("a press means what's shown, never what's still being read (Astra's review)", async () => {
    const t = setup({ view: view({ kind: "cancelled", options: [], event: event({ id: 51 }) }) });
    t.engine.watch(1);
    await t.settled();
    // it became another event's change, and its calendars are still being read: the line still says 51 is called off
    let answer!: () => void;
    const range = new Promise((r) => (answer = () => r([])));
    t.answers["calendar.range"] = () => range;
    t.w.view = view({ kind: "moved", options: [option(FRI)], event: event({ id: 77 }) });
    t.engine.refresh();
    await t.settled();
    expect(t.shown().byThread.get(1)!.view.event!.id).toBe(51);
    const pressed = t.engine.remove(1, t.seen());
    await t.settled();
    answer();
    await pressed;
    expect(t.count("calendar.delete")).toBe(0);
    expect(t.errors).toEqual(["This event has changed. Check the calendar and try again."]);
    expect(t.shown().byThread.get(1)!.view.event!.id).toBe(77);
  });

  it("opened again after it was saved elsewhere, an old Add adds nothing (Astra's review)", async () => {
    const t = setup();
    t.engine.watch(1)();
    await t.settled();
    t.w.view = view({ kind: "saved", options: [], event: event() });
    t.engine.watch(1);
    // while it's read again a press takes nothing (plan 515), and once it's read the old Add is not what shows
    const old = t.seen();
    await t.engine.add(1, old, option(THU));
    await t.settled();
    expect(t.shown().byThread.get(1)!.view.kind).toBe("saved");
    await t.engine.add(1, old, option(THU));
    expect(t.count("calendar.save")).toBe(0);
  });

  it("a calendar that can't be read any more takes back \"You're free\" (Astra's review)", async () => {
    const t = setup();
    t.engine.watch(1);
    await t.settled();
    expect(t.shown().byThread.get(1)!.fits!.get(THU)).toEqual({ kind: "free" });
    t.answers["calendar.range"] = () => { throw new Error("gone"); };
    t.engine.refresh();
    await t.settled();
    expect(t.shown().byThread.get(1)).toMatchObject({ view: { kind: "proposed" }, fits: null });
  });

  it("a change is free only if the whole event is: its own length, not the app's (Astra's review)", async () => {
    const t = setup({ view: view({ kind: "moved", options: [option(FRI)], event: event() }), hits: [hit(FRI + 0.75 * HOUR, FRI + 2 * HOUR)] });
    t.engine.watch(1);
    await t.settled();
    expect(t.shown().byThread.get(1)!.fits!.get(FRI)).toMatchObject({ kind: "busy" });
  });

  it("nothing arranged reads no calendar, and the line goes when a later read finds none", async () => {
    const t = setup();
    t.engine.watch(1);
    await t.settled();
    expect(t.shown().byThread.has(1)).toBe(true);
    t.w.view = null;
    t.engine.refresh();
    await t.settled();
    expect(t.shown().byThread.has(1)).toBe(false);
    expect(t.count("calendar.range")).toBe(1);
  });

  it("adds to the account's main calendar once, however often it's pressed, with an exact Undo", async () => {
    const t = setup({ view: view({ meetingUrl: "https://meet.google.com/abc-defg-hij" }) });
    t.engine.watch(1);
    await t.settled();
    let open!: () => void;
    t.hold(new Promise((r) => (open = r)));
    const first = t.engine.add(1, t.seen(), option(THU));
    const second = t.engine.add(1, t.seen(), option(THU));
    await t.settled();
    expect(t.shown().busy.has(1)).toBe(true);
    open();
    await Promise.all([first, second]);
    expect(t.count("calendar.save")).toBe(1);
    const draft = t.calls.find((c) => c.method === "calendar.save")!.params.draft as CalendarEventDraft;
    expect(draft).toMatchObject({ calendarId: 1, title: "Design review", sourceMessageId: 11, meetingUrl: "https://meet.google.com/abc-defg-hij", allDay: false, start: { kind: "zoned", local: "2026-10-29T15:00" }, end: { kind: "zoned", local: "2026-10-29T15:30" } });
    expect(t.said[0]!.text).toBe("Added “Design review” to Calendar 1");
    await t.said[0]!.undo();
    expect(t.calls.at(-1)).toMatchObject({ method: "calendar.undo", params: { token: "token" } });
    expect(t.shown().busy.size).toBe(0);
  });

  it("asks where it goes when the account has no one calendar for it", async () => {
    const t = setup({ view: view({ place: "Cafe Nube" }), calendars: [cal(1, 7), cal(2, 7), cal(3, 9, { primary: true })] });
    t.engine.watch(1);
    await t.settled();
    await t.engine.add(1, t.seen(), option(THU, { endMs: THU + HOUR }));
    expect(t.count("calendar.save")).toBe(0);
    expect(t.picked).toEqual([{ accountId: 7, title: "Design review", meetingUrl: null, location: "Cafe Nube", sourceMessageId: 11, span: { startMs: THU, endMs: THU + HOUR } }]);
    expect(calendarFor([cal(1, 7, { writable: false }), cal(2, 7)], 7)?.id).toBe(2);
  });

  it("moves the event keeping its length and everything else, and refuses one that isn't plain any more", async () => {
    const t = setup({ view: view({ kind: "moved", messageId: 12, sourceMessageId: 12, options: [option(FRI)], event: event() }) });
    t.engine.watch(1);
    await t.settled();
    await t.engine.update(1, t.seen(), option(FRI));
    // set from the message that moved it: read again, the move is done (Astra's review)
    expect(t.calls.find((c) => c.method === "calendar.save")!.params).toMatchObject({ id: 5, draft: { notes: "Bring the deck", alerts: [10], start: { local: "2026-10-30T10:00" }, end: { local: "2026-10-30T11:00" }, sourceMessageId: 12 } });
    expect(t.said[0]!.text).toBe("Moved “Design review” to Fri, Oct 30, 10:00 AM");
    const plain = t.answers["calendar.event"]!;
    t.answers["calendar.event"] = () => ({ ...(plain() as object), attendees: [{ email: "bo@example.org" }] });
    await t.engine.update(1, t.seen(), option(FRI));
    await t.engine.remove(1, t.seen());
    expect(t.count("calendar.save") + t.count("calendar.delete")).toBe(1);
    expect(t.errors).toHaveLength(2);
    t.answers["calendar.event"] = plain;
    await t.engine.remove(1, t.seen());
    expect(t.count("calendar.delete")).toBe(1);
  });
});

describe("an email the rules can't settle (plan 514)", () => {
  const read = view({ kind: "agreed", options: [option(THU, { endMs: THU + HOUR })], doubt: "Thu at 3ish" });
  const ai = (t: ReturnType<typeof setup>) => t.calls.filter((c) => c.method === "scheduling.read" && c.params.ai).length;

  it("shows nothing until the account's AI has read it, a moment after it shows", async () => {
    const t = setup({ ai: true });
    t.w.unclear = true;
    t.w.read = read;
    t.engine.watch(1);
    await t.settled();
    expect(t.shown().byThread.has(1)).toBe(false);
    await t.settled(10);
    expect(t.shown().byThread.get(1)?.view).toEqual(read);
    expect(ai(t)).toBe(1);
    // its presses read again as the line would be, the AI's reading included (plan 515): the backend's kept one answers
    await t.engine.add(1, t.seen(), read.options[0]!);
    const saved = t.calls.findIndex((c) => c.method === "calendar.save");
    expect(t.calls.slice(0, saved).filter((c) => c.method === "scheduling.read" && c.params.ai)).toHaveLength(2);
    expect(t.count("calendar.save")).toBe(1);
  });

  it("asks nothing when it's passed over, or when AI isn't offered for the account", async () => {
    const t = setup({ ai: true, dwellMs: 30 });
    t.w.unclear = true;
    t.engine.watch(1)();
    await t.settled(60);
    const off = setup({ ai: false });
    off.w.unclear = true;
    off.engine.watch(1);
    await off.settled();
    expect([ai(t), ai(off)]).toEqual([0, 0]);
    expect(off.shown().byThread.has(1)).toBe(false);
  });

  it("a press on a line that's been read otherwise since does nothing; a time put right goes in as put (Astra's critique)", async () => {
    const t = setup();
    t.engine.watch(1);
    await t.settled();
    const before = t.seen();
    t.w.view = read;
    t.engine.refresh();
    await t.settled();
    await t.engine.add(1, before, before.options[0]!);
    expect(t.count("calendar.save")).toBe(0);
    expect(t.errors).toHaveLength(1);
    const london = Date.UTC(2026, 9, 29, 16);
    await t.engine.add(1, t.seen(), read.options[0]!, { span: { startMs: london, endMs: london + 2 * HOUR }, zone: "Europe/London" });
    expect(t.calls.find((c) => c.method === "calendar.save")!.params.draft).toMatchObject({ start: { kind: "zoned", local: "2026-10-29T16:00", zone: "Europe/London" }, end: { local: "2026-10-29T18:00" } });
  });
});

describe("a line whose conversation changed under it (plan 515)", () => {
  const later = view({ messageId: 12, sourceMessageId: 12, kind: "agreed", options: [option(FRI)] });
  const gated = () => {
    let open!: () => void;
    return { promise: new Promise<void>((r) => (open = r)), open: () => open() };
  };

  it("takes no press from the moment a message comes until it's read again, and then shows what the newest one says", async () => {
    const t = setup();
    t.engine.watch(1, "a")();
    t.engine.watch(1, "a");
    await t.settled();
    expect(t.shown().reading.size).toBe(0);
    const before = t.seen();
    // a reply comes: the line is held before the rules have even answered
    const read = gated();
    t.holdOn("scheduling.read", read.promise);
    t.engine.watch(1, "ab");
    expect(t.shown().reading.get(1)).toBe("messages");
    expect(t.shown().byThread.get(1)!.view).toEqual(before);
    await t.engine.add(1, before, before.options[0]!);
    expect(t.count("calendar.save")).toBe(0);
    t.w.view = later;
    t.holdOn("scheduling.read", undefined);
    read.open();
    await t.settled();
    expect(t.shown().reading.size).toBe(0);
    expect(t.seen()).toEqual(later);
  });

  it("says it's reading while the AI reads a newer message, and lets go however that ends", async () => {
    const t = setup({ ai: true, dwellMs: 10 });
    t.engine.watch(1, "a");
    await t.settled();
    t.w.unclear = true;
    t.w.read = later;
    t.engine.watch(1, "ab");
    await t.settled(2);
    expect(t.shown().reading.get(1)).toBe("ai");
    await t.settled(20);
    expect(t.shown().reading.size).toBe(0);
    expect(t.seen()).toEqual(later);
    // a model that fails, and a conversation left while it waits: nothing stays held
    t.answers["scheduling.read"] = () => {
      if (t.calls.at(-1)!.params.ai) throw new Error("down");
      return { accountId: 7, view: later, unclear: true };
    };
    t.engine.watch(1, "abc");
    await t.settled(20);
    expect(t.shown().reading.size).toBe(0);
    const release = t.engine.watch(1, "abcd");
    await t.settled(1);
    release();
    await t.settled(20);
    expect(t.shown().reading.size).toBe(0);
  });

  it("says so of a first email too, before it has a line, and until it's read, whatever is found (plan 523)", async () => {
    for (const read of [later, null]) {
      const t = setup({ ai: true, dwellMs: 10 });
      t.w.view = null;
      t.w.unclear = true;
      t.w.read = read;
      t.engine.watch(1, "a");
      await t.settled(2);
      // at once: the moment before its AI is asked is a wait too
      expect([t.shown().reading.get(1), t.shown().byThread.has(1)]).toEqual(["ai", false]);
      // the calendars change meanwhile: it says the same thing all along (Astra's critique)
      t.trail.length = 0;
      t.engine.refresh();
      await t.settled(2);
      expect(new Set(t.trail)).toEqual(new Set(["ai"]));
      await t.settled(20);
      expect([t.shown().reading.size, t.shown().byThread.has(1)]).toEqual([0, read !== null]);
    }
  });

  it("a message that comes while a press is on its way writes nothing (Astra's critique)", async () => {
    const t = setup();
    t.engine.watch(1, "a");
    await t.settled();
    const state = gated();
    t.holdOn("calendar.state", state.promise);
    const pressed = t.engine.add(1, t.seen(), t.seen().options[0]!);
    await t.settled();
    t.engine.watch(1, "ab");
    t.holdOn("calendar.state", undefined);
    state.open();
    await pressed;
    expect(t.count("calendar.save")).toBe(0);
    expect(t.errors).toHaveLength(1);
  });

  it("mail that comes stops a press on its way before the reader has fetched it (Astra's review)", async () => {
    const t = setup();
    t.engine.watch(1, "a");
    await t.settled();
    const state = gated();
    t.holdOn("calendar.state", state.promise);
    const pressed = t.engine.add(1, t.seen(), t.seen().options[0]!);
    await t.settled();
    // the conversation's key hasn't changed yet: only the backend's word that mail came
    (t.listeners.get("changed") as (p: unknown) => void)({ threadIds: [1], views: false, arrived: [1] });
    expect(t.shown().reading.get(1)).toBe("messages");
    t.holdOn("calendar.state", undefined);
    state.open();
    await pressed;
    expect(t.count("calendar.save")).toBe(0);
    expect(t.errors).toHaveLength(1);
    // mail that only changed (read, moved) holds nothing
    (t.listeners.get("changed") as (p: unknown) => void)({ threadIds: [1], views: false });
    expect(t.shown().reading.size).toBe(0);
  });

  it("a read that a newer one passed lets go of nothing: the newest's end does (Astra's review)", async () => {
    for (const newestFirst of [false, true]) {
      const t = setup();
      t.engine.watch(1, "a");
      await t.settled();
      const reads = [gated(), gated()];
      let n = 0;
      t.answers["scheduling.read"] = () => reads[n++]!.promise.then(() => ({ accountId: 7, view: later, unclear: false }));
      t.engine.watch(1, "ab");
      t.engine.refresh();
      // the message's read, then a calendar's that passed it
      reads[newestFirst ? 1 : 0]!.open();
      await t.settled();
      expect(t.shown().reading.size).toBe(newestFirst ? 0 : 1);
      reads[newestFirst ? 0 : 1]!.open();
      await t.settled();
      expect(t.shown().reading.size).toBe(0);
      expect(t.seen()).toEqual(later);
    }
  });

  it("a press is checked against the newest reading, the AI's included", async () => {
    const t = setup({ ai: true });
    t.engine.watch(1, "a");
    await t.settled();
    const before = t.seen();
    // the AI reads the reply otherwise than the line still says
    t.w.read = later;
    t.answers["scheduling.read"] = () => (t.calls.at(-1)!.params.ai ? { accountId: 7, view: later, unclear: false } : { accountId: 7, view: before, unclear: true });
    await t.engine.add(1, before, before.options[0]!);
    expect(t.count("calendar.save")).toBe(0);
    expect(t.errors).toEqual(["This event has changed. Check the calendar and try again."]);
  });
});

describe("a draft that names a time that's taken (plan 511)", () => {
  const spans = [{ startMs: THU, endMs: THU + HOUR }, { startMs: FRI, endMs: FRI + HOUR }];
  const rpc = (hits: CalendarInstance[], linked: number | null) => {
    const asked: string[] = [];
    const call = async (method: string) => {
      asked.push(method);
      if (method === "calendar.state") return { enabled: true, calendars: [cal(1, 7)], connections: [], revision: 1 };
      return method === "calendar.range" ? hits : { accountId: 7, unclear: false, view: linked && view({ kind: "saved", event: event({ id: linked }) }) };
    };
    return { asked, rpc: { call, on: () => () => {} } as never };
  };
  const ask = (r: ReturnType<typeof rpc>, threadId: number | null = 1) => draftClash(r.rpc, { now: NOW, zone: ZONE, spans, threadId });

  it("says which, with what's in the way; nothing when they're free, and nothing more is read", async () => {
    expect(await ask(rpc([hit(FRI, FRI + HOUR)], null))).toEqual({ kind: "clash", times: [{ ...spans[1], title: "Standup" }] });
    const free = rpc([], null);
    expect(await ask(free)).toBeNull();
    expect(free.asked).toEqual(["calendar.state", "calendar.range"]);
  });

  it("the event made from this very conversation isn't in its way", async () => {
    expect(await ask(rpc([hit(THU, THU + HOUR)], 90))).toBeNull();
    expect(await ask(rpc([hit(THU, THU + HOUR), hit(THU, THU + HOUR, { eventId: 91, title: "Dentist" })], 90))).toMatchObject({ times: [{ title: "Dentist" }] });
    // a new message is no conversation's yet
    expect(await ask(rpc([hit(THU, THU + HOUR)], 90), null)).toMatchObject({ times: [{ title: "Standup" }] });
  });

  it("the event already there that is this meeting isn't in its way either; what else is, is named (plan 516)", async () => {
    const dinner = hit(THU, THU + HOUR, { eventId: 44, title: "Dinner with Ana", location: "Oliva" });
    const unlinked = (hits: CalendarInstance[], v: SchedulingView) => {
      const r = rpc(hits, null);
      const call = (r.rpc as { call: (m: string) => Promise<unknown> }).call;
      return { ...r, rpc: { call: async (m: string) => (m === "scheduling.read" ? (r.asked.push(m), { accountId: 7, unclear: false, view: v }) : call(m)), on: () => () => {} } as never };
    };
    const cena = view({ title: "Cena de hoy en Oliva" });
    expect(await ask(unlinked([dinner], cena))).toBeNull();
    expect(await ask(unlinked([dinner, hit(THU, THU + HOUR, { eventId: 91, title: "Dentist" })], cena))).toMatchObject({ times: [{ title: "Dentist" }] });
    // another meeting at that time is in the way
    expect(await ask(unlinked([dinner], view({ title: "Quarterly numbers", person: null })))).toMatchObject({ times: [{ title: "Dinner with Ana" }] });
    // a booking's name alone is enough to open it, and too little to stay silent for (plan 523)
    expect(await ask(unlinked([hit(THU, THU + HOUR, { title: "Lunch: Dr. Brandt" })], view({ title: "Your reservation", person: null, name: "Brandt" })))).toMatchObject({ times: [{ title: "Lunch: Dr. Brandt" }] });
    // one calendar read: what's left is from what was read (Astra's review)
    const once = unlinked([dinner, hit(THU, THU + HOUR, { eventId: 91, title: "Dentist" })], cena);
    await ask(once);
    expect(once.asked).toEqual(["calendar.state", "calendar.range", "scheduling.read"]);
  });

  it("a window with something in it is named as a window; a free one isn't (plan 517)", async () => {
    const afternoon = { startMs: THU - 2 * HOUR, endMs: THU + 2 * HOUR, window: true as const };
    expect(await draftClash(rpc([hit(THU, THU + HOUR)], null).rpc, { now: NOW, zone: ZONE, spans: [afternoon], threadId: null })).toEqual({ kind: "clash", times: [{ ...afternoon, title: "Standup" }] });
    expect(await draftClash(rpc([hit(THU + 3 * HOUR, THU + 4 * HOUR)], null).rpc, { now: NOW, zone: ZONE, spans: [afternoon], threadId: null })).toBeNull();
    // the event already there that is the mail's offered time stays in the way of a window that starts with it (Astra's critique)
    const dinner = hit(THU - 2 * HOUR, THU, { eventId: 44, title: "Dinner with Ana" });
    const r = rpc([dinner], null);
    const call = (r.rpc as { call: (m: string) => Promise<unknown> }).call;
    const offered = { call: async (m: string) => (m === "scheduling.read" ? { accountId: 7, unclear: false, view: view({ title: "Dinner", options: [option(THU - 2 * HOUR)] }) } : call(m)), on: () => () => {} } as never;
    expect(await draftClash(offered, { now: NOW, zone: ZONE, spans: [afternoon], threadId: 1 })).toMatchObject({ times: [{ title: "Dinner with Ana", window: true }] });
  });

  it("only at a time the mail offered: another time the draft proposes is warned of, whatever it's called (Astra's review)", async () => {
    const review = hit(FRI, FRI + HOUR, { eventId: 44, title: "Design review" });
    const r = rpc([review], null);
    const call = (r.rpc as { call: (m: string) => Promise<unknown> }).call;
    const thursday = view({ options: [option(THU)] });
    const asked = { call: async (m: string) => (m === "scheduling.read" ? { accountId: 7, unclear: false, view: thursday } : call(m)), on: () => () => {} } as never;
    expect(await draftClash(asked, { now: NOW, zone: ZONE, spans: [spans[1]!], threadId: 1 })).toMatchObject({ times: [{ title: "Design review" }] });
  });
});

describe("early reads of mail just arrived (plan 519)", () => {
  const arrive = (t: ReturnType<typeof setup>, arrived: number[]) => (t.listeners.get("changed") as (p: unknown) => void)({ threadIds: arrived, views: true, arrived });
  const early = (t: ReturnType<typeof setup>) => t.calls.filter((c) => c.method === "scheduling.read" && c.params.early).map((c) => c.params.threadId);

  it("while followed, reads a conversation no line shows, early, and shows nothing of it", async () => {
    const t = setup();
    const off = t.engine.follow();
    arrive(t, [3]);
    await t.settled();
    expect(t.calls).toEqual([{ method: "scheduling.read", params: { threadId: 3, zone: ZONE, weekStartsOn: 1, early: true } }]);
    expect(t.shown()).toBe(NO_SCHEDULING);
    off();
    arrive(t, [4]);
    await t.settled();
    expect(early(t)).toEqual([3]);
  });

  it("not followed, nothing; a conversation on screen is its line's to read", async () => {
    const t = setup();
    t.engine.watch(1, "a");
    await t.settled();
    arrive(t, [3]);
    await t.settled();
    expect(early(t)).toEqual([]);
    t.engine.follow();
    arrive(t, [1]);
    await t.settled();
    expect(early(t)).toEqual([]);
    expect(t.count("scheduling.read")).toBe(2);
  });

  it("one at a time, the newest four waiting, again for one that's being read, on past a refusal (Astra's review)", async () => {
    const t = setup();
    t.engine.follow();
    let running = 0;
    let most = 0;
    const holds: (() => void)[] = [];
    t.answers["scheduling.read"] = () => {
      most = Math.max(most, ++running);
      const id = t.calls.at(-1)!.params.threadId;
      return new Promise((resolve, reject) => holds.push(() => (running--, id === 14 ? reject(new Error("refused")) : resolve({ accountId: 7, view: null, unclear: false }))));
    };
    arrive(t, [10, 11, 12, 13, 14]);
    await t.settled();
    arrive(t, [11, 15, 16]);
    for (let i = 0; i < 6 && holds.length > i; i++) {
      await t.settled();
      holds[i]!();
      await t.settled();
    }
    // the first burst's newest four, 11 first; the second came while 11 was read, so it goes again, and the oldest waiting
    // (12, 13) make room; 14 refused, and the rest go on
    expect(early(t)).toEqual([11, 14, 11, 15, 16]);
    expect(most).toBe(1);
    arrive(t, [16]);
    await t.settled();
    holds.at(-1)!();
    await t.settled();
    expect(early(t)).toEqual([11, 14, 11, 15, 16, 16]);
  });

  it("one opened while it waits is its line's to read", async () => {
    const t = setup();
    t.engine.follow();
    let open!: () => void;
    t.holdOn("scheduling.read", new Promise<void>((r) => (open = r)));
    arrive(t, [3, 4]);
    await t.settled();
    t.engine.watch(4, "a");
    t.holdOn("scheduling.read", undefined);
    open();
    await t.settled();
    expect(early(t)).toEqual([3]);
    expect(t.calls.filter((c) => c.params.threadId === 4)).toHaveLength(1);
  });

  it("stopping empties what waits", async () => {
    const t = setup();
    t.engine.follow();
    let open!: () => void;
    t.holdOn("scheduling.read", new Promise<void>((r) => (open = r)));
    arrive(t, [3, 4]);
    await t.settled();
    t.engine.stop();
    open();
    await t.settled();
    expect(early(t)).toEqual([3]);
  });
});
