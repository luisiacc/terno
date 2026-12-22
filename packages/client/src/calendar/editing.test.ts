import type { CalendarEventView, CalendarInstance, CalendarState } from "@terno/core";
import { setLocale } from "@terno/i18n";
import { instantOfTime } from "@terno/calendar/zoned";
import es from "@terno/i18n/locales/es";
import en from "@terno/i18n/locales/en";
import { describe, expect, it, vi } from "vitest";
import { freeTimeText } from "./format";
import { cell } from "../autosaved-list";
import { calendarEditing, draftOf, NOT_EDITING, onlyMoved, strandedIn, unsavedIn, type EditingState } from "./editing";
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

function fixture(handlers: Record<string, (p: never) => unknown>, defaults?: import("./editing").EditingHost["defaults"]) {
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
  const previewDrop = vi.fn(() => ({ finish: vi.fn() }));
  const suspended = cell<EditingState>(NOT_EDITING);
  const recheckInvitations = vi.fn();
  const edit = calendarEditing({ defaults, recheckInvitations, updateSuspended(session, change) {
    const state = suspended.get();
    if (state.editing?.session === session) suspended.set({ ...state, ...change(state) });
  }, rpc: rpc as never, cell: editing, shown, engine: { previewDrop, select: (selected) => shown.set({ ...shown.get(), selected }), refresh: async () => {} }, said: (text, undo) => void said.push({ text, undo }), error, zone: () => "UTC" });
  return { edit, recheckInvitations, editing, suspended, shown, calls, said, error, previewDrop };
}

describe("the shared editing logic (plan 475)", () => {
  it("keeps a meeting link on retry when creating an event failed", async () => {
    const meetingUrl = "https://zoom.us/j/123";
    let first = true;
    const f = fixture({
      "calendar.save": () => {
        if (first) {
          first = false;
          throw new Error("Offline");
        }
        return { event: view(7, { meetingUrl }), undo: "u", occurrenceKey: null };
      },
    });
    await f.edit.newEvent({ startMs: NINE, endMs: NINE + 3_600_000 });
    f.edit.edit({ title: "Call", meetingUrl });
    expect(await f.edit.saveEditing()).toBe(false);
    expect(await f.edit.saveEditing()).toBe(true);
    expect(f.calls.filter(([m]) => m === "calendar.save")[1]![1]).toMatchObject({ draft: { meetingUrl } });
  });

  it("a new event without a title: added when it's asked for or holds anything, never by a field saved on its way, let go when untouched (plan 531)", async () => {
    let id = 6;
    const f = fixture({ "calendar.save": (p: { draft: { title: string } }) => ({ event: view(++id, { title: p.draft.title }), undo: "u", occurrenceKey: null }) });
    const saves = () => f.calls.filter(([m]) => m === "calendar.save").length;
    const start = () => f.edit.newEvent({ startMs: NINE, endMs: NINE + 3_600_000 });
    // untouched, a click away lets it go
    await start();
    expect(f.edit.unsaved()).toBe(false);
    await f.edit.leaveEditing();
    expect([saves(), f.editing.get().editing]).toEqual([0, null]);
    // Add event keeps it as it is
    await start();
    await f.edit.leaveEditing(true);
    expect([saves(), f.editing.get().editing, f.said.at(-1)!.text]).toEqual([1, null, "Added “New event”"]);
    // a guest typed is never dropped by leaving, and isn't saved before that
    await start();
    f.edit.edit({ guests: [{ email: "ana@example.org", name: null }] });
    expect(await f.edit.saveEditing()).toBe(false);
    expect([saves(), f.edit.unsaved()]).toEqual([1, true]);
    await f.edit.leaveEditing();
    expect([saves(), f.editing.get().editing]).toEqual([2, null]);
    expect(f.calls.filter(([m]) => m === "calendar.save").at(-1)![1]).toMatchObject({ draft: { title: "", guests: [{ email: "ana@example.org", name: null }] } });
  });

  it("a close that couldn't save leaves no mark: what was typed taken out again, the event is let go (Codex, plan 531)", async () => {
    const f = fixture({ "calendar.save": () => ({ event: view(7), undo: "u", occurrenceKey: null }) });
    await f.edit.newEvent({ startMs: NINE, endMs: NINE + 3_600_000 });
    f.edit.edit({ meetingUrl: "javascript:invalid" });
    await f.edit.leaveEditing();
    expect(f.editing.get().editing).not.toBeNull();
    f.edit.edit({ meetingUrl: null });
    expect(await f.edit.saveEditing()).toBe(false);
    await f.edit.leaveEditing();
    expect([f.calls.filter(([m]) => m === "calendar.save"), f.editing.get().editing]).toEqual([[], null]);
  });

  it("omits an untouched meeting link so a rename cannot overwrite another client's change", async () => {
    const f = fixture({
      "calendar.event": () => view(7, { meetingUrl: "https://zoom.us/j/123" }),
      "calendar.save": () => ({ event: view(7, { title: "New", meetingUrl: "https://zoom.us/j/456" }), undo: "u", occurrenceKey: null }),
    });
    await f.edit.openInstance({ eventId: 7, occurrenceKey: "", recurring: false });
    f.edit.edit({ title: "New" });
    await f.edit.saveEditing();
    expect(f.calls.find(([m]) => m === "calendar.save")![1]).not.toHaveProperty("draft.meetingUrl");
    expect(f.editing.get().editing?.draft.meetingUrl).toBe("https://zoom.us/j/456");
  });

  it.each([true, false])("can close an unchanged occurrence across the repeated hour (writable %s)", async (writable) => {
    const time = (clock: string) => ({ kind: "zoned" as const, local: "2026-11-01T" + clock, zone: "America/New_York" });
    const f = fixture({ "calendar.event": () => view(7, {
      start: time("01:45"), end: time("01:15"), writable, rrule: "FREQ=WEEKLY",
    }) });
    await f.edit.openInstance({ eventId: 7, occurrenceKey: "20261101T054500Z", recurring: true });
    await f.edit.leaveEditing();
    expect(f.editing.get().editing).toBeNull();
    expect(f.calls.some(([m]) => m === "calendar.save")).toBe(false);
  });

  it("keeps an invalid end date local across dismissal, then saves the corrected date once", async () => {
    const later = { kind: "zoned" as const, local: "2027-03-08T10:00", zone: "UTC" };
    const f = fixture({
      "calendar.event": () => view(7),
      "calendar.save": () => ({ event: view(7, { end: later }), undo: "u", occurrenceKey: null }),
    });
    await f.edit.openInstance({ eventId: 7, occurrenceKey: "", recurring: false });
    f.edit.edit({ end: { ...later, local: "2027-02-28T10:00" } });
    await f.edit.leaveEditing();
    expect(f.calls.filter(([m]) => m === "calendar.save")).toHaveLength(0);
    expect(f.editing.get().editing?.draft.end).toMatchObject({ local: "2027-02-28T10:00" });
    f.edit.edit({ end: later });
    await f.edit.leaveEditing();
    expect(f.calls.filter(([m]) => m === "calendar.save")).toHaveLength(1);
    expect(f.editing.get().editing).toBeNull();
  });

  it.each([false, true])("blur and Save share the creation and its Undo (repeating %s)", async (recurring) => {
    const repeat = recurring ? { freq: "weekly" as const, interval: 1 } : null;
    const f = fixture({
      "calendar.save": () => ({ event: view(7, { repeat, rrule: repeat && "FREQ=WEEKLY" }), undo: "create", occurrenceKey: null }),
      "calendar.undo": () => true,
      "calendar.event": () => null,
    });
    await f.edit.newEvent({ startMs: NINE, endMs: NINE + 3_600_000 });
    f.edit.edit({ title: "E7", repeat });
    const blur = f.edit.saveEditing();
    const done = f.edit.saveEditing();
    expect(await Promise.all([blur, done])).toEqual([true, true]);
    expect(f.calls.filter(([method]) => method === "calendar.save")).toHaveLength(1);
    expect(f.editing.get().scopeAsk).toBeNull();
    await f.said[0]!.undo!();
    expect(f.calls).toContainEqual(["calendar.undo", { token: "create" }]);
    expect(f.editing.get().editing).toBeNull();
  });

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

  describe("an occurrence found for a series reached with none (Astra's verification of the phone tab's fixes, #1)", () => {
    const at = (day: number) => `2027-03-${String(day).padStart(2, "0")}T09:00`;
    const keyOf = (day: number) => `202703${String(day).padStart(2, "0")}T090000Z`;
    /** E7, weekly from March 1 (as another device made it): each occurrence read in its own times, as the backend does */
    function weekly() {
      const series = view(7, { rrule: "FREQ=WEEKLY", repeat: { freq: "weekly", interval: 1 }, start: { kind: "zoned", local: at(1), zone: "UTC" }, end: { kind: "zoned", local: at(1).replace("T09", "T10"), zone: "UTC" } });
      const occurrence = (key: string | undefined) => {
        const day = key ? Number(key.slice(6, 8)) : 1;
        return { ...series, start: { kind: "zoned" as const, local: at(day), zone: "UTC" }, end: { kind: "zoned" as const, local: at(day).replace("T09", "T10"), zone: "UTC" } };
      };
      const range = (p: { fromMs: number; toMs: number }) =>
        [1, 8, 15, 22].map((d): CalendarInstance => ({ eventId: 7, occurrenceKey: keyOf(d), calendarId: 1, startMs: Date.UTC(2027, 2, d, 9), endMs: Date.UTC(2027, 2, d, 10), allDay: false, title: "E7", location: null, status: "confirmed", myAnswer: null, busy: true, recurring: true })).filter((i) => i.startMs >= p.fromMs && i.startMs < p.toMs);
      return { series, occurrence, range };
    }

    it("undoing a series move restores the original occurrence for the next single edit", async () => {
      const w = weekly();
      const nine = keyOf(8);
      const ten = nine.replace("T09", "T10");
      const moved = { ...w.occurrence(nine), start: w.occurrence(nine).end };
      const f = fixture({
        "calendar.event": (p: { occurrenceKey: string }) => p.occurrenceKey === ten ? moved : w.occurrence(p.occurrenceKey),
        "calendar.save": () => ({ event: moved, undo: "u", occurrenceKey: ten }),
        "calendar.undo": () => true,
      });
      await f.edit.openInstance({ eventId: 7, occurrenceKey: nine, recurring: true });
      f.edit.edit({ start: moved.start });
      await f.edit.saveEditing("all");
      expect(f.editing.get().editing?.occurrenceKey).toBe(ten);
      await f.said.at(-1)!.undo!();
      expect(f.editing.get().editing?.draft.start).toMatchObject({ local: at(8) });
      f.edit.edit({ title: "Only Monday" });
      await f.edit.saveEditing("this");
      expect(f.calls.at(-1)?.[1]).toMatchObject({ occurrenceKey: nine, scope: "this" });
    });

    it.each([true, false])("switching never replaces a pending question or a failed save (weekly %s)", async (recurring) => {
      const f = fixture({
        "calendar.event": () => recurring ? weekly().series : view(7),
        "calendar.save": () => { throw new Error("offline"); },
      });
      await f.edit.openInstance({ eventId: 7, occurrenceKey: keyOf(1), recurring });
      f.edit.edit({ notes: "Unfinished" });
      await f.edit.openInstance({ eventId: 8, occurrenceKey: "", recurring: false });
      expect(f.editing.get()).toMatchObject({ editing: { draft: { notes: "Unfinished" } }, scopeAsk: recurring ? { action: "save" } : null });
    });

    it("made weekly from an earlier day while one day's is open: the fields are that day's, and Only this one renames it there, never moves it onto the first", async () => {
      const w = weekly();
      let made = false;
      const f = fixture({
        "calendar.event": (p: { occurrenceKey?: string }) => (made ? w.occurrence(p.occurrenceKey) : view(7, { start: { kind: "zoned", local: at(8), zone: "UTC" }, end: { kind: "zoned", local: at(8).replace("T09", "T10"), zone: "UTC" } })),
        "calendar.range": w.range,
        "calendar.save": (p: { draft: { title: string } }) => ({ event: { ...w.occurrence(keyOf(8)), title: p.draft.title }, undo: "s", occurrenceKey: keyOf(8) }),
      });
      await f.edit.openInstance({ eventId: 7, occurrenceKey: "", recurring: false, startMs: Date.UTC(2027, 2, 8, 9) });
      made = true;
      await f.edit.rereadOpen();
      expect(f.editing.get().editing).toMatchObject({ recurring: true, occurrenceKey: keyOf(8), draft: { start: { local: at(8) } } });
      f.edit.edit({ title: "Renamed" });
      await f.edit.saveEditing();
      await f.edit.answerScope("this");
      expect(f.calls.find(([m]) => m === "calendar.save")?.[1]).toMatchObject({ id: 7, occurrenceKey: keyOf(8), scope: "this", draft: { title: "Renamed", start: { local: at(8) }, end: { local: at(8).replace("T09", "T10") } } });
    });

    it("opened, or moved, from a list read before it was made repeating: the occurrence shown there, so Only this one can be done", async () => {
      const w = weekly();
      const f = fixture({ "calendar.event": (p: { occurrenceKey?: string }) => w.occurrence(p.occurrenceKey), "calendar.range": w.range, "calendar.save": () => ({ event: w.occurrence(keyOf(15)), undo: "s", occurrenceKey: keyOf(15) }) });
      // (the list still has it as one event, on the 15th)
      const stale: CalendarInstance = { eventId: 7, occurrenceKey: "", calendarId: 1, startMs: Date.UTC(2027, 2, 15, 9), endMs: Date.UTC(2027, 2, 15, 10), allDay: false, title: "E7", location: null, status: "confirmed", myAnswer: null, busy: true, recurring: false };
      await f.edit.openInstance(stale);
      expect(f.editing.get().editing).toMatchObject({ recurring: true, occurrenceKey: keyOf(15), draft: { start: { local: at(15) } } });
      f.edit.closeEditing();
      await f.edit.retime(stale, Date.UTC(2027, 2, 15, 11), Date.UTC(2027, 2, 15, 12));
      expect(f.editing.get().scopeAsk).toEqual({ action: "save" });
      await f.edit.answerScope("this");
      expect(f.calls.find(([m]) => m === "calendar.save")?.[1]).toMatchObject({ id: 7, occurrenceKey: keyOf(15), scope: "this", draft: { start: { local: "2027-03-15T11:00" } } });
    });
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

  it("rechecks unsent invitations after undo restores a removed guest with the editor closed", async () => {
    const pending = view(1, {
      canInvite: true, attendees: [{ email: "ada@example.org", name: null, answer: "unknown", optional: false }],
      invites: { state: "unsent", sentTo: [], from: "me@example.org", revision: "1", ops: [], again: false },
    });
    const f = fixture({ "calendar.event": () => pending, "calendar.save": () => ({ event: view(1), undo: "u", occurrenceKey: null }), "calendar.undo": () => true });
    await f.edit.openInstance({ eventId: 1, occurrenceKey: "", recurring: false });
    f.edit.edit({ guests: [] });
    await f.edit.leaveEditing();
    expect(f.editing.get().editing).toBeNull();
    expect(f.recheckInvitations).not.toHaveBeenCalled();
    await f.said.at(-1)!.undo!();
    expect(f.recheckInvitations).toHaveBeenCalledWith(1, 1);
  });

  it.each(["read", "save"])("Undo restores the time when a reread overlaps the save, the %s answering first (plan 529)", async (first) => {
    const at = (local: string) => ({ kind: "zoned" as const, local, zone: "UTC" });
    // the backend keeps seconds, the time field doesn't write them
    const old = view(1, { start: at("2027-03-01T09:30:00"), end: at("2027-03-01T10:00:00") });
    const moved = view(1, { start: at("2027-03-01T08:30:00"), end: at("2027-03-01T09:00:00") });
    let stored = old;
    let reread: Promise<void> | undefined;
    const f = fixture({
      "calendar.event": () => stored,
      "calendar.save": async () => {
        stored = moved;
        reread = f.edit.rereadOpen();
        if (first === "read") await reread;
        return { event: moved, undo: "u", occurrenceKey: null };
      },
      "calendar.undo": () => { stored = old; return true; },
    });
    await f.edit.openInstance({ eventId: 1, occurrenceKey: "", recurring: false });
    f.edit.edit({ start: at("2027-03-01T08:30"), end: at("2027-03-01T09:00") });
    await f.edit.saveEditing();
    await reread;
    f.edit.edit({ notes: "typed after" });
    await f.said.at(-1)!.undo!();
    expect(f.editing.get().editing!.draft).toMatchObject({ start: old.start, end: old.end, notes: "typed after" });
    f.edit.edit({ notes: null });
    expect(unsavedIn(f.editing.get().editing!)).toBe(false);
  });

  it("Undo refreshes its own opening and keeps notes typed since saving", async () => {
    const f = fixture({ "calendar.event": (p: { id: number }) => view(p.id), "calendar.save": (p: { draft: { title: string } }) => ({ event: view(1, { title: p.draft.title }), undo: "s", occurrenceKey: null }), "calendar.undo": () => true });
    await f.edit.openInstance({ eventId: 1, occurrenceKey: "", recurring: false });
    f.edit.edit({ title: "Renamed" });
    await f.edit.saveEditing();
    f.edit.edit({ notes: "Keep these" });
    await f.said.at(-1)!.undo!();
    expect(f.editing.get().editing?.draft).toMatchObject({ title: view(1).title, notes: "Keep these" });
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

  it("notes typed in an event read again as read only are kept and said, never let go by closing; discarded, it closes (Astra's verification of the phone tab's fixes, #3)", async () => {
    let event = view(4);
    const f = fixture({ "calendar.event": () => event });
    await f.edit.openInstance({ eventId: 4, occurrenceKey: "", recurring: false });
    f.edit.edit({ notes: "Bring the slides" });
    // its calendar became one Terno can't change, elsewhere; the calendars' change reads it again
    event = view(4, { writable: false, location: "Room 2" });
    await f.edit.rereadOpen();
    expect(f.editing.get().editing).toMatchObject({ draft: { notes: "Bring the slides", location: "Room 2" } });
    expect(f.edit.unsaved()).toBe(true);
    expect(strandedIn(f.editing.get().editing!)).toBe(true);
    await f.edit.leaveEditing();
    expect(f.editing.get().editing).toMatchObject({ draft: { notes: "Bring the slides" } });
    expect(f.calls.some(([m]) => m === "calendar.save")).toBe(false);
    await f.edit.openInstance({ eventId: 9, occurrenceKey: "", recurring: false });
    expect(f.editing.get().editing).toMatchObject({ event: { id: 4 }, draft: { notes: "Bring the slides" } });
    f.edit.discardTyped();
    expect(f.edit.unsaved()).toBe(false);
    await f.edit.leaveEditing();
    expect(f.editing.get().editing).toBeNull();
  });

  it("a location emptied where there was none isn't unsaved (nothing to keep)", () => {
    const e = view(5, { writable: false });
    expect(unsavedIn({ event: e, occurrenceKey: null, recurring: false, draft: { ...draftOf(e), location: "", notes: "" }, fresh: false, session: 1 })).toBe(false);
  });
});

describe("actions on the occurrence under the pointer", () => {
  const target: CalendarInstance = {
    eventId: 7, occurrenceKey: "20270301T090000Z", calendarId: 1, startMs: NINE, endMs: NINE + 3_600_000,
    allDay: false, title: "E7", location: null, status: "confirmed", myAnswer: null, busy: true, recurring: true,
  };
  const weekly = view(7, {
    rrule: "FREQ=WEEKLY", repeat: { freq: "weekly", interval: 1 }, alerts: [15], notes: "Bring samples", sourceMessageId: 3,
    canInvite: true, attendees: [{ email: "ada@example.org", name: "Ada", answer: "accepted" }],
    invites: { state: "sent", sentTo: ["ada@example.org"], from: "me@example.org", revision: "1", ops: [], again: false },
  });

  const first = { ...target, eventId: 1, recurring: false, occurrenceKey: "" };
  it("puts the saved time and the clash ahead of a long title, with the original undo", async () => {
    const saved = view(1, {
      title: "A".repeat(180),
      start: { kind: "zoned", local: "2027-03-01T23:45", zone: "UTC" },
      end: { kind: "zoned", local: "2027-03-02T00:45", zone: "UTC" },
    });
    const f = fixture({
      "calendar.event": () => view(1),
      "calendar.range": () => [{ ...target, recurring: false, title: "Night train to Porto, coach four, window seat", startMs: Date.UTC(2027, 2, 1, 22), endMs: Date.UTC(2027, 2, 2, 7) }],
      "calendar.save": () => ({ event: saved, undo: "move", occurrenceKey: null }),
      "calendar.undo": () => true,
    });
    const startMs = Date.UTC(2027, 2, 1, 23, 45), endMs = startMs + 3_600_000;
    await f.edit.retime(first, startMs - 900_000, endMs - 900_000);
    expect(f.said[0]?.text).toBe(`Moved to ${freeTimeText({ startMs, endMs })} · Overlaps “Night train to Porto, coach four, windo…” · ${saved.title}`);
    await f.said[0]!.undo!();
    expect(f.calls).toContainEqual(["calendar.undo", { token: "move" }]);
  });

  it("confirms the moved occurrence when a series beyond the expansion horizon returns its master", async () => {
    const startMs = Date.UTC(2030, 2, 4, 10), endMs = startMs + 3_600_000;
    const oldKey = "20300304T090000Z", key = "20300304T100000Z";
    const occurrence = (hour: number) => view(7, { ...weekly,
      start: { kind: "zoned", zone: "UTC", local: `2030-03-04T${hour === 9 ? "09" : hour}:00` },
      end: { kind: "zoned", zone: "UTC", local: `2030-03-04T${hour + 1}:00` },
    });
    let saved = false;
    const f = fixture({
      "calendar.event": ({ occurrenceKey }: { occurrenceKey: string }) => occurrence(occurrenceKey === key ? 10 : 9),
      "calendar.range": () => saved ? [{ ...target, startMs, endMs, occurrenceKey: key }] : [],
      "calendar.save": () => { saved = true; return { event: weekly, undo: "series", occurrenceKey: null }; },
      "calendar.undo": () => { saved = false; return true; },
    });
    await f.edit.retime({ ...target, occurrenceKey: oldKey, startMs: startMs - 3_600_000, endMs: startMs }, startMs, endMs);
    await f.edit.answerScope("all");
    expect(f.said[0]?.text).toContain(freeTimeText({ startMs, endMs }));
    expect(f.editing.get().editing?.event?.start).toEqual(occurrence(10).start);
    await f.said[0]!.undo!();
    expect(f.editing.get().editing?.event?.start).toEqual(occurrence(9).start);
  });

  it("confirms an inspector resize in Spanish and treats a subsequent buffer edit as a plain save", async () => {
    setLocale("es", es);
    try {
      const f = fixture({
        "calendar.event": () => view(1),
        "calendar.save": ({ draft }: { draft: Partial<CalendarEventView> }) => ({ event: view(1, draft), undo: null, occurrenceKey: null }),
      });
      await f.edit.openInstance(first);
      f.edit.edit({ end: { kind: "zoned", local: "2027-03-01T11:00", zone: "UTC" } });
      await f.edit.saveEditing();
      expect(f.said[0]?.text).toContain("Nuevo horario: " + freeTimeText({ startMs: NINE, endMs: NINE + 7_200_000 }));
      f.edit.edit({ protection: { kind: "busy", before: 10, after: 0, departure: false } });
      await f.edit.saveEditing();
      expect(f.said[1]?.text).toBe("Se guardó «E1»");
    } finally {
      setLocale("en", en);
    }
  });

  function delayed(extra: Record<string, (p: never) => unknown> = {}) {
    let release!: (value: CalendarEventView | null) => void;
    let started!: () => void;
    const read = new Promise<CalendarEventView | null>((resolve) => { release = resolve; });
    const waiting = new Promise<void>((resolve) => { started = resolve; });
    const f = fixture({
      "calendar.event": ({ id }: { id: number }) => {
        if (id !== 7) return view(id);
        started();
        return read;
      },
      "calendar.range": () => [target],
      "calendar.save": () => ({ event: view(1, { title: "Saved" }), undo: "u", occurrenceKey: null }),
      ...extra,
    });
    return { ...f, waiting, release };
  }

  it.each(["cancel", "this", "all"] as const)("a recurring drop stays in place until the scope decision (%s)", async (choice) => {
    const f = fixture({
      "calendar.event": () => weekly,
      "calendar.save": () => ({ event: weekly, undo: "u", occurrenceKey: target.occurrenceKey }),
    });
    await f.edit.retime(target, NINE, NINE + 7_200_000);
    const finish = f.previewDrop.mock.results[0]!.value.finish;
    expect(finish).not.toHaveBeenCalled();
    expect(f.editing.get().scopeAsk).toEqual({ action: "save" });
    if (choice === "cancel") f.edit.cancelScope();
    else await f.edit.answerScope(choice);
    expect(finish).toHaveBeenCalledExactlyOnceWith(choice !== "cancel");
  });

  describe("dragged again while its question waits (plan 475)", () => {
    const HOUR = 3_600_000;
    const series = () => fixture({
      "calendar.event": () => weekly,
      "calendar.save": () => ({ event: weekly, undo: "u", occurrenceKey: target.occurrenceKey }),
    });
    const finish = (f: ReturnType<typeof fixture>, n: number) => f.previewDrop.mock.results[n]!.value.finish;
    const saves = (f: ReturnType<typeof fixture>) => f.calls.filter(([m]) => m === "calendar.save");

    it("asks about where it is now, saved once and there", async () => {
      const f = series();
      await f.edit.retime(target, NINE + HOUR, NINE + 2 * HOUR);
      const { session } = f.editing.get().editing!;
      await f.edit.retime({ ...target, startMs: NINE + HOUR, endMs: NINE + 2 * HOUR }, NINE + 4 * HOUR, NINE + 5 * HOUR);
      expect(finish(f, 0)).toHaveBeenCalledExactlyOnceWith(false);
      expect(finish(f, 1)).not.toHaveBeenCalled();
      // the new place is shown before the last one goes
      expect(f.previewDrop.mock.invocationCallOrder[1]).toBeLessThan(finish(f, 0).mock.invocationCallOrder[0]);
      expect([f.editing.get().scopeAsk, f.editing.get().editing!.session, saves(f)]).toEqual([{ action: "save" }, session, []]);
      await f.edit.answerScope("this");
      expect(finish(f, 1)).toHaveBeenCalledExactlyOnceWith(true);
      expect(saves(f)).toEqual([["calendar.save", expect.objectContaining({ scope: "this", draft: expect.objectContaining({ start: { kind: "zoned", local: "2027-03-01T13:00", zone: "UTC" } }) })]]);
    });

    it("back where it was, the question goes and nothing is saved", async () => {
      const f = series();
      await f.edit.retime(target, NINE + HOUR, NINE + 2 * HOUR);
      await f.edit.retime(target, NINE, NINE + HOUR);
      expect(f.editing.get()).toMatchObject({ scopeAsk: null, editing: { event: { id: 7 }, drop: undefined } });
      expect([finish(f, 0).mock.calls, f.previewDrop.mock.calls.length]).toEqual([[[false]], 1]);
      expect([f.edit.unsaved(), saves(f)]).toEqual([false, []]);
    });

    it("keeps what was typed, and isn't a move alone then", async () => {
      const f = series();
      await f.edit.openInstance(target);
      f.edit.edit({ notes: "Bring the slides" });
      await f.edit.saveEditing();
      await f.edit.retime(target, NINE + HOUR, NINE + 2 * HOUR);
      expect(f.editing.get().editing!.draft).toMatchObject({ notes: "Bring the slides", start: { local: "2027-03-01T10:00" } });
      expect(onlyMoved(f.editing.get().editing!)).toBe(false);
      await f.edit.retime(target, NINE, NINE + HOUR);
      expect(f.editing.get().scopeAsk).toEqual({ action: "save" });
    });

    it("a length dragged keeps a start typed in the card; the two aren't a move alone (Codex)", async () => {
      const f = series();
      await f.edit.openInstance(target);
      f.edit.edit({ start: { kind: "zoned", local: "2027-03-01T09:30", zone: "UTC" } });
      await f.edit.saveEditing();
      await f.edit.retime(target, NINE, NINE + 2 * HOUR);
      expect(f.previewDrop).toHaveBeenLastCalledWith(target, NINE + HOUR / 2, NINE + 2 * HOUR);
      expect(f.editing.get().editing!.draft).toMatchObject({ start: { local: "2027-03-01T09:30" }, end: { local: "2027-03-01T11:00" } });
      expect(onlyMoved(f.editing.get().editing!)).toBe(false);
    });

    it("a length dragged after a move is still a drag alone, until a time is typed over it (Codex)", async () => {
      const f = series();
      await f.edit.retime(target, NINE + HOUR, NINE + 2 * HOUR);
      await f.edit.retime({ ...target, startMs: NINE + HOUR, endMs: NINE + 2 * HOUR }, NINE + HOUR, NINE + 4 * HOUR);
      expect(onlyMoved(f.editing.get().editing!)).toBe(true);
      f.edit.edit({ start: { kind: "zoned", local: "2027-03-01T10:15", zone: "UTC" } });
      expect(onlyMoved(f.editing.get().editing!)).toBe(false);
    });

    it("an answer with nothing left to save leaves no drag behind to hold the next question (Codex)", async () => {
      const f = series();
      await f.edit.retime(target, NINE + HOUR, NINE + 2 * HOUR);
      f.edit.edit(draftOf(weekly));
      await f.edit.answerScope("this");
      expect([f.editing.get().editing!.drop, saves(f)]).toEqual([undefined, []]);
      await f.edit.deleteEditing();
      f.edit.cancelScope();
      expect(f.editing.get().scopeAsk).toBeNull();
    });

    it("a series open on none of its days isn't moved by one of them (Codex)", async () => {
      const f = series();
      await f.edit.retime(target, NINE + HOUR, NINE + 2 * HOUR);
      f.editing.set({ ...f.editing.get(), editing: { ...f.editing.get().editing!, occurrenceKey: null } });
      const { editing } = f.editing.get();
      await f.edit.retime(target, NINE + 3 * HOUR, NINE + 4 * HOUR);
      expect(f.editing.get().editing).toBe(editing);
    });

    it.each(["another event", "a delete's question", "an answer being saved"])("leaves the question alone: %s", async (what) => {
      let release!: () => void;
      const slow = new Promise<void>((resolve) => { release = resolve; });
      const f = fixture({ "calendar.event": () => weekly, "calendar.range": () => [target], "calendar.save": async () => { await slow; return { event: weekly, undo: "u", occurrenceKey: target.occurrenceKey }; } });
      if (what === "a delete's question") await f.edit.actOnInstance(target, "delete");
      else await f.edit.retime(target, NINE + HOUR, NINE + 2 * HOUR);
      const answer = what === "an answer being saved" ? f.edit.answerScope("this") : undefined;
      const { scopeAsk, editing } = f.editing.get();
      const drops = f.previewDrop.mock.calls.length;
      await f.edit.retime(what === "another event" ? { ...target, occurrenceKey: "20270308T090000Z" } : target, NINE + 3 * HOUR, NINE + 4 * HOUR);
      expect(f.editing.get().scopeAsk).toBe(scopeAsk);
      expect(f.editing.get().editing).toBe(editing);
      expect(f.previewDrop).toHaveBeenCalledTimes(drops);
      release();
      await answer;
    });
  });

  it.each(["read", "readonly", "save"])("reverts a refused drop (%s) and keeps a failed save editable", async (failure) => {
    const f = fixture({
      "calendar.event": () => failure === "read" ? null : view(1, { writable: failure !== "readonly" }),
      "calendar.save": () => { throw new Error("Save failed"); },
    });
    await f.edit.retime(first, NINE, NINE + 7_200_000);
    expect(f.previewDrop.mock.results[0]!.value.finish).toHaveBeenCalledExactlyOnceWith(false);
    if (failure === "save") expect(f.editing.get().editing).toMatchObject({ background: false, draft: { end: { local: "2027-03-01T11:00" } } });
    else expect(f.editing.get().editing).toBeNull();
  });

  it("a resize behind a move follows the single event through its changed time key", async () => {
    let release!: () => void;
    const slow = new Promise<void>((resolve) => { release = resolve; });
    const moved = { ...first, occurrenceKey: "10", startMs: NINE + 3_600_000, endMs: NINE + 7_200_000 };
    const f = fixture({
      "calendar.event": () => view(1),
      "calendar.save": async () => {
        await slow;
        f.shown.set({ ...f.shown.get(), instances: [moved] });
        return { event: view(1), undo: "u", occurrenceKey: null };
      },
    });
    f.shown.set({ ...f.shown.get(), fromMs: NINE, instances: [first] });
    const move = f.edit.retime(first, moved.startMs, moved.endMs);
    await vi.waitFor(() => expect(f.calls.some(([m]) => m === "calendar.save")).toBe(true));
    const resize = f.edit.retime({ ...moved, occurrenceKey: first.occurrenceKey }, moved.startMs, moved.endMs + 3_600_000);
    release();
    await Promise.all([move, resize]);
    const saves = f.calls.filter(([m]) => m === "calendar.save");
    expect(saves).toHaveLength(2);
    expect(saves[1]![1]).toMatchObject({ draft: { end: { local: "2027-03-01T12:00" } } });
    expect(f.editing.get().editing).toBeNull();
  });

  it("retires the first drop when a second drop overtakes its read, before the first answer arrives", async () => {
    let release!: (event: CalendarEventView) => void;
    const slow = new Promise<CalendarEventView>((resolve) => { release = resolve; });
    const f = fixture({
      "calendar.event": vi.fn().mockReturnValueOnce(slow).mockReturnValue(view(1)),
      "calendar.save": () => ({ event: view(1), undo: "u", occurrenceKey: null }),
    });
    const old = f.edit.retime(first, NINE, NINE + 7_200_000);
    await f.edit.retime(first, NINE, NINE + 10_800_000);
    expect(f.previewDrop.mock.results[0]!.value.finish).toHaveBeenCalledExactlyOnceWith(false);
    expect(f.previewDrop.mock.results[1]!.value.finish).toHaveBeenCalledExactlyOnceWith(true);
    release(view(1));
    await old;
    expect(f.calls.filter(([m]) => m === "calendar.save")).toHaveLength(1);
  });

  it("Escape cannot roll back a series drop after its chosen save is in flight", async () => {
    let release!: () => void;
    const slow = new Promise<void>((resolve) => { release = resolve; });
    const f = fixture({
      "calendar.event": () => weekly,
      "calendar.save": async () => {
        await slow;
        return { event: weekly, undo: "u", occurrenceKey: target.occurrenceKey };
      },
    });
    await f.edit.retime(target, NINE, NINE + 7_200_000);
    const saving = f.edit.answerScope("this");
    await vi.waitFor(() => expect(f.calls.some(([m]) => m === "calendar.save")).toBe(true));
    f.edit.cancelScope();
    const finish = f.previewDrop.mock.results[0]!.value.finish;
    expect(finish).not.toHaveBeenCalled();
    release();
    await saving;
    expect(finish).toHaveBeenCalledExactlyOnceWith(true);
  });

  it.each(["click", "menu", "drag"])("keeps the saved editor and selection until a %s replacement is ready", async (via) => {
    const f = delayed();
    await f.edit.openInstance(first);
    f.edit.edit({ title: "Saved" });
    const sessions: (number | undefined)[] = [];
    f.editing.subscribe(() => sessions.push(f.editing.get().editing?.session));
    const swap = via === "click" ? f.edit.openInstance(target) : via === "menu" ? f.edit.actOnInstance(target, "open") : f.edit.retime(target, NINE, NINE + 7_200_000);
    await f.waiting;
    expect(f.editing.get().editing?.event?.title).toBe("Saved");
    expect(f.shown.get().selected?.eventId).toBe(1);
    f.release(weekly);
    await swap;
    expect(f.editing.get().editing?.event?.id).toBe(7);
    expect(f.shown.get().selected?.eventId).toBe(7);
    expect(sessions).not.toContain(undefined);
  });

  it.each(["close", "type", "another", "new", "missing"] as const)("a late result respects the current choice (%s)", async (next) => {
    const f = delayed();
    await f.edit.openInstance(first);
    const swap = f.edit.openInstance(target);
    await f.waiting;
    if (next === "close") await f.edit.leaveEditing();
    if (next === "type") f.edit.edit({ title: "Still typing" });
    if (next === "another") await f.edit.openInstance({ ...first, eventId: 3 });
    if (next === "new") await f.edit.newEvent();
    f.release(next === "missing" ? null : weekly);
    await swap;
    const expected = { close: undefined, type: "Still typing", another: "E3", new: "", missing: "E1" };
    expect(f.editing.get().editing?.draft.title).toBe(expected[next]);
    expect(f.error).toHaveBeenCalledTimes(next === "missing" ? 1 : 0);
  });

  it("a drag finishing its save leaves the next click in charge", async () => {
    let release!: () => void;
    const saving = new Promise<void>((resolve) => { release = resolve; });
    let started!: () => void;
    const waiting = new Promise<void>((resolve) => { started = resolve; });
    const f = fixture({
      "calendar.event": ({ id }: { id: number }) => view(id),
      "calendar.save": async ({ draft }: { draft: ReturnType<typeof draftOf> }) => {
        started();
        await saving;
        return { event: view(1, { start: draft.start, end: draft.end }), occurrenceKey: null, undo: "u" };
      },
    });
    const drag = f.edit.retime(first, NINE, NINE + 7_200_000);
    await waiting;
    const click = f.edit.openInstance({ ...first, eventId: 3 });
    release();
    await Promise.all([drag, click]);
    expect(f.editing.get().editing?.event?.id).toBe(3);
    expect(f.shown.get().selected?.eventId).toBe(3);
  });

  it.each([true, false])("a deletion landing mid-switch defers cleanup until the new read succeeds or fails (%s)", async (found) => {
    let finish!: () => void;
    const deleted = new Promise<void>((resolve) => { finish = resolve; });
    const f = delayed({ "calendar.delete": async () => { await deleted; return { undo: "u" }; } });
    await f.edit.openInstance(first);
    const remove = f.edit.deleteEditing();
    const click = f.edit.openInstance(target);
    await f.waiting;
    finish();
    await remove;
    expect(f.editing.get().editing?.event?.id).toBe(1);
    f.release(found ? weekly : null);
    await click;
    expect(f.editing.get().editing?.event?.id).toBe(found ? 7 : undefined);
  });

  it("a first click cannot open over a different week", async () => {
    const f = delayed();
    const click = f.edit.openInstance(target);
    await f.waiting;
    f.shown.set({ ...f.shown.get(), anchor: NINE + 7 * 86_400_000, instances: [] });
    f.release(weekly);
    await click;
    expect(f.editing.get().editing).toBeNull();
  });

  it.each([true, false])("after a range refresh only the requested occurrence matters, still present = %s", async (present) => {
    const f = delayed();
    f.shown.set({ ...f.shown.get(), fromMs: NINE, toMs: NINE + 86_400_000, instances: [first, target] });
    await f.edit.openInstance(first);
    const click = f.edit.openInstance(target);
    await f.waiting;
    f.shown.set({ ...f.shown.get(), selected: null, instances: present ? [target] : [] });
    f.release(weekly);
    await click;
    expect(f.editing.get().editing?.event?.id).toBe(present ? 7 : 1);
  });

  it("resuming local input cancels an in-flight menu action, including its error", async () => {
    const f = delayed();
    await f.edit.openInstance(first);
    const opening = f.edit.actOnInstance(target, "open");
    await f.waiting;
    f.edit.cancelSwitch();
    f.release(null);
    await opening;
    expect(f.error).not.toHaveBeenCalled();
    expect(f.editing.get().editing?.event?.id).toBe(1);
  });

  it("never displaces a draft on a refused save or a recurrence question", async () => {
    for (const event of [view(7), weekly]) {
      const f = fixture({ "calendar.event": () => event, "calendar.save": () => { throw new Error("Offline"); } });
      await f.edit.openInstance(target);
      f.edit.edit({ title: "Unsaved" });
      await f.edit.openInstance(first);
      expect(f.editing.get().editing?.draft.title).toBe("Unsaved");
      expect(f.editing.get().scopeAsk).toEqual(event.rrule ? { action: "save" } : null);
      expect(f.calls).not.toContainEqual(["calendar.event", { id: 1, occurrenceKey: undefined }]);
    }
  });

  it("duplicates one occurrence as a draft, without copying invitations, repetition or mail links", async () => {
    const f = fixture({ "calendar.event": () => weekly, "calendar.range": () => [target] });
    await f.edit.actOnInstance(target, "duplicate");
    expect(f.calls).toContainEqual(["calendar.event", { id: 7, occurrenceKey: target.occurrenceKey }]);
    expect(f.editing.get().editing).toMatchObject({ event: null, recurring: false, fresh: true });
    expect(f.editing.get().editing?.draft).toEqual({
      calendarId: 1, title: "E7", location: null, notes: "Bring samples", start: weekly.start, end: weekly.end, allDay: false, alerts: [15], busy: true,
    });
    expect(f.calls.map(([m]) => m)).toEqual(["calendar.event", "calendar.range"]);
  });

  it("keeps a single scope question across fields and accepts one answer while saving", async () => {
    let release!: () => void;
    const delay = new Promise<void>((resolve) => { release = resolve; });
    const f = fixture({
      "calendar.event": () => weekly,
      "calendar.save": async () => {
        await delay;
        return { event: { ...weekly, location: "Pier 9", notes: "Meet at 6" }, occurrenceKey: target.occurrenceKey, undo: null };
      },
    });
    await f.edit.openInstance(target);
    f.edit.edit({ location: "Pier 9" });
    await f.edit.saveEditing();
    const question = f.editing.get().scopeAsk;
    f.edit.edit({ notes: "Meet at 6" });
    await f.edit.saveEditing();
    expect(f.editing.get().scopeAsk).toBe(question);
    const saving = f.edit.answerScope("all");
    const second = f.edit.answerScope("this");
    f.edit.cancelScope();
    expect(f.editing.get().scopeAsk).toMatchObject({ saving: true });
    release();
    await Promise.all([saving, second]);
    expect(f.calls.filter(([m]) => m === "calendar.save")).toEqual([
      ["calendar.save", expect.objectContaining({ scope: "all", draft: expect.objectContaining({ location: "Pier 9", notes: "Meet at 6" }) })],
    ]);
    expect(f.editing.get().scopeAsk).toBeNull();
  });

  it.each([true, false])("settles a submitted question in its own Space after leaving (success %s)", async (success) => {
    let release!: () => void;
    const delay = new Promise<void>((resolve) => { release = resolve; });
    const f = fixture({
      "calendar.event": () => weekly,
      "calendar.save": async () => {
        await delay;
        if (!success) throw new Error("Offline");
        return { event: { ...weekly, notes: "Call sheet" }, occurrenceKey: target.occurrenceKey, undo: null };
      },
    });
    await f.edit.openInstance(target);
    f.edit.edit({ notes: "Call sheet" });
    await f.edit.saveEditing();
    const saving = f.edit.answerScope("all");
    f.suspended.set(f.editing.get());
    f.editing.set(NOT_EDITING);
    release();
    await saving;
    expect(f.editing.get()).toEqual(NOT_EDITING);
    expect(f.suspended.get().scopeAsk).toEqual(success ? null : { action: "save" });
    expect(f.suspended.get().editing?.event?.notes).toBe(success ? "Call sheet" : weekly.notes);
    expect(f.suspended.get().editing?.draft.notes).toBe("Call sheet");
  });

  it("keeps time protection when duplicating a single occurrence", async () => {
    const protection = { kind: "away", before: 0, after: 0, departure: false } as const;
    const f = fixture({ "calendar.event": () => ({ ...weekly, protection }), "calendar.range": () => [target] });
    await f.edit.actOnInstance(target, "duplicate");
    expect(f.editing.get().editing?.draft.protection).toEqual(protection);
  });

  it("checks the series for a guest update after removing an invited occurrence", async () => {
    const f = fixture({ "calendar.event": () => weekly, "calendar.range": () => [target], "calendar.delete": () => ({ undo: "d" }) });
    await f.edit.openInstance(target);
    await f.edit.deleteEditing();
    expect(f.recheckInvitations).not.toHaveBeenCalled();
    await f.edit.answerScope("this");
    expect(f.recheckInvitations).toHaveBeenCalledWith(weekly.id, weekly.calendarId);
  });

  it("uses the scope and guest questions before deleting a series", async () => {
    const f = fixture({ "calendar.event": () => weekly, "calendar.range": () => [target] });
    await f.edit.actOnInstance(target, "delete");
    expect(f.editing.get().scopeAsk).toMatchObject({ action: "delete" });
    await f.edit.answerScope("all");
    expect(f.editing.get().scopeAsk).toMatchObject({ action: "tell", scope: "all" });
    expect(f.calls.some(([m]) => m === "calendar.delete" || m === "calendar.tellGuests")).toBe(false);
  });

  it("keeps the original editor when leaving needs an answer", async () => {
    const f = fixture({ "calendar.event": () => weekly });
    await f.edit.openInstance(target);
    f.edit.edit({ title: "Still here" });
    await f.edit.actOnInstance({ ...target, eventId: 9 }, "delete");
    expect(f.editing.get().editing?.draft.title).toBe("Still here");
    expect(f.editing.get().scopeAsk).toEqual({ action: "save" });
    expect(f.calls.map(([m]) => m)).toEqual(["calendar.event"]);
  });

  it("refuses read-only and stale targets, even if the series still resolves by key", async () => {
    for (const [event, hits] of [[{ ...weekly, writable: false }, [target]], [weekly, []], [weekly, [{ ...target, startMs: NINE + 1 }]]] as const) {
      const f = fixture({ "calendar.event": () => event, "calendar.range": () => hits });
      await f.edit.actOnInstance(target, "delete");
      await f.edit.actOnInstance(target, "duplicate");
      expect(f.error).toHaveBeenCalledTimes(2);
      expect(f.editing.get()).toEqual(NOT_EDITING);
      expect(f.calls.some(([m]) => m === "calendar.delete")).toBe(false);
    }
  });

  it("opens read-only events but never an excluded occurrence", async () => {
    const f = fixture({ "calendar.event": () => ({ ...weekly, writable: false }), "calendar.range": () => [target] });
    await f.edit.actOnInstance({ ...target, occurrenceKey: "removed" }, "open");
    expect(f.editing.get().editing).toBeNull();
    await f.edit.actOnInstance(target, "open");
    expect(f.editing.get().editing?.event?.writable).toBe(false);
  });

  it("rechecks a deletion when an occurrence disappears before confirmation", async () => {
    let recurring = true;
    const f = fixture({
      "calendar.event": () => recurring ? weekly : view(7),
      "calendar.range": () => recurring ? [target] : [],
    });
    await f.edit.actOnInstance(target, "delete");
    recurring = false;
    await f.edit.rereadOpen();
    await f.edit.answerScope("this");
    expect(f.calls.some(([m]) => m === "calendar.delete")).toBe(false);
    expect(f.editing.get().scopeAsk).toBeNull();
    expect(f.error).toHaveBeenCalledOnce();
  });

  it.each([true, false])("a later menu action supersedes the first, first responds first = %s", async (first) => {
    const a = { ...target, recurring: false, occurrenceKey: "" };
    const b = { ...a, eventId: 8 };
    const pending = new Map<number, () => void>();
    const f = fixture({
      "calendar.event": ({ id }: { id: number }) => new Promise((resolve) => pending.set(id, () => resolve(view(id)))),
      "calendar.range": () => [a, b],
    });
    const earlier = f.edit.actOnInstance(a, "delete");
    const later = f.edit.actOnInstance(b, "duplicate");
    pending.get(first ? 7 : 8)!();
    await (first ? earlier : later);
    pending.get(first ? 8 : 7)!();
    await Promise.all([earlier, later]);
    expect(f.calls.some(([m]) => m === "calendar.delete")).toBe(false);
    expect(f.editing.get().editing?.draft.title).toBe("E8");
  });

  it("preserves both instants when the end falls in the second 1:30 AM", async () => {
    const zone = "America/New_York";
    const day = { ...target, startMs: Date.UTC(2026, 10, 1, 4, 30), endMs: Date.UTC(2026, 10, 1, 6, 30) };
    const f = fixture({
      "calendar.range": () => [day],
      "calendar.event": () => ({ ...weekly, start: { kind: "zoned", zone, local: "2026-11-01T00:30" }, end: { kind: "zoned", zone, local: "2026-11-01T01:30" } }),
      "calendar.save": () => ({ event: view(8), undo: "u", occurrenceKey: null }),
    });
    await f.edit.actOnInstance(day, "duplicate");
    await f.edit.saveEditing();
    const { draft } = f.calls.find(([m]) => m === "calendar.save")![1] as { draft: ReturnType<typeof draftOf> };
    expect(instantOfTime(draft.start, zone)).toBe(day.startMs);
    expect(instantOfTime(draft.end, zone)).toBe(day.endMs);
  });
});

it("keeps a role-only edit through the series scope question", async () => {
  const guest = { email: "guest@example.org", name: null };
  const event = view(7, { canInvite: true, attendees: [{ ...guest, answer: "accepted" }], rrule: "FREQ=WEEKLY", repeat: { freq: "weekly", interval: 1 } });
  const f = fixture({ "calendar.event": () => event, "calendar.save": () => ({ event, undo: "u", occurrenceKey: "20270301T090000Z" }) });
  await f.edit.openInstance({ eventId: 7, occurrenceKey: "20270301T090000Z", recurring: true });
  f.edit.edit({ guests: [{ ...guest, optional: true }] });
  await f.edit.saveEditing();
  expect(f.editing.get().scopeAsk).toEqual({ action: "save" });
  await f.edit.answerScope("all");
  expect(f.calls.find(([m]) => m === "calendar.save")?.[1]).toMatchObject({ scope: "all", draft: { guests: [{ ...guest, optional: true }] } });
});

it("prefers the originating account even when another calendar is visible and refuses a missing source", async () => {
  const calendars = [STATE.calendars[0]!, { ...STATE.calendars[0]!, id: 2, accountId: 8, visible: false }];
  const f = fixture({ "calendar.state": () => ({ ...STATE, calendars }) });
  f.shown.set({ ...f.shown.get(), state: { ...STATE, calendars } });
  expect(await f.edit.newEvent(undefined, { title: "Job" }, 8)).toBe(true);
  expect(f.editing.get().editing?.draft.calendarId).toBe(2);
  f.edit.closeEditing();
  expect(await f.edit.newEvent(undefined, {}, 9)).toBe(false);
  expect(f.editing.get().editing).toBeNull();
});

it("starts a toolbar event on the selected date and keeps explicit slots", async () => {
  const f = fixture({});
  const anchor = new Date(2029, 3, 16).getTime();
  f.shown.set({ ...f.shown.get(), anchor });
  await f.edit.newEvent();
  expect(f.editing.get().editing?.draft.start).toMatchObject({ local: expect.stringMatching(/^2029-04-16T/) });
  await f.edit.newEvent({ startMs: NINE, endMs: NINE + 3_600_000 });
  expect(f.editing.get().editing?.draft.start).toMatchObject({ local: "2027-03-01T09:00" });
});

it("defaults new all-day events to Free and follows the toggle across autosave until a status is chosen", async () => {
  const f = fixture({ "calendar.save": () => ({ event: view(7), occurrenceKey: null, undo: "u" }) });
  await f.edit.newEvent({ startMs: NINE, endMs: NINE + 3_600_000 });
  f.edit.edit({ title: "Festival" });
  expect(await f.edit.saveEditing()).toBe(true);
  const busy = () => f.editing.get().editing?.draft.busy;
  f.edit.edit({ allDay: true });
  expect(busy()).toBe(false);
  f.edit.edit({ allDay: false });
  expect(busy()).toBe(true);
  f.edit.edit({ busy: true });
  f.edit.edit({ allDay: true });
  expect(busy()).toBe(true);

  const month = fixture({});
  const startMs = Date.UTC(2027, 2, 1);
  await month.edit.newEvent({ allDay: true, startMs, endMs: startMs + 86_400_000 });
  expect(month.editing.get().editing?.draft.busy).toBe(false);
  month.edit.edit({ busy: false });
  month.edit.edit({ allDay: false });
  expect(month.editing.get().editing?.draft.busy).toBe(false);
});

it("keeps a saved event's status on conversion to all-day", async () => {
  const f = fixture({ "calendar.event": () => view(7, { busy: true }) });
  await f.edit.openInstance({ eventId: 7, occurrenceKey: "", recurring: false });
  f.edit.edit({ allDay: true });
  expect(f.editing.get().editing?.draft.busy).toBe(true);
});

it("does not turn explicitly protected time into free time", async () => {
  const f = fixture({});
  const protection = { kind: "away", before: 0, after: 0, departure: false } as const;
  await f.edit.newEvent({ allDay: true, startMs: NINE, endMs: NINE + 86_400_000 }, { protection });
  expect(f.editing.get().editing?.draft).toMatchObject({ busy: true, protection });
});

it("uses visible defaults but preserves chosen spans, destinations and dates", async () => {
  const f = fixture({}, () => ({ calendarId: 2, duration: 45, reminder: 10, zone: "America/New_York" }));
  const calendars = [...STATE.calendars, { ...STATE.calendars[0]!, id: 2, primary: false }];
  f.shown.set({ ...f.shown.get(), state: { ...STATE, calendars } });
  await f.edit.newEvent();
  const draft = f.editing.get().editing!.draft;
  expect(draft).toMatchObject({ calendarId: 2, alerts: [10], start: { zone: "America/New_York" } });
  expect(instantOfTime(draft.end, "UTC") - instantOfTime(draft.start, "UTC")).toBe(45 * 60_000);
  await f.edit.newEvent({ startMs: NINE, endMs: NINE + 900_000 }, {}, undefined, 1);
  const selected = f.editing.get().editing!.draft;
  expect(selected.calendarId).toBe(1);
  expect(instantOfTime(selected.end, "UTC")).toBe(NINE + 900_000);
  calendars[1]!.visible = false;
  expect(f.edit.defaultCalendarId()).toBe(1);
  await f.edit.newEvent({ startMs: NINE, endMs: NINE + 86400000, allDay: true });
  expect(f.editing.get().editing!.draft.alerts).toBeUndefined();
});
