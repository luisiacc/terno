import { cell, type Watched } from "@terno/client/autosaved-list";
import { calendarEditing, NOT_EDITING, type CalendarEditing, type EditingState } from "@terno/client/calendar/editing";
import { calendarEngine, inScope, NO_CALENDAR, type CalendarEngine, type CalendarShown } from "@terno/client/calendar/engine";
import { addDays, dayStart, onDay, viewRange, type CalendarView } from "@terno/client/calendar/view";
import type { RpcLike } from "@terno/client/rpc";
import type { CalendarEventView, CalendarInfo, CalendarInstance } from "@terno/core";
import { t } from "@terno/i18n";

/**
 * Plan 475 stage 5: the phone's Calendar, on the client logic the desktop's uses (`@terno/client/calendar/*`): what the
 * tab shows (its engine, reading only while the tab is in front) and the event open in its sheet (the shared editing, with
 * its saves in order, its exact Undo and its questions). One per connection, so another mailbox's are never shown.
 */
export interface PhoneCalendar {
  shown: Watched<CalendarShown>;
  editing: Watched<EditingState>;
  engine: CalendarEngine;
  edit: CalendarEditing;
  /** the accounts the Mail scope's space shows (null: every one): another's calendars aren't read */
  setScope(ids: readonly number[] | null): void;
  scope(): readonly number[] | undefined;
}

export interface PhoneCalendarDeps {
  said(text: string, undo?: (() => Promise<void>) | null): void;
  error(text: string): void;
  zone(): string;
  weekStart(): number;
  now?(): number;
}

/** The phone's views: List (an agenda under a week strip) first, and Day; Month is a sheet over either */
export const PHONE_VIEWS = ["list", "day"] as const satisfies readonly CalendarView[];
export type PhoneView = (typeof PHONE_VIEWS)[number];

export function phoneCalendar(rpc: RpcLike, deps: PhoneCalendarDeps): PhoneCalendar {
  let scope: readonly number[] | undefined;
  const shown = cell<CalendarShown>({ ...NO_CALENDAR, view: "list", anchor: dayStart(deps.now?.() ?? Date.now()) });
  const editing = cell<EditingState>(NOT_EDITING);
  const engine = calendarEngine({ rpc, state: shown, weekStart: deps.weekStart, error: deps.error, scope: () => scope, ...(deps.now && { now: deps.now }) });
  const edit = calendarEditing({ rpc, cell: editing, shown, engine, scope: () => scope, said: deps.said, error: deps.error, zone: deps.zone, ...(deps.now && { now: deps.now }) });
  return {
    shown,
    editing,
    engine,
    edit,
    setScope(ids) {
      const next = ids ?? undefined;
      if (JSON.stringify(next) === JSON.stringify(scope)) return;
      scope = next;
      void engine.rescoped();
    },
    scope: () => scope,
  };
}

/**
 * While the Calendar tab is in front: the engine reads and listens, the backend keeps connected calendars up to date
 * (`calendar.showing`, as the desktop's surface does), and the open event follows what changes, read again at once too
 * (changed elsewhere while the app was behind others, its sheet open: Astra's verification of the phone tab's fixes, #2;
 * what was typed in it stays). The returned stop undoes it.
 */
export function calendarRunning(rpc: RpcLike, c: PhoneCalendar): () => void {
  const stop = c.engine.start();
  const showing = (on: boolean) => void rpc.call("calendar.showing", { showing: on }).catch(() => {});
  showing(true);
  const offChange = rpc.on("calendar", () => void c.edit.rereadOpen());
  void c.edit.rereadOpen().catch(() => {});
  return () => {
    offChange();
    stop();
    showing(false);
  };
}

export type AgendaRow = { kind: "day"; key: string; day: number } | { kind: "event"; key: string; day: number; instance: CalendarInstance };

/** List's rows: each day with events under its heading (as the desktop's List), in order; days with none are left out */
export function agendaRows(days: readonly number[], instances: readonly CalendarInstance[]): AgendaRow[] {
  return days.flatMap((day) => {
    const list = onDay(instances, day);
    return list.length ? [{ kind: "day" as const, key: `d${day}`, day }, ...list.map((instance) => ({ kind: "event" as const, key: `e${day}:${instance.eventId}:${instance.occurrenceKey}`, day, instance }))] : [];
  });
}

/** The week strip's days: the week holding `day` */
export const weekDays = (day: number, weekStart: number): number[] => viewRange("week", day, weekStart).days;

/** The days among `days` that have an event (the week strip's and the Month sheet's dots) */
export function busyDays(days: readonly number[], instances: readonly CalendarInstance[]): Set<number> {
  return new Set(days.filter((d) => onDay(instances, d).length > 0));
}

/** The Month sheet's six weeks around a day, and the range to read for them */
export const monthDays = (day: number, weekStart: number) => viewRange("month", day, weekStart, true);

/** A swipe on the strip or the day: a week, or a day, on */
export const swiped = (view: PhoneView, anchor: number, direction: 1 | -1): number => addDays(dayStart(anchor), (view === "day" ? 1 : 7) * direction);

/** The provider a calendar mirrors, by name (null: Terno's own) */
export function providerName(calendar: Pick<CalendarInfo, "source"> | undefined): string | null {
  if (calendar?.source === "google") return t("calendar.provider.google");
  if (calendar?.source === "graph") return t("calendar.provider.outlook");
  return null;
}

/**
 * The calendars an event can be put in from here: those Terno can change, of the space's accounts (and of no account), as
 * the desktop's inspector offers them (Astra's review of stage 5's phone tab, #10).
 */
export const choosableCalendars = (calendars: readonly CalendarInfo[], scope: readonly number[] | undefined): CalendarInfo[] => calendars.filter((c) => c.writable && inScope(c, scope));

/**
 * Why an event can't be changed here, in the desktop's words: a provider's event with guests (or someone else's) is
 * changed in its own calendar; anything else in a calendar Terno can't change says so. Null when it can be changed.
 */
export function readonlyReason(event: Pick<CalendarEventView, "writable" | "calendarId" | "meeting">, calendars: readonly CalendarInfo[]): string | null {
  if (event.writable) return null;
  const home = calendars.find((c) => c.id === event.calendarId);
  const provider = providerName(home);
  // (an online meeting: its joining details are the provider's to keep)
  return home?.writable && provider ? t(event.meeting ? "calendar.providerMeeting" : "calendar.providerReadonly", { provider }) : t("calendar.refused.readonly");
}

/** How far a finger goes sideways before a swipe turns the strip or the day (a flick needs less) */
export const SWIPE_DISTANCE = 60;
const FLICK_SPEED = 500;

/**
 * A sideways swipe let go: the next stretch (finger to the left), the one before (to the right), or none. A worklet: the
 * gesture asks it on the UI thread (Astra's review of stage 5's phone tab, #2).
 */
export function swipeStep(translationX: number, velocityX: number): 1 | -1 | 0 {
  "worklet";
  const far = Math.abs(translationX) >= SWIPE_DISTANCE || (Math.abs(translationX) >= SWIPE_DISTANCE / 3 && Math.abs(velocityX) >= FLICK_SPEED);
  return !far ? 0 : translationX < 0 ? 1 : -1;
}

/**
 * The Month sheet's dots: the days among `days` with an event in the calendars the tab shows (visible, in the space's
 * accounts), read for those days alone. None while Calendar is off, or with no calendar shown.
 */
export async function readBusy(rpc: RpcLike, c: Pick<PhoneCalendar, "shown" | "scope">, days: readonly number[]): Promise<Set<number>> {
  const { state } = c.shown.get();
  const scope = c.scope();
  const calendarIds = state.calendars.filter((cal) => cal.visible && inScope(cal, scope)).map((cal) => cal.id);
  if (!state.enabled || !calendarIds.length || !days.length) return new Set();
  const instances = await rpc.call("calendar.range", { fromMs: days[0]!, toMs: addDays(days.at(-1)!, 1), calendarIds });
  return busyDays(days, instances);
}

/** Where Day's now line sits: minutes from the day's midnight, or null on another day */
export function nowMinutes(day: number, now: number): number | null {
  const next = addDays(day, 1);
  return now >= day && now < next ? ((now - day) / (next - day)) * 24 * 60 : null;
}
