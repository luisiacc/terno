import type { CalendarInstance, CalendarState } from "@terno/core";
import { describe, expect, it } from "vitest";
import { calendarEngine, NO_CALENDAR, type CalendarShown } from "./engine";

const STATE: CalendarState = { enabled: true, calendars: [], connections: [], revision: 1 };
const inst = (eventId: number, startMs: number): CalendarInstance => ({ eventId, occurrenceKey: String(startMs), calendarId: 1, startMs, endMs: startMs + 3_600_000, allDay: false, title: `e${eventId}`, location: null, status: "confirmed", myAnswer: null, busy: true, recurring: false });

function setup(scope?: () => readonly number[] | undefined) {
  let shown: CalendarShown = { ...NO_CALENDAR, anchor: new Date(2027, 0, 6).getTime() };
  const calls: { method: string; params: unknown; resolve: (v: unknown) => void }[] = [];
  const listeners = new Map<string, (p: unknown) => void>();
  const rpc = {
    call: (method: string, params: unknown) => new Promise((resolve) => calls.push({ method, params, resolve })),
    on: (event: string, fn: (p: unknown) => void) => {
      listeners.set(event, fn);
      return () => listeners.delete(event);
    },
  };
  const errors: string[] = [];
  const engine = calendarEngine({ rpc: rpc as never, state: { get: () => shown, set: (v) => (shown = v) }, weekStart: () => 1, error: (m) => errors.push(m), scope });
  const answer = async (i: number, v: unknown) => {
    calls[i]!.resolve(v);
    await new Promise((r) => setTimeout(r, 0));
  };
  return { engine, calls, listeners, errors, answer, shown: () => shown };
}

describe("the Calendar engine (plan 475)", () => {
  it("opens a date directly in Day with one range read", async () => {
    const t = setup();
    t.engine.start();
    await t.answer(0, STATE);
    await t.answer(1, []);
    const date = +new Date(2027, 2, 3);
    t.engine.goTo(date, "day");
    expect(t.shown()).toMatchObject({ anchor: date, view: "day" });
    await t.answer(2, STATE);
    expect(t.calls).toHaveLength(4);
    expect(t.calls[3]?.params).toMatchObject({ fromMs: date, toMs: +new Date(2027, 2, 4) });
  });

  it("shows an order on its way whatever is read meanwhile, the newest one's, and goes back to the backend's when it isn't saved (plan 534)", async () => {
    const list = (...ids: number[]): CalendarState => ({ ...STATE, calendars: ids.map((id) => ({ id })) as CalendarState["calendars"] });
    const t = setup();
    const ids = () => t.shown().state.calendars.map((c) => c.id);
    t.engine.take(list(1, 2, 3));
    const first = t.engine.previewOrder([3, 1, 2]);
    expect(ids()).toEqual([3, 1, 2]);
    // a second reader's older answer, with a calendar that's new
    t.engine.take(list(1, 2, 3, 4));
    expect(ids()).toEqual([3, 1, 2, 4]);
    const second = t.engine.previewOrder([2, 3, 1, 4]);
    t.engine.take(list(3, 1, 2, 4));
    first.finish(true);
    expect(ids()).toEqual([2, 3, 1, 4]);
    second.finish(false);
    expect(ids()).toEqual([3, 1, 2, 4]);
    const third = t.engine.previewOrder([4, 3, 1, 2]);
    t.engine.take(list(4, 3, 1, 2));
    third.finish(true);
    t.engine.take(list(1, 2, 3, 4));
    expect(ids()).toEqual([1, 2, 3, 4]);
  });

  it("a newer drop rolls back to the first save and a superseded refresh cannot undo either placement", async () => {
    const t = setup();
    t.engine.start();
    await t.answer(0, STATE);
    const original = inst(1, 10);
    await t.answer(1, [original]);
    const first = t.engine.previewDrop(original, 20, 40);
    expect(t.shown().instances[0]).toMatchObject({ startMs: 20, endMs: 40 });
    t.listeners.get("calendar")!(STATE);
    await t.answer(2, STATE);
    first.finish(true);
    await t.answer(3, [original]); // started before the save
    expect(t.shown().instances[0]).toMatchObject({ startMs: 20, endMs: 40 });
    void t.engine.refresh();
    await t.answer(4, STATE);
    const resize = t.engine.previewDrop(t.shown().instances[0]!, 20, 60);
    expect(t.shown().instances[0]?.endMs).toBe(60);
    resize.finish(false);
    expect(t.shown().instances[0]).toMatchObject({ startMs: 20, endMs: 40 });
    void t.engine.refresh(); // Undo beats the save's own refresh
    await t.answer(6, STATE);
    await t.answer(7, [original]);
    await t.answer(5, [inst(1, 20)]);
    expect(t.shown().instances).toEqual([original]);
  });

  it.each(["this", "all"])("projects only the dropped occurrence until a %s change replaces its identity", async (scope) => {
    const t = setup();
    t.engine.start();
    await t.answer(0, STATE);
    const one = { ...inst(1, 10), recurring: true };
    const two = { ...inst(1, 50), recurring: true };
    await t.answer(1, [one, two]);
    const drop = t.engine.previewDrop(one, 20, 30);
    expect(t.shown().instances).toEqual([{ ...one, startMs: 20, endMs: 30 }, two]);
    const range = scope === "this" ? [inst(2, 20), two] : [inst(1, 20), inst(1, 60)].map((i) => ({ ...i, recurring: true }));
    t.listeners.get("calendar")!(STATE);
    await t.answer(2, STATE);
    await t.answer(3, range);
    expect(t.shown().instances).toEqual(range);
    drop.finish(true);
    void t.engine.refresh();
    await t.answer(4, STATE);
    await t.answer(5, range);
    expect(t.shown().instances).toEqual(range);
  });

  it("an early series refresh can reuse the old key for the preceding occurrence", async () => {
    const t = setup();
    t.engine.start();
    const occurrence = (day: number) => ({ ...inst(1, day * 86_400_000), recurring: true });
    await t.answer(0, STATE);
    await t.answer(1, [occurrence(1), occurrence(2)]);
    const next = occurrence(3);
    const drop = t.engine.previewDrop(occurrence(2), next.startMs, next.endMs);
    drop.scope = "all";
    t.listeners.get("calendar")!(STATE);
    await t.answer(2, STATE);
    await t.answer(3, [occurrence(2), next]);
    expect(t.shown().instances).toEqual([occurrence(2), next]);
  });

  it("reads nothing until the surface starts, and nothing after it stops", async () => {
    const t = setup();
    t.engine.step(1);
    expect(t.calls).toHaveLength(0);
    const stop = t.engine.start();
    expect(t.calls.map((c) => c.method)).toEqual(["calendar.state"]);
    stop();
    expect(t.listeners.size).toBe(0);
    await t.answer(0, STATE);
    expect(t.calls).toHaveLength(1);
  });

  it("an older answer never replaces a newer one: a week paged past before its read came back", async () => {
    const t = setup();
    t.engine.start();
    t.engine.step(1);
    await t.answer(1, STATE); // the second question's state
    expect(t.calls[2]!.method).toBe("calendar.range");
    await t.answer(2, [inst(2, 2)]);
    await t.answer(0, STATE); // the first question, late: dropped before it reads a range
    expect(t.calls).toHaveLength(3);
    expect(t.shown().instances.map((i) => i.eventId)).toEqual([2]);
    expect(t.calls[2]!.params).toEqual({ includeProtection: true, fromMs: new Date(2027, 0, 11).getTime(), toMs: new Date(2027, 0, 18).getTime() });
  });

  it("the backend's word that the calendar changed reads again, and a selection that's gone is let go", async () => {
    const t = setup();
    t.engine.start();
    await t.answer(0, STATE);
    await t.answer(1, [inst(1, 1)]);
    t.engine.select({ eventId: 1, occurrenceKey: "1" });
    t.listeners.get("calendar")!({ ...STATE, revision: 2 });
    await t.answer(2, { ...STATE, revision: 2 });
    await t.answer(3, []);
    expect(t.shown()).toMatchObject({ selected: null, instances: [], state: { revision: 2 } });
  });

  it("a calendar that's gone takes its events with it, before the range is read again (plan 538)", async () => {
    const list = (...ids: number[]): CalendarState => ({ ...STATE, calendars: ids.map((id) => ({ id })) as CalendarState["calendars"] });
    const t = setup();
    t.engine.start();
    await t.answer(0, list(1, 2));
    await t.answer(1, [inst(1, 10), { ...inst(2, 20), calendarId: 2 }]);
    t.listeners.get("calendar")!(list(1));
    expect(t.shown().instances.map((i) => i.eventId)).toEqual([1]);
    // nothing gone: what's shown is the same list
    const { instances } = t.shown();
    t.engine.take(list(1, 3));
    expect(t.shown().instances).toBe(instances);
  });

  it("Calendar off reads no range", async () => {
    const t = setup();
    t.engine.start();
    await t.answer(0, { enabled: false, calendars: [], revision: 0 });
    expect(t.calls).toHaveLength(1);
    expect(t.shown().state.enabled).toBe(false);
  });

  it("another space: its calendars' events go at once, before (and without) the new read, and a selection among them with them (Astra's review of stage 5's phone tab, #9)", async () => {
    let scope: readonly number[] | undefined;
    const t = setup(() => scope);
    t.engine.start();
    const cal = (id: number, accountId: number | null) => ({ id, accountId, visible: true, name: `c${id}`, color: null, source: "local" as const, primary: false, writable: true, zone: null });
    await t.answer(0, { ...STATE, calendars: [cal(1, 5), cal(2, 6), cal(3, null)] });
    await t.answer(1, [{ ...inst(1, 1), calendarId: 1 }, { ...inst(2, 2), calendarId: 2 }, { ...inst(3, 3), calendarId: 3 }]);
    t.engine.select({ eventId: 2, occurrenceKey: "2" });
    scope = [5];
    void t.engine.rescoped();
    expect(t.shown()).toMatchObject({ selected: null });
    expect(t.shown().instances.map((i) => i.eventId)).toEqual([1, 3]);
    // the new read fails: what's shown stays the new space's
    t.calls[2]!.resolve(Promise.reject(new Error("gone")));
    await new Promise((r) => setTimeout(r, 0));
    expect(t.shown().instances.map((i) => i.eventId)).toEqual([1, 3]);
  });

  it("in a space, reads only the calendars of its accounts and those of no account (Astra review #11)", async () => {
    const t = setup(() => [5]);
    t.engine.start();
    const cal = (id: number, accountId: number | null, visible = true) => ({ id, accountId, visible, name: `c${id}`, color: null, source: "local" as const, primary: false, writable: true, zone: null });
    await t.answer(0, { ...STATE, calendars: [cal(1, 5), cal(2, 6), cal(3, null), cal(4, 5, false)] });
    expect(t.calls[1]!.params).toMatchObject({ calendarIds: [1, 3] });
  });

  it("another space chosen while the surface wasn't up: started again, the last one's events are gone before anything is read, and stay gone if that read fails (Astra's verification of the phone tab's fixes, #7)", async () => {
    let scope: readonly number[] | undefined;
    const t = setup(() => scope);
    const stop = t.engine.start();
    const cal = (id: number, accountId: number | null) => ({ id, accountId, visible: true, name: `c${id}`, color: null, source: "local" as const, primary: false, writable: true, zone: null });
    await t.answer(0, { ...STATE, calendars: [cal(1, 5), cal(2, 6)] });
    await t.answer(1, [{ ...inst(1, 1), calendarId: 1 }, { ...inst(2, 2), calendarId: 2 }]);
    stop();
    scope = [5];
    t.engine.start();
    expect(t.shown().instances.map((i) => i.eventId)).toEqual([1]);
    t.calls[2]!.resolve(Promise.reject(new Error("gone")));
    await new Promise((r) => setTimeout(r, 0));
    expect(t.shown().instances.map((i) => i.eventId)).toEqual([1]);
  });
});
