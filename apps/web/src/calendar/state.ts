// Plan 475: the Calendar surface's state in this window, on the shared engine (`@terno/client/calendar/engine`): what's
// shown, the event being edited, the surface switch, and the commands the keys, the palette and the toolbar run. Every
// change is one RPC; each that can be taken back registers an exact Undo (the event as it was, saved again).

import { calendarEngine, inScope, NO_CALENDAR, type CalendarShown } from "@terno/client/calendar/engine";
import { dayStart, snapped, wallOf, weekStartFor, zonedAt, type CalendarView } from "@terno/client/calendar/view";
import type { CalendarEventDraft, CalendarEventView, CalendarInfo, CalendarInstance, CalendarScope, CalendarState } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect, useMemo } from "react";
import { create } from "zustand";
import { registerUndo, snack } from "~/lib/snack";
import { windowAccounts } from "~/lib/spaces";
import { client } from "~/rpc/connection";
import { useApp } from "~/state/app";


export const useCalendar = create<CalendarShown>(() => NO_CALENDAR);

const weekStart = () => weekStartFor(typeof navigator === "undefined" ? "en-US" : navigator.language);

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

/** The surface is up: the engine reads and listens while it shows (again when the window goes to another space). */
export function useCalendarRunning(): void {
  useEffect(() => {
    const stop = calendar.start();
    const off = useApp.subscribe((s, prev) => (s.spaceId !== prev.spaceId ? void calendar.refresh() : undefined));
    // plan 475: connected calendars are read now, and kept up to date while this window shows Calendar
    const showing = (on: boolean) => void client.call("calendar.showing", { showing: on }).catch(() => {});
    showing(true);
    // the open event read again when the calendars change (a provider's copy came in, an edit met a conflict)
    const offChange = client.on("calendar", () => {
      const editing = useEditing.getState().editing;
      if (editing?.event) void rereadOpen(editing);
    });
    return () => {
      offChange();
      off();
      stop();
      showing(false);
    };
  }, []);
}

/** The calendars this window shows: a space's accounts' and those of no account (Astra review #11). */
export function useScopedCalendars(): readonly CalendarInfo[] {
  const calendars = useCalendar((s) => s.state.calendars);
  const spaceId = useApp((s) => s.spaceId);
  const spaces = useApp((s) => s.spaces);
  return useMemo(() => {
    const scope = windowAccounts();
    return calendars.filter((c) => inScope(c, scope));
  }, [calendars, spaceId, spaces]);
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
  /** which opening this is: a save's answer lands on the opening it was for, never on another */
  session: number;
}

let sessions = 0;

/** A repeating event's change or delete waits on which occurrences it reaches (asked in the inspector). */
export type ScopeAsk = { action: "save" | "delete" } | { action: "tell"; scope?: CalendarScope };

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
  // stage 6: an event of the user's own, its guests as kept (someone else's invitation keeps its own: never sent)
  ...(e.canInvite && { guests: e.attendees.map((a) => ({ email: a.email, name: a.name })) }),
});

/** The calendar new events go to: the first one shown that takes events. */
export function defaultCalendarId(): number | null {
  const scope = windowAccounts();
  const calendars = useCalendar.getState().state.calendars.filter((c) => c.writable && inScope(c, scope));
  return (calendars.find((c) => c.visible && c.primary) ?? calendars.find((c) => c.visible) ?? calendars[0])?.id ?? null;
}

/** Opens an instance in the inspector (its occurrence for a series). */
/**
 * Whether an event is one of a series here, so a change asks "this one or all": a series, or an occurrence of one. An
 * occurrence whose series isn't here (Outlook's, plan 475 stage 3) is changed on its own, without asking.
 */
const inSeries = (event: Pick<CalendarEventView, "rrule" | "seriesId">) => event.rrule !== null || event.seriesId !== null;

export async function openInstance(i: Pick<CalendarInstance, "eventId" | "occurrenceKey" | "recurring">): Promise<void> {
  calendar.select({ eventId: i.eventId, occurrenceKey: i.occurrenceKey });
  const event = await client.call("calendar.event", { id: i.eventId, occurrenceKey: i.recurring ? i.occurrenceKey : undefined });
  if (!event) return;
  // another was opened meanwhile
  const sel = useCalendar.getState().selected;
  if (sel?.eventId !== i.eventId || sel.occurrenceKey !== i.occurrenceKey) return;
  useEditing.setState({ editing: { event, occurrenceKey: i.recurring ? i.occurrenceKey : null, recurring: inSeries(event), draft: draftOf(event), fresh: false, session: ++sessions }, scopeAsk: null });
}

/** The calendars, read now if the surface hasn't yet (a new event from Mail before Calendar was ever shown: Astra review #15). */
async function calendarsRead(): Promise<void> {
  if (useCalendar.getState().state.enabled) return;
  try {
    const state = await client.call("calendar.state", {});
    if (!useCalendar.getState().state.enabled) useCalendar.setState({ state });
  } catch {
    // said by newEvent: no calendar to add to
  }
}

/** A new event in the inspector: from a span dragged on the grid, a day clicked in Month, or `c` (the next hour today). */
export async function newEvent(span?: { startMs: number; endMs: number; allDay?: boolean }, fields: Pick<Partial<CalendarEventDraft>, "title" | "sourceMessageId"> = {}): Promise<boolean> {
  await calendarsRead();
  const calendarId = defaultCalendarId();
  if (calendarId === null) return (snack.error(t("calendar.noCalendar")), false);
  // what's open is saved and closed first; it stays (and nothing new opens) when it can't be: a question to answer, a save
  // that failed (Astra's review of stage 4's UI, #1: Add to calendar from Mail had replaced it, its edit lost)
  if (useEditing.getState().editing) {
    await leaveEditing();
    if (useEditing.getState().editing) return false;
  }
  const now = Date.now();
  const anchor = useCalendar.getState().anchor;
  const base = dayStart(now) === dayStart(anchor) || !span ? now : anchor;
  const startMs = span?.startMs ?? snapped(dayStart(base), (new Date(base).getHours() + 1) * 60);
  const endMs = span?.endMs ?? startMs + 3_600_000;
  const allDay = span?.allDay === true;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const draft: CalendarEventDraft = allDay
    ? { calendarId, title: "", start: { kind: "date", date: wallOf(startMs).slice(0, 10) }, end: { kind: "date", date: wallOf(endMs).slice(0, 10) }, allDay: true }
    : // (in the hour the clocks go back, a wall time names two instants: the one given is kept, Astra's review #5)
      { calendarId, title: "", start: zonedAt(startMs, zone), end: zonedAt(endMs, zone), allDay: false };
  calendar.select(null);
  // (a new event from an email is made with its title and link at once: Astra round 2 #5)
  useEditing.setState({ editing: { event: null, occurrenceKey: null, recurring: false, draft: { ...draft, ...fields }, fresh: true, session: ++sessions }, scopeAsk: null });
  return true;
}

// a space that doesn't show the open event's calendar: what was typed is saved and the inspector goes (Astra round 2 #5)
useApp.subscribe((s, prev) => {
  if (s.spaceId === prev.spaceId) return;
  const e = useEditing.getState().editing;
  const cal = e && useCalendar.getState().state.calendars.find((c) => c.id === e.draft.calendarId);
  if (cal && !inScope(cal, windowAccounts())) void leaveEditing();
});

export function closeEditing(): void {
  useEditing.setState({ editing: null, scopeAsk: null });
  calendar.select(null);
}

/**
 * Leaves the inspector (Esc, its ×): what was typed is saved first, and it stays open when that didn't happen (a repeating
 * event asking which occurrences, a save that failed), so nothing typed is lost; a new event never named is let go.
 */
export async function leaveEditing(): Promise<void> {
  const at = useEditing.getState().editing;
  if (!at) return;
  // what's typed while a save is out is saved too before it closes (Astra round 2 #4); each round saves what was there
  for (let round = 0; round < 5; round++) {
    const saved = await saveEditing();
    const { editing, scopeAsk } = useEditing.getState();
    if (editing?.session !== at.session || scopeAsk) return;
    if (!saved && (editing.event || editing.draft.title.trim())) return;
    if (!unsaved(editing)) return closeEditing();
  }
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
let saving: Promise<unknown> = Promise.resolve();

/** The guests each opening last asked a save for, and the event it showed then. */
const askedGuests = new Map<number, { event: CalendarEventView | null; guests: string }>();

/** What each opening last saved (its event and occurrence): a save queued behind it goes on from there. */
const savedIn = new Map<number, Pick<Editing, "event" | "occurrenceKey" | "recurring">>();

/**
 * Saves one after another (Astra review #5): Enter then a blur before the answer would otherwise both save a new event
 * without an id, and make it twice. Each is the opening and the draft as they were when it was asked for (Astra round 2
 * #3: another event opened meanwhile is never the one saved), on the id an earlier save of that opening made.
 */
export function saveEditing(scope?: CalendarScope): Promise<boolean> {
  const asked = useEditing.getState().editing;
  if (!asked) return Promise.resolve(false);
  // whether the user changed the guests, against what this opening showed when the save was asked for (a save queued
  // behind another never takes the list that one brought back for an edit: verification #4), or the list an earlier save
  // of the same event asked for (taking someone back off before it answered is a change: round 3 #7)
  const asOf = askedGuests.get(asked.session);
  const baseline = asOf && asOf.event === asked.event ? asOf.guests : JSON.stringify(asked.event ? (draftOf(asked.event).guests ?? null) : null);
  const guests = JSON.stringify(asked.draft.guests ?? null);
  const guestsEdited = !asked.event || guests !== baseline;
  if (guestsEdited) askedGuests.set(asked.session, { event: asked.event, guests });
  if (askedGuests.size > 20) askedGuests.delete(askedGuests.keys().next().value!);
  const run = saving.then(() => saveNow(asked, guestsEdited, scope));
  saving = run.catch(() => {});
  return run;
}

const sameDraft = (a: CalendarEventDraft, b: CalendarEventDraft) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Stage 6: the guests go with a save only when the user changed them here, so a stale editor never puts back a list
 * another window or an agent changed since (Astra's stage 6 review #3).
 */
function withoutGuests(d: CalendarEventDraft): CalendarEventDraft {
  const { guests: _kept, ...rest } = d;
  return rest;
}
const trimmed = (d: CalendarEventDraft): CalendarEventDraft => ({ ...d, title: d.title.trim() });

/** What the inspector holds that isn't saved yet (a new event: only once it has a title). */
const unsaved = (e: Editing) => (e.event ? !sameDraft(trimmed(e.draft), draftOf(e.event)) : e.draft.title.trim() !== "");

async function saveNow(asked: Editing, guestsEdited: boolean, scope?: CalendarScope): Promise<boolean> {
  const live = useEditing.getState().editing;
  const here = live?.session === asked.session;
  // the opening as its last save left it (the id it made), with the draft this save was asked for
  const editing: Editing = { ...asked, ...(here ? { event: live.event, occurrenceKey: live.occurrenceKey, recurring: live.recurring } : savedIn.get(asked.session)), draft: asked.draft };
  const draft = guestsEdited ? trimmed(editing.draft) : withoutGuests(trimmed(editing.draft));
  if (!editing.event && !draft.title) return false;
  // nothing changed (a blur, Enter again): nothing to save, nothing to ask
  if (editing.event && sameDraft(draft, guestsEdited ? draftOf(editing.event) : withoutGuests(draftOf(editing.event)))) return true;
  if (editing.recurring && editing.event && !scope) {
    // which occurrences can only be asked of the opening that shows
    if (here) useEditing.setState({ scopeAsk: { action: "save" } });
    return false;
  }
  try {
    const before = editing.event;
    const { event: saved, undo: token, occurrenceKey } = await client.call("calendar.save", { id: before?.id, occurrenceKey: editing.occurrenceKey ?? undefined, scope: editing.recurring ? scope : undefined, draft });
    // the same opening: what was saved is the event now (its id, its occurrence in its new times); what was typed meanwhile stays
    const after = { event: saved, occurrenceKey: saved.recurrenceId !== "" ? null : occurrenceKey, recurring: saved.rrule !== null || saved.recurrenceId !== "" };
    savedIn.set(editing.session, after);
    if (savedIn.size > 20) savedIn.delete(savedIn.keys().next().value!);
    useEditing.setState((s) => {
      if (s.editing?.session !== editing.session) return {};
      const typed = s.editing.draft !== editing.draft;
      return { scopeAsk: null, editing: { ...s.editing, ...after, draft: typed ? s.editing.draft : draftOf(saved), fresh: false } };
    });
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
  const recurring = inSeries(event);
  calendar.select({ eventId: i.eventId, occurrenceKey: i.occurrenceKey });
  useEditing.setState({ editing: { event, occurrenceKey: i.recurring ? i.occurrenceKey : null, recurring, draft, fresh: false, session: ++sessions }, scopeAsk: null });
  await saveEditing();
}

/** An instant as a wall time on a zone's clock (`YYYY-MM-DDTHH:mm`). */
export function wallOfZone(ms: number, zone: string): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** Deletes the open event (a series' occurrence: only it, or all of them), with Undo. */
export async function deleteEditing(scope?: CalendarScope, tell?: boolean): Promise<void> {
  const { editing } = useEditing.getState();
  if (!editing?.event) return closeEditing();
  const event = editing.event;
  if (editing.recurring && !scope) return void useEditing.setState({ scopeAsk: { action: "delete" } });
  // stage 6: the whole of an event whose invitations went out: tell its guests it's cancelled, or only delete it here (one
  // occurrence deleted is a change the next Send update carries)
  const whole = !editing.recurring || scope === "all";
  if (whole && invited(event) && tell === undefined) return void useEditing.setState({ scopeAsk: { action: "tell", scope } });
  if (whole && tell) {
    try {
      // (as it was shown: a send or change elsewhere since is refused, and shown here again: verification #9)
      await client.call("calendar.tellGuests", { id: event.id, cancel: true, revision: event.invites?.revision });
      closeEditing();
      snack(t("calendar.invites.cancelled", { title: event.title || t("calendar.untitled") }));
      await calendar.refresh();
    } catch (e) {
      snack.error(e instanceof Error ? e.message : String(e));
    }
    return;
  }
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
  if (!ask || ask.action === "tell") return Promise.resolve();
  return ask.action === "delete" ? deleteEditing(scope) : saveEditing(scope);
}

/** Stage 6: whether its guests were sent anything (a delete of the whole then asks whether to tell them). */
const invited = (e: CalendarEventView) => e.invites !== null && e.invites.state !== "unsent";

/** The answer to "tell the guests?": the delete that asked goes ahead, told or not. */
export function answerTell(tell: boolean): Promise<void> {
  const ask = useEditing.getState().scopeAsk;
  if (ask?.action !== "tell") return Promise.resolve();
  return deleteEditing(ask.scope, tell);
}

/**
 * Stage 6: Send invitations (or Send update) for the open event: what's typed is saved first, then the account sends it.
 * The inspector reads the event again, its state now as sent.
 */
export async function sendInvites(): Promise<void> {
  const asked = useEditing.getState().editing;
  if (!asked || !(await saveEditing())) return;
  const editing = useEditing.getState().editing;
  // the opening Send was pressed in, as its save left it: another opened meanwhile is never the one sent (Astra's #2)
  if (!editing || editing.session !== asked.session) return;
  const event = editing.event;
  if (!event?.invites) return;
  // the guests as the user approved them when they pressed Send: a save that brought back one they never saw (added in
  // another window meanwhile) sends nothing, and shows it here to look over (verification #3)
  const approved = new Set((asked.draft.guests ?? []).map((g) => g.email.trim().toLowerCase()));
  if (asked.event && (draftOf(event).guests ?? []).some((g) => !approved.has(g.email.toLowerCase()))) {
    snack.error(t("calendar.invites.changedElsewhere"));
    return;
  }
  try {
    const update = event.invites.state === "changed";
    // the revision shown: one changed elsewhere since is refused, and shown again here to look over (Astra's #3)
    const { sent } = await client.call("calendar.tellGuests", { id: event.id, revision: event.invites.revision });
    snack(sent ? t(update ? "calendar.invites.updateSent" : "calendar.invites.sentSnack", { count: event.attendees.length }) : t("calendar.invites.nothing"));
  } catch (e) {
    snack.error(e instanceof Error ? e.message : String(e));
  }
  await rereadOpen(editing);
  await calendar.refresh();
}

/** Stage 6: the open event read again when a message of its last send leaves the outbox, or fails there. */
export function watchInvites(ops: readonly string[]): () => void {
  if (!ops.length) return () => {};
  const ids = new Set(ops);
  const reread = () => {
    const editing = useEditing.getState().editing;
    if (editing) void rereadOpen(editing);
  };
  const off = client.on("op", (op) => {
    if (ids.has(op.id) && op.state !== "queued" && op.state !== "running") reread();
  });
  // (one that left before this listened is read now)
  if (useEditing.getState().editing?.event?.invites?.state === "sending") reread();
  return off;
}

/**
 * The open event read again into the same opening, one read at a time (each answer lands in the order asked, so an older
 * "sending" never covers a newer "failed": round 3 #8). A field the user left as it was follows the event; one they
 * changed stays theirs (round 3 #4: a title typed never keeps a guest list another window changed). A read a save
 * overtook is dropped.
 */
let rereads: Promise<unknown> = Promise.resolve();
function rereadOpen(editing: Editing): Promise<void> {
  const run = rereads.then(() => rereadNow(editing.session));
  rereads = run.catch(() => {});
  return run;
}

async function rereadNow(session: number): Promise<void> {
  const editing = useEditing.getState().editing;
  if (!editing?.event || editing.session !== session) return;
  const fresh = await client.call("calendar.event", { id: editing.event.id, occurrenceKey: editing.occurrenceKey ?? undefined });
  useEditing.setState((s) => {
    if (!fresh || s.editing?.session !== session || s.editing.event !== editing.event) return {};
    const base = draftOf(editing.event!) as unknown as Record<string, unknown>;
    const next = draftOf(fresh) as unknown as Record<string, unknown>;
    const now = s.editing.draft as unknown as Record<string, unknown>;
    const keys = new Set([...Object.keys(base), ...Object.keys(next), ...Object.keys(now)]);
    const merged = Object.fromEntries([...keys].map((k) => [k, JSON.stringify(now[k] ?? null) === JSON.stringify(base[k] ?? null) ? next[k] : now[k]]).filter(([, v]) => v !== undefined));
    return { editing: { ...s.editing, event: fresh, draft: merged as unknown as CalendarEventDraft } };
  });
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
  new: () => void newEvent(),
  delete: () => void deleteEditing(),
  close: () => {
    if (useEditing.getState().scopeAsk) return cancelScope();
    if (useEditing.getState().editing) return void leaveEditing();
  },
};
