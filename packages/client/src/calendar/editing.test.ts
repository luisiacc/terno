import type { CalendarEventView, CalendarInstance, CalendarState } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { describe, expect, it, vi } from "vitest";
import { cell } from "../autosaved-list";
import { calendarEditing, draftOf, NOT_EDITING, unsavedIn, type EditingState } from "./editing";
import { NO_CALENDAR, type CalendarShown } from "./engine";

setLocale("en", en);

/** Plan 475: the editing logic both clients share (the desktop's inspector, the phone's event sheet), against a fake connection. */

const STATE: CalendarState = { enabled: true, revision: 1, connections: [], calendars: [{ id: 1, accountId: null, source: "local", name: "Mine", color: null, visible: true, primary: true, writable: true }] };
const view = (id: number, o: Partial<CalendarEventView> = {}): CalendarEventView => ({
  id, calendarId: 1, uid: `u${id}`, recurrenceId: "", seriesId: null, title: `E${id}`, location: null, notes: null,
  start: { kind: "zoned", local: "2027-03-01T09:00", zone: "UTC" }, end: { kind: "zoned", local: "2027-03-01T10:00", zone: "UTC" },
  allDay: false, repeat: null, rrule: null, status: "confirmed", myAnswer: null, busy: true, organizer: null, attendees: [], invites: null,
  canInvite: false, alerts: [], sourceMessageId: null, sourceThreadId: null, writable: true, conflict: false, deviceConflict: null, ...o,
});
const NINE = Date.UTC(2027, 2, 1, 9);

function fixture(handlers: Record<string, (p: never) => unknown>) {
  const calls: [string, unknown][] = [];
  const rpc = {
    call: vi.fn(async (method: string, params: unknown) => {
      calls.push([method, params]);
      const h = handlers[method];
      if (!h) return { ok: true };
      return h(params as never);
    }),
    on: vi.fn(() => () => {}),
  };
  const editing = cell<EditingState>(NOT_EDITING);
  const shown = cell<CalendarShown>({ ...NO_CALENDAR, state: STATE });
  const said: { text: string; undo: (() => Promise<void>) | null | undefined }[] = [];
  const error = vi.fn();
  const edit = calendarEditing({ rpc: rpc as never, cell: editing, shown, engine: { select: (selected) => shown.set({ ...shown.get(), selected }), refresh: async () => {} }, said: (text, undo) => void said.push({ text, undo }), error, zone: () => "UTC" });
  return { edit, editing, calls, said, error };
}

describe("the shared editing logic (plan 475)", () => {
  it("an event made repeating elsewhere while it's open asks which occurrences a delete reaches, on the one that was open: never the whole series unasked (Astra's review of stage 5's phone tab, #1)", async () => {
    let event = view(7);
    const f = fixture({
      "calendar.event": () => event,
      "calendar.range": () => [9, 16, 23].map((d): CalendarInstance => ({ eventId: 7, occurrenceKey: `202703${String(d - 8).padStart(2, "0")}T090000Z`, calendarId: 1, startMs: NINE + (d - 9) * 86_400_000, endMs: NINE + (d - 9) * 86_400_000 + 3_600_000, allDay: false, title: "E7", location: null, status: "confirmed", myAnswer: null, busy: true, recurring: true })),
      "calendar.delete": () => ({ undo: "u" }),
    });
    await f.edit.openInstance({ eventId: 7, occurrenceKey: "", recurring: false });
    expect(f.editing.get().editing).toMatchObject({ recurring: false, occurrenceKey: null });
    // another device makes it weekly; the calendars' change reads it again
    event = view(7, { rrule: "FREQ=WEEKLY", repeat: { freq: "weekly", interval: 1 } });
    await f.edit.rereadOpen();
    expect(f.editing.get().editing).toMatchObject({ recurring: true, occurrenceKey: "20270301T090000Z" });
    await f.edit.deleteEditing();
    expect(f.calls.some(([m]) => m === "calendar.delete")).toBe(false);
    expect(f.editing.get().scopeAsk).toEqual({ action: "delete" });
    await f.edit.answerScope("this");
    expect(f.calls.find(([m]) => m === "calendar.delete")?.[1]).toEqual({ id: 7, occurrenceKey: "20270301T090000Z", scope: "this" });
  });

  it("one that stopped repeating elsewhere no longer asks", async () => {
    let event = view(7, { rrule: "FREQ=WEEKLY" });
    const f = fixture({ "calendar.event": () => event });
    await f.edit.openInstance({ eventId: 7, occurrenceKey: "20270308T090000Z", recurring: true });
    expect(f.editing.get().editing).toMatchObject({ recurring: true, occurrenceKey: "20270308T090000Z" });
    event = view(7);
    await f.edit.rereadOpen();
    expect(f.editing.get().editing).toMatchObject({ recurring: false, occurrenceKey: null });
  });

  it("an Undo closes only the opening its change was made in: one that found nothing to take back never closes another event being typed in (Astra's review of stage 5's phone tab, #5)", async () => {
    const f = fixture({ "calendar.event": (p: { id: number }) => view(p.id), "calendar.delete": () => ({ undo: "a-token" }), "calendar.undo": () => false });
    await f.edit.openInstance({ eventId: 1, occurrenceKey: "", recurring: false });
    await f.edit.deleteEditing();
    const undoA = f.said.at(-1)!.undo!;
    await f.edit.openInstance({ eventId: 2, occurrenceKey: "", recurring: false });
    f.edit.edit({ title: "B, typed" });
    await undoA();
    expect(f.error).toHaveBeenCalledWith("That change is too old to undo.");
    expect(f.editing.get().editing).toMatchObject({ event: { id: 2 }, draft: { title: "B, typed" } });
  });

  it("an Undo pressed while its own opening shows closes it, as before", async () => {
    const f = fixture({ "calendar.event": (p: { id: number }) => view(p.id), "calendar.save": (p: { draft: { title: string } }) => ({ event: view(1, { title: p.draft.title }), undo: "s", occurrenceKey: null }), "calendar.undo": () => true });
    await f.edit.openInstance({ eventId: 1, occurrenceKey: "", recurring: false });
    f.edit.edit({ title: "Renamed" });
    await f.edit.saveEditing();
    await f.said.at(-1)!.undo!();
    expect(f.editing.get().editing).toBeNull();
  });

  it("an event Terno can't change, its title stored with a space at its end, isn't unsaved: it closes without trying a save (Astra's review of stage 5's phone tab, #6)", async () => {
    const meeting = view(3, { title: "Meeting ", writable: false });
    const f = fixture({ "calendar.event": () => meeting });
    await f.edit.openInstance({ eventId: 3, occurrenceKey: "", recurring: false });
    expect(f.edit.unsaved()).toBe(false);
    await f.edit.leaveEditing();
    expect(f.editing.get().editing).toBeNull();
    expect(f.calls.some(([m]) => m === "calendar.save")).toBe(false);
    // (one that can be changed, with the same stored title, isn't unsaved either: nothing was typed)
    expect(unsavedIn({ event: { ...meeting, writable: true }, occurrenceKey: null, recurring: false, draft: { ...draftOf(meeting), title: "Meeting" }, fresh: false, session: 1 })).toBe(false);
  });
});
