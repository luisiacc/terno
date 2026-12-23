// Plan 475: the Calendar surface's state in this window, on the shared engine (`@terno/client/calendar/engine`): what's
// shown, the event being edited, the surface switch, and the commands the keys, the palette and the toolbar run. Every
// change is one RPC; each that can be taken back registers an exact Undo (the event as it was, saved again).

import { calendarEditing, NOT_EDITING, onlyMoved, unsavedIn, type Editing, type EditingState } from "@terno/client/calendar/editing";
import { calendarEngine, inScope, NO_CALENDAR, type CalendarShown, type Selection } from "@terno/client/calendar/engine";
import { quickEntry } from "@terno/client/calendar/quick-entry";
import { dayStart, viewRange, weekStartFor, type CalendarView } from "@terno/client/calendar/view";
import type { CalendarEventDraft, CalendarState } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import { presentCalendars, type DisplayCalendar } from "./calendar-groups";
import { firstInvalid, SELECT_INVALID } from "~/lib/recipient-field";
import { openedByKey } from "~/lib/input-way";
import { registerUndo, snack } from "~/lib/snack";
import { spaceKey, windowAccounts } from "~/lib/spaces";
import { client } from "~/rpc/connection";
import { mailHidden, useApp } from "~/state/app";
import { actBegan, actOver, dropping } from "./calendar-act";


/** the day at the top of List, while it's shown: the title and the small month follow it (plan 529) */
export const useListDay = create<{ day?: number }>(() => ({}));
export const useMiniMonth = create<{ anchor?: number; month?: Date }>(() => ({}));
export const useCalendar = create<CalendarShown>(() => NO_CALENDAR);

const weekStart = () => useApp.getState().settings?.calendarDefaults?.weekStart ?? weekStartFor(typeof navigator === "undefined" ? "en-US" : navigator.language);

export const calendar = calendarEngine({
  rpc: client,
  onAttach: (listener) => client.onAttach(listener),
  state: { get: () => useCalendar.getState(), set: (next) => useCalendar.setState(next, true) },
  weekStart,
  error: (message) => snack.error(message),
  // plan 326: a space shows its accounts' calendars (and those of no account) only
  scope: () => windowAccounts(),
});

export { weekStart };
export const useWeekStart = () => useApp(weekStart);

export function openDay(day: number, byKey: boolean) {
  if (byKey) document.querySelector<HTMLElement>("[data-testid=calendar-view-day]")?.focus({ preventScroll: true });
  calendar.goTo(day, "day");
}

/** The surface is up: the engine reads and listens while it shows. */
export function useCalendarRunning(): void {
  useEffect(() => {
    const stop = calendar.start();
    const offWeek = useApp.subscribe((next, prev) => {
      if (next.settings?.calendarDefaults?.weekStart !== prev.settings?.calendarDefaults?.weekStart) void calendar.refresh();
    });
    // plan 475: connected calendars are read now, and kept up to date while this window shows Calendar
    const showing = (on: boolean) => void client.call("calendar.showing", { showing: on }).catch(() => {});
    showing(true);
    // the open event read again when the calendars change (a provider's copy came in, an edit met a conflict), and now:
    // it may have changed while Calendar wasn't shown (Astra's verification of the phone tab's fixes, #2)
    const offChange = client.on("calendar", () => void editing.rereadOpen());
    void editing.rereadOpen().catch(() => {});
    return () => {
      offChange();
      offWeek();
      stop();
      showing(false);
    };
  }, []);
}

/** The calendars this window shows: a space's accounts' and those of no account (Astra review #11). */
export function useScopedCalendars(): readonly DisplayCalendar[] {
  const calendars = useCalendar((s) => s.state.calendars);
  // (the window's accounts, as they are: another space, or an account taken out of this one)
  const space = useApp(spaceKey);
  const accounts = useApp((s) => s.accounts);
  return useMemo(() => {
    const scope = windowAccounts();
    return presentCalendars(calendars.filter((c) => inScope(c, scope)), accounts);
  }, [calendars, accounts, space]);
}

/** Settings → Calendar's list: the calendars, read while the section shows (and kept current by the event). `read`: it has been, or couldn't be. */
export function useCalendarState(enabled: boolean): { state: CalendarState; read: boolean } {
  const [read, setRead] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void client.call("calendar.state", {}).then((state) => live && calendar.take(state), () => {}).finally(() => live && setRead(true));
    const off = client.on("calendar", calendar.take);
    return () => {
      live = false;
      off();
      setRead(false);
    };
  }, [enabled]);
  // (off, a change of the calendars is nothing to the one asking)
  return { state: useCalendar((s) => (enabled ? s.state : NO_CALENDAR.state)), read };
}

export { setSurface } from "~/lib/surface";

// ———————————————————— editing ————————————————————

export type { Editing, ScopeAsk } from "@terno/client/calendar/editing";
export { wallOfZone } from "@terno/client/calendar/editing";

/** The inspector's event, as the shared editing logic keeps it (`@terno/client/calendar/editing`). */
export const useEditing = create<EditingState>(() => NOT_EDITING);

// The web form stays open across a detour to Mail, including after the first autosave.
export type EventSection = "when" | "options" | "where" | "guests" | "reminders" | "notes";
export const useEventForm = create<{ title: boolean; section: EventSection | null; deciding?: boolean; deferScope?: boolean; invalidGuest?: string | null; incompleteGuest?: boolean; sending?: boolean; /** the last Send went out: the card's foot says so */ told?: boolean; /** Send was pressed without a title */ titleNeeded?: boolean; revealOpening?: boolean; /** a new event's time was set by hand */ timed?: boolean; /** the times it had before All day was turned on */ clock?: Pick<CalendarEventDraft, "start" | "end">; /** the block asked for in Google Calendar, for the event as it then was */ block?: { of: string; sent: boolean } }>(() => ({ title: false, section: null }));

/** an event is being dragged to another time: its card steps aside, so where it's going can be seen */
export const useMoving = create<{ moving: boolean; /** a key ended it */ keyed?: boolean }>(() => ({ moving: false }));

// A retime can replace the occurrence key and its DOM button. Use the same target for placement and focus.
export function editingKey(editing: Editing) {
  const { selected, instances } = useCalendar.getState();
  const matches = (i: Selection) => i.eventId === editing.event?.id
    && (editing.occurrenceKey === null || editing.occurrenceKey === i.occurrenceKey);
  const instance = editing.event && (instances.find(matches) ?? (selected && matches(selected) ? selected : null));
  return instance && eventKey(instance);
}

/** The date and time a new event's title says. None once the time was set by hand: what's in the fields is what the user means. */
export function suggestionFor(editing: Editing | null, minutes: number | undefined, timed: boolean | undefined) {
  const draft = editing?.event ? null : editing?.draft;
  if (!draft || timed || draft.sourceMessageId || draft.location || draft.repeat || draft.title.length >= 300) return null;
  return quickEntry(draft.title, Date.now(), draft.start.kind === "zoned" ? draft.start.zone : Intl.DateTimeFormat().resolvedOptions().timeZone, minutes);
}

/** What the card shows is what's kept: a time or a reminder still being typed, and the date a new event's title says. */
function takeShown() {
  const field = document.activeElement;
  if (field instanceof HTMLElement && field.closest("[data-slot=time-field], [data-calendar-reminders]")) field.blur();
  const { section, timed } = useEventForm.getState();
  const suggestion = section === "when" ? null : suggestionFor(useEditing.getState().editing, useApp.getState().settings?.calendarDefaults?.duration, timed);
  // not an `edit`: that is the user typing again, which calls off the event they're leaving for
  if (suggestion) useEditing.setState(({ editing }) => editing ? { editing: { ...editing, draft: { ...editing.draft, ...suggestion } } } : {});
}

// A keyboard opener can hide before the inspector takes focus. Never steal focus from another control.
let opener: HTMLElement | null = null;
useEditing.subscribe(({ editing }, previous) => {
  if (editing?.session === previous.editing?.session || typeof document === "undefined") return;
  useEventForm.setState({ title: !!editing?.fresh, section: null }, true);
  const at = document.activeElement;
  const inside = at?.closest("[data-testid=calendar-inspector]");
  if (editing) {
    if (!inside && at instanceof HTMLElement && at !== document.body) opener = at;
    return;
  }
  const back = opener;
  opener = null;
  if (back && (inside || (previous.editing?.keyboard && at === document.body))) requestAnimationFrame(() => {
    const active = document.activeElement;
    if (useEditing.getState().editing || (active !== document.body && !active?.closest("[data-testid=calendar-inspector]"))) return;
    const key = !back.isConnected && back.dataset.calendarInstance && previous.editing && editingKey(previous.editing);
    const replacement = key && document.querySelector<HTMLElement>(`[data-calendar-instance="${CSS.escape(key)}"]`);
    (replacement || back).focus({ preventScroll: true });
  });
});

export const useInvitationCheck = create<{ id: number; calendarId: number } | null>(() => null);

/** Plan 535: what changes events that are drawn. */
const changes = (method: string) => method === "calendar.undo" || method === "calendar.delete" || method === "calendar.save";

const editing = calendarEditing({
  rpc: {
    call: (method, params) => {
      if (changes(method)) actBegan();
      return client.call(method, params);
    },
    on: (event, listener) => client.on(event, listener),
  },
  openedByKey,
  recheckInvitations: (id, calendarId) => useInvitationCheck.setState({ id, calendarId }),
  awaitingDecision: () => !!useEventForm.getState().deciding,
  canLeave() {
    takeShown();
    // A pointer outside the popover can arrive before blur commits the typed address.
    const field = document.querySelector<HTMLElement>('[data-recipient-field="calendar-guests-input"]');
    if (!field) return true;
    const input = field.querySelector("input");
    if (!useEventForm.getState().invalidGuest && !firstInvalid(input?.value ?? "")) return true;
    input?.blur();
    requestAnimationFrame(() => field.dispatchEvent(new CustomEvent(SELECT_INVALID)));
    return false;
  },
  updateSuspended(session, change) {
    const index = suspended.findIndex((s) => s.editing?.session === session);
    if (index < 0) return;
    const current = suspended[index]!;
    suspended[index] = { ...current, ...change(current) };
  },
  cell: { get: () => useEditing.getState(), set: (next) => useEditing.setState(next, true) },
  shown: { get: () => useCalendar.getState(), set: (next) => useCalendar.setState(next, true) },
  engine: calendar,
  scope: () => windowAccounts(),
  // a save or a delete offers its Undo (z too); what has none is only said
  said: (text, run) => (run ? snack(text, { action: { label: t("common.undo"), undo: registerUndo(run, "calendar") } }) : snack(text)),
  error: (message) => snack.error(message),
  defaults: () => useApp.getState().settings?.calendarDefaults,
  zone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
});

export const { defaultCalendarId, openInstance, actOnInstance, newEvent, edit, cancelSwitch, closeEditing, leaveEditing, saveEditing, deleteEditing, answerScope, answerTell, discardTyped, watchInvites, resolveConflict } = editing;

/** (a drop is where the pointer put it: the act before it isn't its own) */
export const retime: typeof editing.retime = (...drop) => {
  actOver();
  return dropping(() => editing.retime(...drop));
};

/** (an event moved while it was asked about goes back) */
export function cancelScope() {
  actBegan();
  editing.cancelScope();
}

export async function sendInvites() {
  const session = useEditing.getState().editing?.session;
  if (!session || useEventForm.getState().sending) return;
  // it goes to other people under its title: asked for here, never a button that does nothing
  if (!useEditing.getState().editing!.draft.title.trim()) {
    useEventForm.setState({ title: true, titleNeeded: true });
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-testid=calendar-title]")?.focus({ preventScroll: true }));
    return;
  }
  useEventForm.setState({ sending: true, told: false });
  const here = () => useEditing.getState().editing?.session === session;
  let told = false;
  try {
    takeShown();
    told = await editing.sendInvites(() => here() && mailHidden());
  } finally {
    if (here()) useEventForm.setState({ sending: false, told });
  }
}

// Keep a question or unsaved draft for its own space. Other spaces can open their own events meanwhile.
const suspended: EditingState[] = [];
export function editingCalendar(id: number) {
  return [useEditing.getState(), ...suspended].some(({ editing }) => editing?.draft.calendarId === id || editing?.event?.calendarId === id);
}

// Only changes of calendar reach the backend. Keystrokes and draft contents stay in the editor.
let offEditorAttach: (() => void) | undefined;
function reportEditors() {
  const ids = new Set<number>();
  for (const { editing } of [useEditing.getState(), ...suspended]) {
    if (!editing) continue;
    ids.add(editing.draft.calendarId);
    if (editing.event) ids.add(editing.event.calendarId);
  }
  if (ids.size) offEditorAttach ??= client.onAttach(reportEditors);
  else {
    offEditorAttach?.();
    offEditorAttach = undefined;
  }
  void client.call("calendar.editingCalendars", { ids: [...ids] }).catch(() => {});
}
useEditing.subscribe(({ editing }, { editing: was }) => {
  if (editing?.draft.calendarId !== was?.draft.calendarId || editing?.event?.calendarId !== was?.event?.calendarId) reportEditors();
});

function outsideSpace({ editing: e }: EditingState): boolean {
  if (!e) return false;
  const scope = windowAccounts();
  return useCalendar.getState().state.calendars.some((c) =>
    (c.id === e.draft.calendarId || c.id === e.event?.calendarId) && !inScope(c, scope));
}

function resumeEditing() {
  if (useEditing.getState().editing) return;
  const i = suspended.findIndex((s) => !outsideSpace(s));
  if (i >= 0) {
    useEditing.setState(suspended.splice(i, 1)[0]!, true);
    void editing.rereadOpen().catch(() => {});
  }
}

async function rescopeEditor() {
  const current = useEditing.getState();
  if (outsideSpace(current)) {
    if (!current.scopeAsk) await leaveEditing();
    const left = useEditing.getState();
    if (left.editing?.session === current.editing?.session && outsideSpace(left)) {
      suspended.push(left);
      useEditing.setState(NOT_EDITING, true);
    }
  }
  resumeEditing();
}

useApp.subscribe((s, prev) => {
  if (spaceKey(s) === spaceKey(prev)) return;
  void calendar.rescoped();
  void rescopeEditor();
});

// ———————————————————— the keys' and palette's commands ————————————————————

export const eventKey = (i: Selection) => `${i.eventId}:${i.occurrenceKey}`;

// Only the most recent List range in this window. Today also resets a list already anchored today.
export const listPosition = {
  key: "",
  offset: 0,
  current: null as HTMLDivElement | null,
};

/** Find a time has opened a draft. Keep the current grid and its scroll position when possible. */
export function showOpening(startMs: number) {
  const { view, anchor } = useCalendar.getState();
  if (view === "list") {
    listPosition.offset = 0;
    listPosition.current?.scrollTo(0, 0);
    if (dayStart(startMs) !== anchor) calendar.goTo(startMs);
    return;
  }
  if (view === "month") calendar.goTo(startMs, "day");
  else if (!viewRange(view, anchor, weekStart()).days.includes(dayStart(startMs))) calendar.goTo(startMs);
  useEventForm.setState({ revealOpening: true });
}

export function dismissCalendarQuestion() {
  const { scopeAsk, editing } = useEditing.getState();
  if (scopeAsk?.action === "save" && editing && !onlyMoved(editing)) {
    if (scopeAsk.saving) return;
    // Resume editing without asking again on each blur. Close will ask for scope.
    useEventForm.setState({ deferScope: true });
    // (dragged too: the new time stays in the card, unsaved like the rest)
    editing.drop?.finish(false);
    useEditing.setState({ scopeAsk: null, editing: { ...editing, drop: undefined } });
    const card = document.querySelector<HTMLElement>("[data-testid=calendar-inspector]");
    const section = useEventForm.getState().section;
    const target = section === "options" ? "calendar-options" : "calendar-section-" + section;
    (card?.querySelector<HTMLElement>(`[data-testid="${target}"]`) ?? card)?.focus();
    return;
  }
  cancelScope();
}

/** Esc and × both: a new event worth keeping asks first, and the same again goes back to its fields (plan 529). */
export function escapeEditor() {
  const { editing } = useEditing.getState();
  if (useEventForm.getState().deciding) return keepEditing();
  if (editing && !editing.event && unsavedIn(editing)) return useEventForm.setState({ deciding: true });
  void leaveEditing();
}

export function keepEditing() {
  useEventForm.setState({ deciding: false });
  document.querySelector<HTMLElement>("[data-testid=calendar-title]")?.focus({ preventScroll: true });
}

function pageFromKeyboard(direction: 1 | -1) {
  // The focused event may unmount as soon as the range changes.
  if (document.activeElement?.closest("[data-calendar-instance]")) {
    document.querySelector<HTMLElement>("[data-testid=calendar-range]")?.focus({ preventScroll: true });
  }
  calendar.step(direction);
}

/** Today on the day already shown: the hours come to the clock when it's out of view. */
function showNow() {
  const hours = document.querySelector<HTMLElement>("[data-testid=calendar-hours]");
  const now = hours?.querySelector<HTMLElement>("[data-testid=calendar-now]");
  if (!hours || !now) return;
  const top = now.offsetTop - hours.scrollTop;
  if (top < 24 || top > hours.clientHeight - 48) hours.scrollTop = now.offsetTop - hours.clientHeight / 3;
}

export const calendarCommands = {
  today: () => {
    useMiniMonth.setState({}, true);
    if (useCalendar.getState().view === "list") {
      listPosition.offset = 0;
      listPosition.current?.scrollTo(0, 0);
    }
    calendar.today();
    requestAnimationFrame(showNow);
  },
  next: () => pageFromKeyboard(1),
  prev: () => pageFromKeyboard(-1),
  view: (view: CalendarView) => calendar.setView(view),
  new: () => void newEvent(),
  delete: () => {
    const editor = useEditing.getState();
    if (outsideSpace(editor) || editor.scopeAsk || editor.editing?.background) return;
    // Dismissing a context menu can leave focus on a different occurrence than the inspector's.
    const focused = document.activeElement?.closest<HTMLElement>("[data-calendar-instance]")?.dataset.calendarInstance;
    const selected = useCalendar.getState().selected;
    if (focused && !editor.editing) {
      const instance = useCalendar.getState().instances.find((i) => eventKey(i) === focused);
      if (instance) void actOnInstance(instance, "delete");
      return;
    }
    if (!editor.editing?.event?.writable) return;
    if (focused && (!selected || eventKey(selected) !== focused)) return;
    void deleteEditing();
  },
  close: () => {
    if (outsideSpace(useEditing.getState())) return;
    if (useEditing.getState().scopeAsk) return dismissCalendarQuestion();
    escapeEditor();
  },
};
