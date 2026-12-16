// @vitest-environment jsdom
/**
 * Plan 475: the inspector's saves (one after another, each for the opening it was asked in) and leaving it (Esc, ×).
 * The RPC client mocked (as notify.test.ts).
 */
import type { CalendarEventView, CalendarState } from "@terno/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.requestAnimationFrame = () => 0;
  return { handlers: {} as Record<string, (params: unknown) => Promise<unknown>>, saves: [] as { id?: number; title: string }[] };
});

vi.mock("~/rpc/connection", () => ({
  client: {
    call: (method: string, params: unknown) => fake.handlers[method]?.(params) ?? Promise.resolve([]),
    on: () => () => {},
    onAttach: () => () => {},
  },
}));

const { leaveEditing, newEvent, saveEditing, useCalendar, useEditing } = await import("./state");

const state = (writable = true): CalendarState => ({ enabled: true, revision: 1, calendars: [{ id: 1, accountId: null, source: "local", name: "Mine", color: null, visible: true, primary: true, writable }] });
const view = (id: number, title: string): CalendarEventView =>
  ({ id, calendarId: 1, title, location: null, notes: null, start: { kind: "zoned", local: "2027-03-01T09:00", zone: "UTC" }, end: { kind: "zoned", local: "2027-03-01T10:00", zone: "UTC" }, allDay: false, rrule: null, repeat: null, recurrenceId: "", alerts: [], busy: true }) as unknown as CalendarEventView;
const typed = (title: string) => useEditing.setState((s) => ({ editing: { ...s.editing!, draft: { ...s.editing!.draft, title } } }));

/** calendar.save answered by hand: each call waits until `answer()` lets the oldest go */
function heldSaves() {
  const waiting: (() => void)[] = [];
  let nextId = 5;
  fake.handlers["calendar.save"] = (p) => {
    const { id, draft } = p as { id?: number; draft: { title: string } };
    fake.saves.push({ id, title: draft.title });
    return new Promise((resolve) => waiting.push(() => resolve({ event: view(id ?? nextId++, draft.title), undo: "u", occurrenceKey: null })));
  };
  return {
    answer: async () => {
      await vi.waitFor(() => expect(waiting.length).toBeGreaterThan(0));
      waiting.shift()!();
      await new Promise((r) => setTimeout(r, 0));
    },
  };
}

beforeEach(() => {
  fake.saves = [];
  fake.handlers = { "calendar.state": async () => state() };
  useCalendar.setState({ state: state() });
  useEditing.setState({ editing: null, scopeAsk: null });
});

describe("the inspector's saves (plan 475)", () => {
  it("a save queued behind another is the opening it was asked in, on the id the first made, never the event opened since (Astra round 2 #3)", async () => {
    const held = heldSaves();
    await newEvent();
    typed("A");
    const first = saveEditing();
    typed("A, more");
    const second = saveEditing();
    // B opened while A's first save is out
    useEditing.setState({ editing: { event: view(99, "B"), occurrenceKey: null, recurring: false, draft: { ...useEditing.getState().editing!.draft, title: "B" }, fresh: false, session: 1e6 }, scopeAsk: null });
    await held.answer();
    await held.answer();
    await Promise.all([first, second]);
    expect(fake.saves).toEqual([{ id: undefined, title: "A" }, { id: 5, title: "A, more" }]);
    // B is as it was opened
    expect(useEditing.getState().editing).toMatchObject({ session: 1e6, draft: { title: "B" }, event: { id: 99 } });
  });

  it("Esc saves what was typed while its save was out before closing (Astra round 2 #4)", async () => {
    const held = heldSaves();
    useEditing.setState({ editing: { event: view(7, "Old"), occurrenceKey: null, recurring: false, draft: { ...(await draftOfView(view(7, "Old"))), title: "New" }, fresh: false, session: 2e6 }, scopeAsk: null });
    const leaving = leaveEditing();
    typed("Newer");
    await held.answer();
    expect(useEditing.getState().editing).not.toBeNull();
    await held.answer();
    await leaving;
    expect(fake.saves).toEqual([{ id: 7, title: "New" }, { id: 7, title: "Newer" }]);
    expect(useEditing.getState().editing).toBeNull();
  });

  it("a new event with nowhere to go leaves the open one as it was (Astra round 2 #5)", async () => {
    useEditing.setState({ editing: { event: view(7, "Open"), occurrenceKey: null, recurring: false, draft: await draftOfView(view(7, "Open")), fresh: false, session: 3e6 }, scopeAsk: null });
    useCalendar.setState({ state: state(false) });
    expect(await newEvent(undefined, { title: "From mail", sourceMessageId: 4 })).toBe(false);
    expect(useEditing.getState().editing).toMatchObject({ session: 3e6, draft: { title: "Open" } });
  });

  it("a new event never replaces an edit still open: a series waiting on which occurrences keeps it (Astra's review of stage 4's UI, #1)", async () => {
    const series = { ...view(7, "Standup"), rrule: "FREQ=DAILY" } as CalendarEventView;
    const draft = { ...(await draftOfView(series)), title: "Standup, moved" };
    useEditing.setState({ editing: { event: series, occurrenceKey: "20270301T090000Z", recurring: true, draft, fresh: false, session: 4e6 }, scopeAsk: null });
    expect(await newEvent({ startMs: 0, endMs: 3_600_000 }, { title: "From an item" })).toBe(false);
    expect(useEditing.getState().editing).toMatchObject({ session: 4e6, draft: { title: "Standup, moved" } });
    expect(useEditing.getState().scopeAsk).toEqual({ action: "save" });
    expect(fake.saves).toEqual([]);
  });

  it("a new event in the hour the clocks go back keeps its instants: an hour long, never none (Astra's review of stage 4's UI, #5)", async () => {
    const was = process.env.TZ;
    process.env.TZ = "America/Los_Angeles";
    try {
      const startMs = Date.parse("2027-11-07T01:30:00-07:00");
      expect(await newEvent({ startMs, endMs: startMs + 3_600_000 })).toBe(true);
      const d = useEditing.getState().editing!.draft;
      expect(d.start).toEqual({ kind: "zoned", local: "2027-11-07T01:30", zone: "America/Los_Angeles" });
      // its end's wall clock, 1:30 again, would name the first 1:30: it's kept as the instant it is
      expect(d.end).toEqual({ kind: "zoned", local: "2027-11-07T09:30", zone: "UTC" });
    } finally {
      process.env.TZ = was;
    }
  });
});

/** the draft the inspector holds for a saved event (as opening it makes) */
async function draftOfView(e: CalendarEventView) {
  return { calendarId: e.calendarId, title: e.title, location: e.location, notes: e.notes, start: e.start, end: e.end, allDay: e.allDay, repeat: e.repeat, alerts: e.alerts, busy: e.busy };
}
