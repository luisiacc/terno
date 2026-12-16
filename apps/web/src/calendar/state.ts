// Plan 475: the Calendar surface's state in this window, on the shared engine (`@terno/client/calendar/engine`): what's
// shown, the event being edited, the surface switch, and the commands the keys, the palette and the toolbar run. Every
// change is one RPC; each that can be taken back registers an exact Undo (the event as it was, saved again).

import { calendarEngine, NO_CALENDAR, type CalendarShown } from "@terno/client/calendar/engine";
import { dayStart, snapped, wallOf, weekStartFor, type CalendarView } from "@terno/client/calendar/view";
import type { CalendarEventDraft, CalendarEventView, CalendarInstance, CalendarScope, CalendarState } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect } from "react";
import { create } from "zustand";
import { registerUndo, snack } from "~/lib/snack";
import { client } from "~/rpc/connection";


export const useCalendar = create<CalendarShown>(() => NO_CALENDAR);

const weekStart = () => weekStartFor(typeof navigator === "undefined" ? "en-US" : navigator.language);

export const calendar = calendarEngine({
  rpc: client,
  onAttach: (listener) => client.onAttach(listener),
  state: { get: () => useCalendar.getState(), set: (next) => useCalendar.setState(next, true) },
  weekStart,
  error: (message) => snack.error(message),
});

export { weekStart };

/** The surface is up: the engine reads and listens while it shows. */
export function useCalendarRunning(): void {
  useEffect(() => calendar.start(), []);
}

/** Settings → Calendar's list: the calendars, read while the section shows (and kept current by the event). */
export function useCalendarState(enabled: boolean): CalendarState {
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void client.call("calendar.state", {}).then((state) => live && useCalendar.setState({ state }), () => {});
    const off = client.on("calendar", (state) => useCalendar.setState({ state }));
    return () => {
      live = false;
      off();
    };
  }, [enabled]);
  return useCalendar((s) => s.state);
}

export { setSurface } from "~/lib/surface";

// ———————————————————— editing ————————————————————

/** The inspector's event: one being made (no id yet), or one opened (its occurrence, for a series). */
export interface Editing {
  /** the saved event (null: a new one, not saved until it has a title or is kept) */
  event: CalendarEventView | null;
  occurrenceKey: string | null;
  recurring: boolean;
  draft: CalendarEventDraft;
  /** a new event's first field takes the caret */
  fresh: boolean;
}

/** A repeating event's change or delete waits on which occurrences it reaches (asked in the inspector). */
export type ScopeAsk = { action: "save" | "delete" };

export const useEditing = create<{ editing: Editing | null; scopeAsk: ScopeAsk | null }>(() => ({ editing: null, scopeAsk: null }));

const draftOf = (e: CalendarEventView): CalendarEventDraft => ({
  calendarId: e.calendarId,
  title: e.title,
  location: e.location,
  notes: e.notes,
  start: e.start,
  end: e.end,
  allDay: e.allDay,
  repeat: e.rrule && !e.repeat ? undefined : e.repeat,
  alerts: e.alerts,
  busy: e.busy,
});

/** The calendar new events go to: the first one shown that takes events. */
export function defaultCalendarId(): number | null {
  const calendars = useCalendar.getState().state.calendars.filter((c) => c.writable);
  return (calendars.find((c) => c.visible && c.primary) ?? calendars.find((c) => c.visible) ?? calendars[0])?.id ?? null;
}

/** Opens an instance in the inspector (its occurrence for a series). */
export async function openInstance(i: Pick<CalendarInstance, "eventId" | "occurrenceKey" | "recurring">): Promise<void> {
  calendar.select({ eventId: i.eventId, occurrenceKey: i.occurrenceKey });
  const event = await client.call("calendar.event", { id: i.eventId, occurrenceKey: i.recurring ? i.occurrenceKey : undefined });
  if (!event) return;
  // another was opened meanwhile
  const sel = useCalendar.getState().selected;
  if (sel?.eventId !== i.eventId || sel.occurrenceKey !== i.occurrenceKey) return;
  useEditing.setState({ editing: { event, occurrenceKey: i.recurring ? i.occurrenceKey : null, recurring: i.recurring || event.rrule !== null || event.recurrenceId !== "", draft: draftOf(event), fresh: false }, scopeAsk: null });
}

/** A new event in the inspector: from a span dragged on the grid, a day clicked in Month, or `c` (the next hour today). */
export function newEvent(span?: { startMs: number; endMs: number; allDay?: boolean }): void {
  const calendarId = defaultCalendarId();
  if (calendarId === null) return void snack.error(t("calendar.noCalendar"));
  const now = Date.now();
  const anchor = useCalendar.getState().anchor;
  const base = dayStart(now) === dayStart(anchor) || !span ? now : anchor;
  const startMs = span?.startMs ?? snapped(dayStart(base), (new Date(base).getHours() + 1) * 60);
  const endMs = span?.endMs ?? startMs + 3_600_000;
  const allDay = span?.allDay === true;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const draft: CalendarEventDraft = allDay
    ? { calendarId, title: "", start: { kind: "date", date: wallOf(startMs).slice(0, 10) }, end: { kind: "date", date: wallOf(endMs).slice(0, 10) }, allDay: true }
    : { calendarId, title: "", start: { kind: "zoned", local: wallOf(startMs), zone }, end: { kind: "zoned", local: wallOf(endMs), zone }, allDay: false };
  calendar.select(null);
  useEditing.setState({ editing: { event: null, occurrenceKey: null, recurring: false, draft, fresh: true }, scopeAsk: null });
}

export function closeEditing(): void {
  useEditing.setState({ editing: null, scopeAsk: null });
  calendar.select(null);
}

/** An Undo that takes a change back as the backend kept it (the event and its occurrences exactly as they were). */
function undoToken(token: string | null) {
  return token
    ? registerUndo(async () => {
        if (!(await client.call("calendar.undo", { token }))) snack.error(t("calendar.undoGone"));
        closeEditing();
        await calendar.refresh();
      })
    : undefined;
}

/**
 * Saves the inspector's draft. A repeating event first asks which occurrences it reaches (inline, in the inspector); a
 * new one with no title isn't kept. Returns false when nothing was saved.
 */
export async function saveEditing(scope?: CalendarScope): Promise<boolean> {
  const { editing } = useEditing.getState();
  if (!editing) return false;
  const draft = { ...editing.draft, title: editing.draft.title.trim() };
  if (!editing.event && !draft.title) return false;
  if (editing.recurring && editing.event && !scope) {
    useEditing.setState({ scopeAsk: { action: "save" } });
    return false;
  }
  try {
    const before = editing.event;
    const { event: saved, undo: token } = await client.call("calendar.save", { id: before?.id, occurrenceKey: editing.occurrenceKey ?? undefined, scope: editing.recurring ? scope : undefined, draft });
    useEditing.setState((s) => ({ scopeAsk: null, editing: s.editing === editing ? { ...editing, event: saved, occurrenceKey: scope === "this" ? null : editing.occurrenceKey, recurring: saved.rrule !== null || saved.recurrenceId !== "", draft: draftOf(saved), fresh: false } : s.editing }));
    const undo = undoToken(token);
    snack(t(before ? "calendar.saved" : "calendar.added", { title: saved.title || t("calendar.untitled") }), { action: { label: t("common.undo"), undo } });
    await calendar.refresh();
    return true;
  } catch (e) {
    snack.error(e instanceof Error ? e.message : String(e));
    return false;
  }
}

/** Moves or resizes an instance on the grid (a series' occurrence asks first, in the inspector). */
export async function retime(i: CalendarInstance, startMs: number, endMs: number): Promise<void> {
  const event = await client.call("calendar.event", { id: i.eventId, occurrenceKey: i.recurring ? i.occurrenceKey : undefined });
  if (!event || !event.writable) return;
  const zone = event.start.kind === "zoned" ? event.start.zone : Intl.DateTimeFormat().resolvedOptions().timeZone;
  const draft: CalendarEventDraft = event.allDay
    ? { ...draftOf(event), start: { kind: "date", date: wallOf(startMs).slice(0, 10) }, end: { kind: "date", date: wallOf(endMs).slice(0, 10) } }
    : { ...draftOf(event), start: { kind: "zoned", local: wallOfZone(startMs, zone), zone }, end: { kind: "zoned", local: wallOfZone(endMs, zone), zone } };
  const recurring = i.recurring || event.rrule !== null || event.recurrenceId !== "";
  calendar.select({ eventId: i.eventId, occurrenceKey: i.occurrenceKey });
  useEditing.setState({ editing: { event, occurrenceKey: i.recurring ? i.occurrenceKey : null, recurring, draft, fresh: false }, scopeAsk: null });
  await saveEditing();
}

/** An instant as a wall time on a zone's clock (`YYYY-MM-DDTHH:mm`). */
export function wallOfZone(ms: number, zone: string): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** Deletes the open event (a series' occurrence: only it, or all of them), with Undo. */
export async function deleteEditing(scope?: CalendarScope): Promise<void> {
  const { editing } = useEditing.getState();
  if (!editing?.event) return closeEditing();
  const event = editing.event;
  if (editing.recurring && !scope) return void useEditing.setState({ scopeAsk: { action: "delete" } });
  try {
    const { undo: token } = await client.call("calendar.delete", { id: event.id, occurrenceKey: editing.occurrenceKey ?? undefined, scope: editing.recurring ? scope : undefined });
    closeEditing();
    const undo = undoToken(token);
    snack(t("calendar.deleted", { title: event.title || t("calendar.untitled") }), { action: { label: t("common.undo"), undo } });
    await calendar.refresh();
  } catch (e) {
    snack.error(e instanceof Error ? e.message : String(e));
  }
}

/** The answer to "which occurrences": the change or delete that asked goes ahead. */
export function answerScope(scope: CalendarScope): Promise<unknown> {
  const ask = useEditing.getState().scopeAsk;
  if (!ask) return Promise.resolve();
  return ask.action === "delete" ? deleteEditing(scope) : saveEditing(scope);
}

/** Not now: the question goes, and the fields show the event as saved. */
export function cancelScope(): void {
  useEditing.setState((s) => (s.editing?.event ? { scopeAsk: null, editing: { ...s.editing, draft: draftOf(s.editing.event) } } : { scopeAsk: null }));
}

// ———————————————————— the keys' and palette's commands ————————————————————

export const calendarCommands = {
  today: () => calendar.today(),
  next: () => calendar.step(1),
  prev: () => calendar.step(-1),
  view: (view: CalendarView) => calendar.setView(view),
  new: () => newEvent(),
  delete: () => void deleteEditing(),
  close: () => {
    if (useEditing.getState().scopeAsk) return cancelScope();
    if (useEditing.getState().editing) return closeEditing();
  },
};
