// @vitest-environment jsdom
/**
 * Plan 475: the inspector's saves (one after another, each for the opening it was asked in) and leaving it (Esc, ×).
 * The RPC client mocked (as notify.test.ts).
 */
import type { CalendarEventView, CalendarState } from "@terno/core";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.requestAnimationFrame = () => 0;
  return { reconnect: new Set<() => void>(), handlers: {} as Record<string, (params: unknown) => Promise<unknown>>, saves: [] as { id?: number; title: string }[], on: null as null | ((name: string, fn: never) => () => void) };
});

vi.mock("~/rpc/connection", () => ({
  client: {
    call: (method: string, params: unknown) => fake.handlers[method]?.(params) ?? Promise.resolve([]),
    on: (name: string, fn: (v: never) => void) => (fake.on ? fake.on(name, fn as never) : () => {}),
    onAttach: (fn: () => void) => {
      fake.reconnect.add(fn);
      return () => fake.reconnect.delete(fn);
    },
  },
}));

const { calendarCommands, deleteEditing, leaveEditing, newEvent, openInstance, saveEditing, sendInvites, useEventForm, useCalendar, useCalendarRunning, useEditing, watchInvites } = await import("./state");
const { useSnack } = await import("~/lib/snack");
const { useApp } = await import("~/state/app");

const state = (writable = true): CalendarState => ({ enabled: true, revision: 1, connections: [], calendars: [{ id: 1, accountId: null, source: "local", name: "Mine", color: null, visible: true, primary: true, writable }] });
const view = (id: number, title: string): CalendarEventView =>
  ({ id, calendarId: 1, title, location: null, notes: null, start: { kind: "zoned", local: "2027-03-01T09:00", zone: "UTC" }, end: { kind: "zoned", local: "2027-03-01T10:00", zone: "UTC" }, allDay: false, rrule: null, repeat: null, recurrenceId: "", seriesId: null, alerts: [], busy: true, writable: true }) as unknown as CalendarEventView;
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
  it("does not offer an inert Undo when a save has no token", async () => {
    fake.handlers["calendar.save"] = async () => ({ event: view(7, "Draft"), undo: null, occurrenceKey: null });
    await newEvent();
    typed("Draft");
    expect(await saveEditing()).toBe(true);
    expect(useSnack.getState().current).toBeTruthy();
    expect(useSnack.getState().current?.action).toBeUndefined();
    await leaveEditing();
  });

  it("keeps the time a new event's card shows, however it's left, and the one set by hand over the title's (plan 529)", async () => {
    const kept: { title: string; start: { local: string } }[] = [];
    fake.handlers["calendar.save"] = async (p) => {
      const { draft } = p as { draft: (typeof kept)[number] };
      kept.push(draft);
      return { event: view(7, draft.title), undo: null, occurrenceKey: null };
    };
    const slot = { startMs: new Date(2027, 2, 1, 9).getTime(), endMs: new Date(2027, 2, 1, 10).getTime() };
    await newEvent(slot);
    typed("Lunch tomorrow at 3pm");
    await leaveEditing();
    expect(kept[0]).toMatchObject({ title: "Lunch" });
    expect(kept[0]!.start.local).toMatch(/T15:00/);
    await newEvent(slot);
    typed("Lunch tomorrow at 3pm");
    useEventForm.setState({ timed: true });
    await leaveEditing();
    expect(kept[1]).toMatchObject({ title: "Lunch tomorrow at 3pm" });
    expect(kept[1]!.start.local).toMatch(/^2027-03-01T09:00/);
    // left for another event: it's kept at the time shown, and the other one opens
    fake.handlers["calendar.event"] = async () => view(9, "Other");
    await newEvent(slot);
    typed("Lunch tomorrow at 3pm");
    await openInstance({ eventId: 9, occurrenceKey: "", recurring: false });
    expect(kept[2]).toMatchObject({ title: "Lunch" });
    expect(useEditing.getState().editing?.event?.id).toBe(9);
    await leaveEditing();
  });

  it("reports edited calendars again on reconnect and releases the listener after closing", async () => {
    expect(fake.reconnect.size).toBe(0);
    const report = vi.fn(async () => {});
    fake.handlers["calendar.editingCalendars"] = report;
    await newEvent();
    expect(fake.reconnect.size).toBe(1);
    for (const reconnect of fake.reconnect) reconnect();
    expect(report).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenLastCalledWith({ ids: [1] });
    await leaveEditing();
    expect(report).toHaveBeenLastCalledWith({ ids: [] });
    expect(fake.reconnect.size).toBe(0);
  });

  it("Delete cannot target a hidden drag save after the original button unmounts", async () => {
    const remove = vi.fn(async () => ({ undo: "u" }));
    fake.handlers["calendar.delete"] = remove;
    const event = { ...view(7, "Moving"), invites: null };
    useEditing.setState({ editing: {
      event, draft: await draftOfView(event), recurring: false, occurrenceKey: null, fresh: false, session: 1, background: true,
    } });
    calendarCommands.delete();
    expect(remove).not.toHaveBeenCalled();
  });

  it("an occurrence whose series isn't here (Outlook's) is changed on its own, without asking this one or all; one of a series here asks", async () => {
    const own = { ...view(7, "Daily"), recurrenceId: "20270301T090000Z", seriesId: null } as unknown as CalendarEventView;
    fake.handlers["calendar.event"] = async () => own;
    await openInstance({ eventId: 7, occurrenceKey: "20270301T090000Z", recurring: true });
    expect(useEditing.getState().editing).toMatchObject({ recurring: false });
    fake.handlers["calendar.event"] = async () => ({ ...own, seriesId: 3 });
    await openInstance({ eventId: 7, occurrenceKey: "20270301T090000Z", recurring: true });
    expect(useEditing.getState().editing).toMatchObject({ recurring: true });
  });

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

describe("plan 475 stage 6: Astra's review, in the inspector", () => {
  const invited = (id: number, title: string, guests: { email: string; name: string | null }[]): CalendarEventView =>
    ({ ...view(id, title), canInvite: true, attendees: guests.map((g) => ({ ...g, answer: "needsAction" })), invites: { state: "unsent", from: "sam@example.com", revision: `r${id}` } }) as unknown as CalendarEventView;

  it("#2: Send goes for the opening it was pressed in; another opened while its save was out is never sent", async () => {
    const held = heldSaves();
    const told: unknown[] = [];
    fake.handlers["calendar.tellGuests"] = async (p) => (told.push(p), { sent: 1 });
    useEditing.setState({ editing: { event: invited(7, "A", [{ email: "ana@example.org", name: null }]), occurrenceKey: null, recurring: false, draft: { ...(await draftOfView(view(7, "A"))), title: "A, renamed", guests: [{ email: "ana@example.org", name: null }] }, fresh: false, session: 7e6 }, scopeAsk: null });
    const sending = sendInvites();
    expect(useEventForm.getState().sending).toBe(true);
    useEditing.setState({ editing: { event: invited(8, "B", [{ email: "bo@example.org", name: null }]), occurrenceKey: null, recurring: false, draft: { ...(await draftOfView(view(8, "B"))), guests: [{ email: "bo@example.org", name: null }] }, fresh: false, session: 8e6 }, scopeAsk: null });
    expect(useEventForm.getState().sending).toBeFalsy();
    await held.answer();
    await sending;
    expect(told).toEqual([]);
  });

  it("refuses recipients added elsewhere during the first save", async () => {
    const ana = { email: "ana@example.org", name: null };
    const saved = invited(7, "A", [ana, { email: "bo@example.org", name: null }]);
    fake.handlers["calendar.save"] = async () => ({ event: saved, undo: "u", occurrenceKey: null });
    fake.handlers["calendar.event"] = async () => saved;
    const told = vi.fn(async () => ({ sent: 2 }));
    fake.handlers["calendar.tellGuests"] = told;
    useEditing.setState({ editing: { event: null, occurrenceKey: null, recurring: false, draft: { ...(await draftOfView(view(7, "A"))), guests: [ana] }, fresh: true, session: 91e6 }, scopeAsk: null });
    await sendInvites();
    expect(useEditing.getState().editing?.event?.attendees).toHaveLength(2);
    expect(told).not.toHaveBeenCalled();
  });

  it("#3: a save sends the guests only when they were changed here, and Send names the revision it showed", async () => {
    const saved: unknown[] = [];
    fake.handlers["calendar.save"] = async (p) => (saved.push((p as { draft: unknown }).draft), { event: invited(7, "A, renamed", [{ email: "ana@example.org", name: null }]), undo: "u", occurrenceKey: null });
    const told: unknown[] = [];
    fake.handlers["calendar.tellGuests"] = async (p) => (told.push(p), { sent: 1 });
    fake.handlers["calendar.event"] = async () => invited(7, "A, renamed", [{ email: "ana@example.org", name: null }]);
    const e = invited(7, "A", [{ email: "ana@example.org", name: null }]);
    useEditing.setState({ editing: { event: e, occurrenceKey: null, recurring: false, draft: { ...(await draftOfView(e)), title: "A, renamed", guests: [{ email: "ana@example.org", name: null }] }, fresh: false, session: 9e6 }, scopeAsk: null });
    await saveEditing();
    expect(saved[0]).not.toHaveProperty("guests");
    typed("A, again");
    useEditing.setState((s) => ({ editing: { ...s.editing!, draft: { ...s.editing!.draft, guests: [{ email: "ana@example.org", name: null }, { email: "cy@example.org", name: null }] } } }));
    await saveEditing();
    expect(saved[1]).toMatchObject({ guests: [{ email: "ana@example.org" }, { email: "cy@example.org" }] });
    const snack = useSnack.getState();
    useApp.setState((s) => ({ surface: "calendar", settings: { ...s.settings!, calendarEnabled: true } }));
    await sendInvites();
    expect(told).toEqual([{ id: 7, revision: "r7" }]);
    // the card is still open: its foot says it, never a snack as well
    expect(useEventForm.getState()).toMatchObject({ sending: false, told: true });
    expect(useSnack.getState()).toBe(snack);
    // off in Mail there's no card to say it
    useApp.setState({ surface: "mail" });
    await sendInvites();
    expect(JSON.stringify(useSnack.getState())).toContain("Sending");
    fake.handlers["calendar.tellGuests"] = async () => ({ sent: 0 });
    await sendInvites();
    // nobody to tell: no confirmation, the snack says why
    expect(useEventForm.getState().told).toBe(false);
    expect(JSON.stringify(useSnack.getState())).toContain("Its guests already have it as it is.");
    // refused, nothing was told
    fake.handlers["calendar.tellGuests"] = async () => { throw new Error("no"); };
    await sendInvites();
    expect(useEventForm.getState().told).toBe(false);
  });

  it("guests told as the card was left for another event: the snack says it", async () => {
    let answer!: () => void;
    const e = invited(7, "A", [{ email: "ana@example.org", name: null }]);
    fake.handlers["calendar.tellGuests"] = () => new Promise((resolve) => { answer = () => resolve({ sent: 1 }); });
    useEditing.setState({ editing: { event: e, occurrenceKey: null, recurring: false, draft: { ...(await draftOfView(e)), guests: [{ email: "ana@example.org", name: null }] }, fresh: false, session: 94e6 }, scopeAsk: null });
    const sending = sendInvites();
    await vi.waitFor(() => expect(answer).toBeTypeOf("function"));
    useEditing.setState((s) => ({ editing: { ...s.editing!, event: invited(8, "B", []), session: 95e6 } }));
    answer();
    await sending;
    expect(JSON.stringify(useSnack.getState())).toContain("Sending the invitation to 1 guest");
    expect(useEventForm.getState().told).toBeFalsy();
  });
});

describe("plan 475 stage 6: Astra's verification, in the inspector", () => {
  const ana = { email: "ana@example.org", name: null };
  const bo = { email: "bo@example.org", name: null };
  const invited = (id: number, title: string, guests: { email: string; name: string | null }[], state = "unsent", revision = `r${id}`): CalendarEventView =>
    ({ ...view(id, title), canInvite: true, attendees: guests.map((g) => ({ ...g, answer: "needsAction" })), invites: { state, from: "sam@example.com", revision, ops: ["op1"], again: false } }) as unknown as CalendarEventView;
  const open = async (e: CalendarEventView, draft: Record<string, unknown>) =>
    useEditing.setState({ editing: { event: e, occurrenceKey: null, recurring: false, draft: { ...(await draftOfView(e)), guests: e.attendees.map((g) => ({ email: g.email, name: g.name })), ...draft }, fresh: false, session: Math.random() }, scopeAsk: null });

  it("#3: Send never goes to a guest the user didn't see: one another window added comes back with the save, and is shown instead", async () => {
    fake.handlers["calendar.save"] = async () => ({ event: invited(7, "A, renamed", [ana, bo], "unsent", "r2"), undo: "u", occurrenceKey: null });
    const told: unknown[] = [];
    fake.handlers["calendar.tellGuests"] = async (p) => (told.push(p), { sent: 1 });
    await open(invited(7, "A", [ana]), { title: "A, renamed" });
    await sendInvites();
    expect(told).toEqual([]);
    expect(useEditing.getState().editing!.draft.guests).toEqual([ana, bo]);
  });

  it("#4: a save queued behind another never puts back the guests that one brought back, when they weren't changed here", async () => {
    const saved: Record<string, unknown>[] = [];
    let n = 0;
    fake.handlers["calendar.save"] = async (p) => {
      const draft = (p as { draft: Record<string, unknown> }).draft;
      saved.push(draft);
      return { event: invited(7, String(draft.title), [ana, bo], "unsent", `r${++n}`), undo: "u", occurrenceKey: null };
    };
    await open(invited(7, "A", [ana]), { title: "A, renamed" });
    // a blur and Send, both of the same draft
    await Promise.all([saveEditing(), saveEditing()]);
    expect(saved.length).toBeGreaterThan(0);
    for (const d of saved) expect(d).not.toHaveProperty("guests");
  });

  it("#5: a read after the outbox moves keeps what's typed, and one a save overtook is dropped", async () => {
    const answers: ((e: CalendarEventView) => void)[] = [];
    fake.handlers["calendar.event"] = () => new Promise((r) => answers.push(r));
    /** the next read, once it has started */
    const next = async () => {
      const n = answers.length;
      await vi.waitFor(() => expect(answers.length).toBe(n + 1));
      return answers[n]!;
    };
    const e = invited(7, "A", [ana], "sending");
    await open(e, { title: "typed, not saved" });
    const off = watchInvites(["op1"]);
    (await next())(invited(7, "A", [ana], "sent"));
    await new Promise((r) => setTimeout(r, 0));
    expect(useEditing.getState().editing).toMatchObject({ event: { invites: { state: "sent" } }, draft: { title: "typed, not saved" } });
    off();
    // a read in flight when a save lands: what it brings is older than the save's, and dropped
    useEditing.setState((s) => ({ editing: { ...s.editing!, event: invited(7, "Saved", [ana], "sending"), draft: { ...s.editing!.draft, title: "Saved" } } }));
    const again = watchInvites(["op1"]);
    const stale = await next();
    useEditing.setState((s) => ({ editing: { ...s.editing!, event: invited(7, "Saved later", [ana], "sending") } }));
    stale(invited(7, "Stale", [ana], "sent"));
    await new Promise((r) => setTimeout(r, 0));
    expect(useEditing.getState().editing!.event!.title).toBe("Saved later");
    again();
  });

  it("round 3 #4: a field left as it was follows the event, one typed stays: a typed title never keeps guests another window changed", async () => {
    let answer!: (e: CalendarEventView) => void;
    fake.handlers["calendar.event"] = () => new Promise((r) => (answer = r));
    await open(invited(7, "A", [ana, bo], "sending"), { title: "typed" });
    const off = watchInvites(["op1"]);
    await vi.waitFor(() => expect(answer).toBeTypeOf("function"));
    answer(invited(7, "A", [ana], "sent"));
    await new Promise((r) => setTimeout(r, 0));
    expect(useEditing.getState().editing!.draft).toMatchObject({ title: "typed", guests: [ana] });
    off();
  });

  it("round 3 #7: taking a guest back off before the save that added them answered is a change, and saved", async () => {
    const saved: Record<string, unknown>[] = [];
    const held: (() => void)[] = [];
    fake.handlers["calendar.save"] = (p) => {
      const draft = (p as { draft: Record<string, unknown> }).draft;
      saved.push(draft);
      return new Promise((r) => held.push(() => r({ event: invited(7, "A", (draft.guests as typeof ana[] | undefined) ?? [ana, bo]), undo: "u", occurrenceKey: null })));
    };
    await open(invited(7, "A", [ana]), {});
    useEditing.setState((s) => ({ editing: { ...s.editing!, draft: { ...s.editing!.draft, guests: [ana, bo] } } }));
    const first = saveEditing();
    useEditing.setState((s) => ({ editing: { ...s.editing!, draft: { ...s.editing!.draft, guests: [ana] } } }));
    const second = saveEditing();
    await vi.waitFor(() => expect(held.length).toBe(1));
    held.shift()!();
    await vi.waitFor(() => expect(held.length).toBe(1));
    held.shift()!();
    await Promise.all([first, second]);
    expect(saved.map((d) => (d.guests as typeof ana[]).map((g) => g.email))).toEqual([["ana@example.org", "bo@example.org"], ["ana@example.org"]]);
  });

  it("round 3 #8: rereads land in the order asked: an older Sending never covers a newer failure", async () => {
    const answers: ((e: CalendarEventView) => void)[] = [];
    let listener: ((op: { id: string; state: string }) => void) | null = null;
    fake.handlers["calendar.event"] = () => new Promise((r) => answers.push(r));
    fake.on = (_name: string, fn: (op: { id: string; state: string }) => void) => ((listener = fn), () => {});
    await open(invited(7, "A", [ana], "sending"), {});
    const off = watchInvites(["op1"]);
    listener!({ id: "op1", state: "failed" });
    await vi.waitFor(() => expect(answers.length).toBe(1));
    answers[0]!(invited(7, "A", [ana], "sending"));
    await vi.waitFor(() => expect(answers.length).toBe(2));
    answers[1]!(invited(7, "A", [ana], "failed"));
    await vi.waitFor(() => expect(useEditing.getState().editing!.event!.invites!.state).toBe("failed"));
    off();
    fake.on = null;
  });

  it("#9: telling guests of a cancellation names the revision shown", async () => {
    const told: unknown[] = [];
    fake.handlers["calendar.tellGuests"] = async (p) => (told.push(p), { sent: 1 });
    await open(invited(7, "A", [ana], "sent", "r-shown"), {});
    await deleteEditing(undefined, true);
    expect(told).toEqual([{ id: 7, cancel: true, revision: "r-shown" }]);
  });
});

/** the draft the inspector holds for a saved event (as opening it makes) */
async function draftOfView(e: CalendarEventView) {
  return { calendarId: e.calendarId, title: e.title, location: e.location, notes: e.notes, start: e.start, end: e.end, allDay: e.allDay, repeat: e.repeat, alerts: e.alerts, busy: e.busy };
}

describe("plan 475 stage 2: the open event follows the calendars", () => {
  it("read again when the calendars change (a provider's copy came in, an edit met a conflict); what was typed stays, and Calendar says it's showing", async () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    const listeners = new Map<string, (v: unknown) => void>();
    fake.on = (name: string, fn: (v: unknown) => void) => (listeners.set(name, fn), () => listeners.delete(name));
    const showing: boolean[] = [];
    fake.handlers["calendar.showing"] = async (p) => void showing.push((p as { showing: boolean }).showing);
    fake.handlers["calendar.event"] = async () => ({ ...view(7, "A"), location: "Room 2", conflict: true }) as CalendarEventView;
    useEditing.setState({ editing: { event: view(7, "A"), occurrenceKey: null, recurring: false, draft: { ...(await draftOfView(view(7, "A"))), title: "typed" }, fresh: false, session: 1 }, scopeAsk: null });
    const root = createRoot(document.createElement("div"));
    const Probe = () => (useCalendarRunning(), null);
    await act(async () => root.render(createElement(Probe)));
    expect(showing).toEqual([true]);
    await act(async () => listeners.get("calendar")!(state()));
    await vi.waitFor(() => expect(useEditing.getState().editing!.event!.conflict).toBe(true));
    expect(useEditing.getState().editing!.draft).toMatchObject({ title: "typed", location: "Room 2" });
    await act(async () => root.unmount());
    expect(showing).toEqual([true, false]);
    expect(listeners.has("calendar")).toBe(false);
    fake.on = null;
  });

  it("the surface shown again with the inspector open (Mail, then Calendar): what changed meanwhile is read at once, before any change is heard (Astra's verification of the phone tab's fixes, #2)", async () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    fake.on = () => () => {};
    fake.handlers["calendar.event"] = async () => ({ ...view(7, "A"), location: "Room 2" }) as CalendarEventView;
    useEditing.setState({ editing: { event: view(7, "A"), occurrenceKey: null, recurring: false, draft: { ...(await draftOfView(view(7, "A"))), title: "typed" }, fresh: false, session: 1 }, scopeAsk: null });
    const root = createRoot(document.createElement("div"));
    const Probe = () => (useCalendarRunning(), null);
    await act(async () => root.render(createElement(Probe)));
    await vi.waitFor(() => expect(useEditing.getState().editing!.draft).toMatchObject({ title: "typed", location: "Room 2" }));
    await act(async () => root.unmount());
    fake.on = null;
  });
});

describe("the window's accounts (Astra's verification of the phone tab's fixes, #7)", () => {
  it.each([true, false])("suspends unfinished work outside its space and restores it on return (weekly %s)", async (recurring) => {
    const spaces = [{ id: "s", name: "S", accounts: [5] }, { id: "other", name: "Other", accounts: [6] }];
    useApp.setState({ settings: { ...useApp.getState().settings, useSpaces: true } as never, accounts: [{ id: 5 }, { id: 6 }] as never, spaces, spaceId: "s" });
    useCalendar.setState({ state: { ...state(), calendars: [{ ...state().calendars[0]!, accountId: 5 }] } });
    const event = { ...view(1, "Private"), writable: recurring };
    const original = { editing: { event, occurrenceKey: null, recurring, draft: { ...(await draftOfView(event)), notes: "Keep" }, fresh: false, session: 42 }, scopeAsk: recurring ? { action: "save" as const } : null };
    useEditing.setState(original);
    useApp.setState({ spaceId: "other" });
    await vi.waitFor(() => expect(useEditing.getState().editing).toBeNull(), { timeout: 300 });
    useApp.setState({ spaceId: "s" });
    expect(useEditing.getState()).toEqual(original);
    useApp.setState({ spaceId: null, spaces: [] });
  });

  it("an account taken out of the space (its id unchanged), with Calendar not shown: its events go at once, and an event of its calendar open is closed", async () => {
    const cal = (id: number, accountId: number) => ({ id, accountId, source: "local" as const, name: `c${id}`, color: null, visible: true, primary: false, writable: true });
    const inst = (eventId: number, calendarId: number) => ({ eventId, occurrenceKey: "", calendarId, startMs: 1, endMs: 2, allDay: false, title: `e${eventId}`, location: null, status: "confirmed" as const, myAnswer: null, busy: true, recurring: false });
    useApp.setState({ settings: { ...useApp.getState().settings, useSpaces: true } as never, accounts: [{ id: 5 }, { id: 6 }] as never, spaces: [{ id: "s", name: "S", accounts: [5, 6] }], spaceId: "s" });
    useCalendar.setState({ state: { enabled: true, revision: 1, connections: [], calendars: [cal(1, 5), cal(2, 6)] }, instances: [inst(1, 1), inst(2, 2)], selected: { eventId: 2, occurrenceKey: "" } });
    useEditing.setState({ editing: { event: { ...view(2, "B"), calendarId: 2 }, occurrenceKey: null, recurring: false, draft: { ...(await draftOfView(view(2, "B"))), calendarId: 2 }, fresh: false, session: 1 }, scopeAsk: null });
    useApp.setState({ spaces: [{ id: "s", name: "S", accounts: [5] }] });
    expect(useCalendar.getState().instances.map((i) => i.eventId)).toEqual([1]);
    expect(useCalendar.getState().selected).toBeNull();
    await vi.waitFor(() => expect(useEditing.getState().editing).toBeNull());
    useApp.setState({ spaceId: null, spaces: [] });
  });
});
