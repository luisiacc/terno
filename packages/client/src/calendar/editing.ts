// Plan 475: an event being made or changed, the same on both clients (the desktop's inspector, the phone's event sheet).
// Every change is one RPC; each that can be taken back offers an exact Undo (the event as it was, saved again). Saves run
// one after another, each for the opening it was asked in; a repeating event asks which occurrences a change reaches, and
// a delete of an event whose guests were told asks whether to tell them. The host gives the cells and the words.

import { meetingLink } from "@terno/core";
import type { CalendarEventDraft, CalendarEventView, CalendarInstance, CalendarScope, CalendarTime } from "@terno/core";
import { instantOfTime } from "@terno/calendar/zoned";
import { t } from "@terno/i18n";
import type { Cell } from "../autosaved-list";
import type { RpcLike } from "../rpc";
import { inScope, sameOccurrence, type CalendarDrop, type CalendarEngine, type CalendarShown, type Occurrence } from "./engine";
import { conflictingEvent } from "./availability";
import { freeTimeText } from "./format";
import { endBeforeStart } from "./draft";
import { dayStart, snapped, wallOf, zonedAt } from "./view";

/** The open event: one being made (no id yet), or one opened (its occurrence, for a series). */
/**
 * Whether an event is one of a series here, so a change asks "this one or all": a series, or an occurrence of one. An
 * occurrence whose series isn't here (Outlook's, plan 475 stage 3) is changed on its own, without asking.
 */
export const inSeries = (event: Pick<CalendarEventView, "rrule" | "seriesId">) => (event.rrule ?? null) !== null || (event.seriesId ?? null) !== null;

export interface Editing {
  /** the saved event (null: a new one, not saved until it's kept) */
  event: CalendarEventView | null;
  occurrenceKey: string | null;
  recurring: boolean;
  draft: CalendarEventDraft;
  /** a new event's first field takes the caret */
  fresh: boolean;
  /** Follow the timed/all-day default until a status is chosen in this creation session. */
  automaticBusy?: boolean;
  /** Focus the title (keyboard activation or Open from the menu). */
  keyboard?: boolean;
  /** Input that started the request, before any saves or reads. */
  byKey?: boolean;
  /** A drop uses the normal save queue. Show the editor only if already open or a decision is needed. */
  drop?: CalendarDrop;
  /** The times a drag alone put in the draft: any other there were typed. */
  dropped?: Pick<CalendarEventDraft, "start" | "end">;
  background?: boolean;
  /** which opening this is: a save's answer lands on the opening it was for, never on another */
  session: number;
}

/** An opened event, where it sits: its occurrence (in its own times) and whether it's one of a series here. */
type Placed = Pick<Editing, "recurring" | "occurrenceKey"> & { event: CalendarEventView };

/** A repeating event's change or delete waits on which occurrences it reaches (asked where the event shows). */
export type ScopeAsk = { action: "save"; saving?: boolean } | { action: "delete"; target?: CalendarInstance } | { action: "tell"; scope?: CalendarScope; target?: CalendarInstance };

export interface EditingState {
  editing: Editing | null;
  scopeAsk: ScopeAsk | null;
}

export const NOT_EDITING: EditingState = { editing: null, scopeAsk: null };

export interface EditingHost {
  rpc: RpcLike;
  /** what's open */
  cell: Cell<EditingState>;
  updateSuspended?(session: number, change: (state: EditingState) => Partial<EditingState>): void;
  /** what the Calendar shows (its calendars and day), and its engine */
  shown: Cell<CalendarShown>;
  engine: Pick<CalendarEngine, "select" | "refresh" | "previewDrop">;
  /** the accounts the window shows (a space's; undefined: every one) */
  scope?: () => readonly number[] | undefined;
  /**
   * Said: a change made (a save or a delete: `undo` given, null when the backend kept none to take it back) or something
   * done that has no Undo (`undo` absent).
   */
  said(text: string, undo?: (() => Promise<void>) | null): void;
  error(text: string): void;
  /** this device's zone (a new event's) */
  zone(): string;
  defaults?(): { calendarId: number | null; duration: number; reminder: number | null; zone: string | null } | undefined;
  now?(): number;
  recheckInvitations?(seriesId: number, calendarId: number): void;
  awaitingDecision?(): boolean;
  /** Validate transient input that has no representation in the saved draft. */
  canLeave?(): boolean;
  openedByKey?(): boolean;
}

export interface CalendarEditing {
  defaultCalendarId(): number | null;
  /** (`startMs`: where it was shown, so one a stale list had as no occurrence opens as the occurrence there) */
  openInstance(i: Pick<CalendarInstance, "eventId" | "occurrenceKey" | "recurring"> & { startMs?: number }, how?: { keyboard?: boolean }): Promise<void>;
  newEvent(span?: { startMs: number; endMs: number; allDay?: boolean; onOpen?(): void }, fields?: Pick<Partial<CalendarEventDraft>, "title" | "sourceMessageId" | "protection" | "meetingUrl">, accountId?: number, calendarId?: number): Promise<boolean>;
  /** the draft changed (a field typed): nothing saved yet */
  edit(patch: Partial<CalendarEventDraft>): void;
  /** `asIs`: the user asked for a new event as it is, with a title or without */
  saveEditing(scope?: CalendarScope, asIs?: boolean): Promise<boolean>;
  /** `keep`: Add event, which keeps a new event nothing was typed in too */
  leaveEditing(keep?: boolean): Promise<void>;
  /** Renewed interaction, including input kept locally until blur, supersedes a pending switch. */
  cancelSwitch(): void;
  closeEditing(): void;
  retime(i: CalendarInstance, startMs: number, endMs: number): Promise<void>;
  actOnInstance(i: CalendarInstance, action: "open" | "duplicate" | "delete"): Promise<void>;
  deleteEditing(scope?: CalendarScope, tell?: boolean): Promise<void>;
  answerScope(scope: CalendarScope): Promise<unknown>;
  answerTell(tell: boolean): Promise<void>;
  cancelScope(): void;
  /** The open event's guests told; whether any message went out. `heard`: what shows the event says so itself, no snack. */
  sendInvites(heard?: () => boolean): Promise<boolean>;
  watchInvites(ops: readonly string[]): () => void;
  /** the open event read again (the calendars changed: a provider's copy came in, an edit met a conflict) */
  rereadOpen(): Promise<void>;
  /** stages 2–3: an edit that met a change made in the provider's calendar: the user's sent over it, or theirs kept */
  resolveConflict(id: number, keep: "mine" | "theirs"): Promise<void>;
  /** what's open holds what isn't saved yet */
  unsaved(): boolean;
  /** what was typed in the open event let go: its fields show the event as it is */
  discardTyped(): void;
}

/** What the editor saves, from an event as it's stored. */
export const draftOf = (e: CalendarEventView): CalendarEventDraft => ({
  calendarId: e.calendarId,
  title: e.title,
  location: e.location,
  notes: e.notes,
  ...(e.meetingUrl && { meetingUrl: e.meetingUrl }),
  start: e.start,
  end: e.end,
  allDay: e.allDay,
  repeat: e.rrule && !e.repeat ? undefined : e.repeat,
  alerts: e.alerts,
  ...(e.emailAlerts && { emailAlerts: e.emailAlerts }),
  ...(e.visibility && { visibility: e.visibility }),
  busy: e.busy,
  ...(e.protection && { protection: e.protection }),
  // stage 6: an event of the user's own, its guests as kept (someone else's invitation keeps its own: never sent)
  ...(e.canInvite && { guests: e.attendees.map((a) => ({ email: a.email, name: a.name, ...(a.optional && { optional: true }) })) }),
});

function sameDraft({ meetingUrl: a, ...left }: CalendarEventDraft, { meetingUrl: b, ...right }: CalendarEventDraft) {
  return (a || null) === (b || null) && JSON.stringify(left) === JSON.stringify(right);
}

/**
 * Stage 6: the guests go with a save only when the user changed them here, so a stale editor never puts back a list
 * another window or an agent changed since (Astra's stage 6 review #3).
 */
function withoutGuests(d: CalendarEventDraft): CalendarEventDraft {
  const { guests: _kept, ...rest } = d;
  return rest;
}
const trimmed = (d: CalendarEventDraft): CalendarEventDraft => ({ ...d, title: d.title.trim() });
/**
 * The event as a save would compare it: its title as a save writes it (one stored with a space at its end, from a provider
 * or a file, isn't a change: Astra's review of stage 5's phone tab, #6).
 */
const savedDraftOf = (e: CalendarEventView): CalendarEventDraft => trimmed(draftOf(e));

/**
 * The draft after the event was read again: a field the user left as it was (`now` as `was`) follows the event (`next`);
 * one they changed stays theirs (round 3 #4: a title typed never keeps a guest list another window changed).
 */
function merged(was: CalendarEventDraft, next: CalendarEventDraft, now: CalendarEventDraft): CalendarEventDraft {
  const base = was as unknown as Record<string, unknown>, after = next as unknown as Record<string, unknown>, typed = now as unknown as Record<string, unknown>;
  // the event's own order first: sameDraft compares the text of both
  const keys = new Set([...Object.keys(after), ...Object.keys(base), ...Object.keys(typed)]);
  return Object.fromEntries([...keys].map((k) => [k, JSON.stringify(typed[k] ?? null) === JSON.stringify(base[k] ?? null) ? after[k] : typed[k]]).filter(([, v]) => v !== undefined)) as unknown as CalendarEventDraft;
}

/** A draft as the user sees it: a title as a save writes it, and an emptied location or note as none. */
const asSeen = (d: CalendarEventDraft): CalendarEventDraft => ({ ...trimmed(d), location: d.location || null, notes: d.notes || null });

/**
 * What an opening holds that isn't saved yet (a new event: anything typed in it). One whose stored title ends in a
 * space, untouched, holds nothing (Astra's review of stage 5's phone tab, #6), and an event Terno can't change that
 * nobody typed in closes as it is, never trying a save it would refuse.
 */
export const unsavedIn = (e: Editing): boolean => (e.event ? !sameDraft(asSeen(e.draft), asSeen(draftOf(e.event))) : holdsSomething(e.draft));

const holdsSomething = (d: CalendarEventDraft): boolean => [d.title, d.notes, d.location, d.meetingUrl].some((text) => text?.trim()) || !!d.guests?.length;

/**
 * What was typed in an event that can't be changed any more (read again as read only: its calendar or its guests
 * changed elsewhere): it can't be saved, and it's kept, said, until the user discards it (Astra's verification of the
 * phone tab's fixes, #3: closing had let it go unsaid).
 */
export const strandedIn = (e: Editing): boolean => e.event !== null && !e.event.writable && unsavedIn(e);

/** What's asked about is a drag alone: Esc takes it back. With anything typed as well, Esc keeps that to edit. */
export const onlyMoved = ({ drop, dropped, event, draft }: Editing): boolean =>
  !!drop && !!dropped && !!event && sameDraft(asSeen(draft), asSeen({ ...draftOf(event), ...dropped }));

/** Stage 6: whether its guests were sent anything (a delete of the whole then asks whether to tell them). */
const invited = (e: CalendarEventView) => e.invites !== null && e.invites.state !== "unsent";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const DAY_MS = 86_400_000;

/** An instant as a wall time on a zone's clock (`YYYY-MM-DDTHH:mm`). */
export function wallOfZone(ms: number, zone: string): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function calendarEditing(host: EditingHost): CalendarEditing {
  const get = () => host.cell.get();
  const set = (patch: Partial<EditingState> | ((s: EditingState) => Partial<EditingState>)) => {
    const s = get();
    host.cell.set({ ...s, ...(typeof patch === "function" ? patch(s) : patch) });
  };
  const updateSession = (session: number, change: (state: EditingState) => Partial<EditingState>) => {
    if (get().editing?.session === session) set(change);
    else host.updateSuspended?.(session, change);
  };
  let sessions = 0;
  let request = 0;
  type Switch = { from?: number; drop?: CalendarDrop; cancelled: boolean; finished: boolean };
  let pending: Switch | undefined;
  const cancelSwitch = () => {
    if (!pending || pending.cancelled) return;
    pending.cancelled = true;
    pending.drop?.finish(false);
  };
  const now = () => host.now?.() ?? Date.now();

  const defaultCalendarId = (accountId?: number): number | null => {
    const scope = host.scope?.();
    const calendars = host.shown.get().state.calendars.filter((c) => c.writable && inScope(c, scope));
    if (accountId !== undefined) {
      const own = calendars.filter((c) => c.accountId === accountId);
      const primary = own.find((c) => c.primary);
      if (!primary && own.length !== 1) throw new Error(t("calendar.chooseSource"));
      return (primary ?? own[0]!).id;
    }
    const preferred = host.defaults?.()?.calendarId;
    return (calendars.find((c) => c.visible && c.id === preferred) ?? calendars.find((c) => c.visible && c.primary) ?? calendars.find((c) => c.visible) ?? calendars[0])?.id ?? null;
  };

  const closeEditing = () => {
    cancelSwitch();
    const { scopeAsk, editing } = get();
    if (scopeAsk && !editing?.drop?.scope) editing?.drop?.finish(false);
    request++;
    pending = undefined;
    set({ editing: null, scopeAsk: null });
    host.engine.select(null);
  };

  // A drag save or delete may finish while another event is loading. Only close if nothing replaces it.
  const finishEditing = (session: number) => {
    if (get().editing?.session !== session) return;
    if (pending?.from === session) pending.finished = true;
    else closeEditing();
  };

  /** The calendars, read now if the surface hasn't yet (a new event from Mail before Calendar was ever shown: Astra review #15). */
  const calendarsRead = async (): Promise<void> => {
    if (host.shown.get().state.enabled) return;
    try {
      const state = await host.rpc.call("calendar.state", {});
      if (!host.shown.get().state.enabled) host.shown.set({ ...host.shown.get(), state });
    } catch {
      // said by newEvent: no calendar to add to
    }
  };

  // Refresh only the opening this Undo belongs to, preserving fields typed since the save.
  type Restored = { id: number; occurrenceKey: string | null; pending?: { id: number; calendarId: number } };
  const undoOf = (token: string | null, session: number, restored?: Restored) =>
    token
      ? async () => {
          const undone = await host.rpc.call("calendar.undo", { token });
          if (!undone) host.error(t("calendar.undoGone"));
          else if (restored?.pending) host.recheckInvitations?.(restored.pending.id, restored.pending.calendarId);
          const open = get().editing;
          if (open?.session === session && open.event) await rereadOpen(open, undone ? restored ?? { id: open.event.id, occurrenceKey: open.occurrenceKey } : undefined);
          await host.engine.refresh();
        }
      : null;

  let saving: Promise<unknown> = Promise.resolve();
  let queued: { asked: Editing; scope?: CalendarScope; untitled: boolean; run: Promise<boolean> } | undefined;
  /** Last submitted guests and meeting link, relative to the event shown at dispatch. */
  const askedFields = new Map<number, { event: CalendarEventView | null; guests: string; meetingUrl: string | null }>();
  /** What each opening last saved (its event and occurrence): a save queued behind it goes on from there. */
  const savedIn = new Map<number, Pick<Editing, "event" | "occurrenceKey" | "recurring">>();

  /**
   * Saves the draft. A repeating event first asks which occurrences it reaches; a new one with no title is kept
   * only once it's asked for or left (a field saved on its way, as the phone's are, never makes an untitled event).
   * Returns false when nothing was saved. One after another (Astra review #5): Enter then a blur before the answer would
   * otherwise both save a new event without an id, and make it twice. Each is the opening and the draft as they were when
   * it was asked for (Astra round 2 #3: another event opened meanwhile is never the one saved), on the id an earlier save
   * of that opening made.
   */
  const saveEditing = (scope?: CalendarScope, asIs?: boolean): Promise<boolean> => {
    if (host.awaitingDecision?.()) return Promise.resolve(false);
    const asked = get().editing;
    // Dismissal and blur can also request a save while the form is waiting for a valid end.
    if (!asked || (asked.draft.meetingUrl?.trim() && !meetingLink(asked.draft.meetingUrl)) || (!asked.drop && endBeforeStart(asked.draft) && unsavedIn(asked))) return Promise.resolve(false);
    const untitled = !!asIs && !asked.event && !asked.draft.title.trim();
    // Blur and Done can request the very same immutable snapshot before the first save normalizes it.
    if (queued?.asked === asked && queued.scope === scope && queued.untitled === untitled) return queued.run;
    // whether the user changed the guests, against what this opening showed when the save was asked for (a save queued
    // behind another never takes the list that one brought back for an edit: verification #4), or the list an earlier save
    // of the same event asked for (taking someone back off before it answered is a change: round 3 #7)
    const asOf = askedFields.get(asked.session);
    const baseline = asOf && asOf.event === asked.event ? asOf.guests : JSON.stringify(asked.event ? (draftOf(asked.event).guests ?? null) : null);
    const guests = JSON.stringify(asked.draft.guests ?? null);
    const guestsEdited = !asked.event || guests !== baseline;
    const meetingUrl = asked.draft.meetingUrl || null;
    const originalLink = asOf && asOf.event === asked.event ? asOf.meetingUrl : asked.event?.meetingUrl ?? null;
    const meetingEdited = meetingUrl !== originalLink;
    // A scope question pauses before dispatch. The answer must still see the edits.
    if ((guestsEdited || meetingEdited) && (!asked.recurring || scope)) askedFields.set(asked.session, { event: asked.event, guests, meetingUrl });
    if (askedFields.size > 20) askedFields.delete(askedFields.keys().next().value!);
    const run = saving.then(() => saveNow(asked, guestsEdited, meetingEdited, scope, untitled));
    queued = { asked, scope, untitled, run };
    // Release the in-flight entry before a caller awaiting this attempt can retry.
    const release = () => {
      if (queued?.run === run) queued = undefined;
    };
    saving = run.then(release, release);
    return run;
  };

  const saveNow = async (asked: Editing, guestsEdited: boolean, meetingEdited: boolean, scope: CalendarScope | undefined, untitled: boolean): Promise<boolean> => {
    const live = get().editing;
    const here = live?.session === asked.session;
    // the opening as its last save left it (the id it made), with the draft this save was asked for
    const editing: Editing = { ...asked, ...(here ? { event: live.event, occurrenceKey: live.occurrenceKey, recurring: live.recurring } : savedIn.get(asked.session)), draft: asked.draft };
    const draft = guestsEdited ? trimmed(editing.draft) : withoutGuests(trimmed(editing.draft));
    if (!editing.event && !draft.title && !untitled) return false;
    // nothing changed (a blur, Enter again), or nothing Terno can change: nothing to save, nothing to ask
    if (editing.event && (!editing.event.writable || sameDraft(draft, guestsEdited ? savedDraftOf(editing.event) : withoutGuests(savedDraftOf(editing.event))))) {
      if (editing.drop) {
        editing.drop.finish(false);
        updateSession(editing.session, (s) => (s.editing?.drop === editing.drop ? { editing: { ...s.editing!, drop: undefined } } : {}));
      }
      return true;
    }
    if (editing.recurring && editing.event && !scope) {
      // which occurrences can only be asked of the opening that shows
      if (!here) editing.drop?.finish(false);
      else if (!get().scopeAsk) set({ scopeAsk: { action: "save" } });
      return false;
    }
    try {
      const before = editing.event;
      // Omission keeps a newer link from another client. An explicit null removes the link.
      if (!meetingEdited) delete draft.meetingUrl;
      else draft.meetingUrl = draft.meetingUrl || null;
      const timingChanged = !before || JSON.stringify([before.start, before.end, before.protection]) !== JSON.stringify([draft.start, draft.end, draft.protection]);
      const accounts = host.scope?.();
      const calendars = host.shown.get().state.calendars.filter((c) => inScope(c, accounts));
      const check = timingChanged && conflictingEvent(host.rpc, calendars, host.zone(), draft, before?.id, editing.occurrenceKey).catch(() => undefined);
      const result = await host.rpc.call("calendar.save", { id: before?.id, occurrenceKey: editing.occurrenceKey ?? undefined, scope: editing.recurring ? scope : undefined, draft });
      let { event: saved, occurrenceKey } = result;
      // A distant series can return its master before the range has been expanded.
      // Keep the editor and notice on the requested occurrence, never a neighbouring day.
      if (before && timingChanged && saved.rrule && !occurrenceKey) {
        const zone = host.zone();
        const requested = instantOfTime(draft.start, zone);
        const match = await placed(saved, null, requested);
        if (match.occurrenceKey && instantOfTime(match.event.start, zone) === requested) {
          saved = match.event;
          occurrenceKey = match.occurrenceKey;
        }
      }
      editing.drop?.finish(true);
      // the same opening: what was saved is the event now (its id, its occurrence in its new times); what was typed meanwhile stays
      const after = { event: saved, occurrenceKey: saved.recurrenceId !== "" ? null : occurrenceKey, recurring: inSeries(saved) };
      savedIn.set(editing.session, after);
      if (savedIn.size > 20) savedIn.delete(savedIn.keys().next().value!);
      updateSession(editing.session, (s) => {
        if (!s.editing) return {};
        // By field, not by object: a read during the save makes a new draft with nothing typed in it (plan 529)
        return { scopeAsk: null, editing: { ...s.editing, ...after, drop: undefined, draft: merged(editing.draft, draftOf(saved), s.editing.draft), fresh: false } };
      });
      const overlap = await check;
      const pending = before?.invites?.state === "unsent" || before?.invites?.state === "changed"
        ? { id: before.seriesId ?? before.id, calendarId: before.calendarId } : undefined;
      const title = saved.title || t("calendar.untitled");
      const clash = overlap && (overlap.first.title || t("calendar.untitled"));
      const warning = clash ? t("calendar.overlap", { title: clash.length > 40 ? clash.slice(0, 39).trimEnd() + "…" : clash }) : "";
      let change: string | undefined;
      if (before && !before.allDay && !saved.allDay && timingChanged && (!saved.rrule || occurrenceKey)) {
        const zone = host.zone();
        const startMs = instantOfTime(saved.start, zone), endMs = instantOfTime(saved.end, zone);
        const moved = startMs !== instantOfTime(before.start, zone);
        if (moved || endMs !== instantOfTime(before.end, zone)) {
          change = t(moved ? "calendar.moved" : "calendar.resized", { when: freeTimeText({ startMs, endMs }) });
        }
      }
      const notice = change ? [change, warning, title].filter(Boolean).join(" · ") :
        [t(before ? "calendar.saved" : "calendar.added", { title }), warning].filter(Boolean).join(" · ");
      host.said(notice, undoOf(result.undo, editing.session, before ? { id: before.id, occurrenceKey: editing.occurrenceKey, pending } : undefined));
      await host.engine.refresh();
      const current = get().editing;
      if (current?.session === editing.session && !current.background && current.event?.id === saved.id) {
        const instance = host.shown.get().instances.find((i) => i.eventId === saved.id && (!current.occurrenceKey || i.occurrenceKey === current.occurrenceKey));
        if (instance) host.engine.select({ eventId: saved.id, occurrenceKey: instance.occurrenceKey });
      }
      return true;
    } catch (e) {
      askedFields.delete(editing.session);
      host.error(messageOf(e));
      if (editing.drop) {
        editing.drop.finish(false);
        updateSession(editing.session, (s) => ({
          editing: { ...s.editing!, drop: undefined, background: false },
        }));
      }
      const kept = editing.event?.calendarId;
      if (kept !== undefined && draft.calendarId !== kept)
        set((s) => s.editing?.session === editing.session && s.editing.draft.calendarId === draft.calendarId ? { editing: { ...s.editing, draft: { ...s.editing.draft, calendarId: kept } } } : {});
      // (refused because the event changed meanwhile, made repeating elsewhere: the opening learns it, and asks next time)
      if (here) void rereadOpen(editing);
      return false;
    }
  };

  // Saving and closing are separate. While a replacement loads the current opening still owns the pane.
  const readyToLeave = async (at: Editing, keep?: boolean): Promise<boolean> => {
    if (host.awaitingDecision?.() || host.canLeave?.() === false) return false;
    // What's typed while a save is out is saved too, in a new event without a title as well. An untouched one is let go.
    for (let round = 0; round < 5; round++) {
      const now = get().editing;
      const saved = await saveEditing(undefined, keep || (!!now && unsavedIn(now)));
      const { editing, scopeAsk } = get();
      if (editing?.session !== at.session || scopeAsk) return false;
      if (!saved && (editing.event || keep || unsavedIn(editing))) return false;
      if (!unsavedIn(editing)) return true;
      if (strandedIn(editing)) return false;
    }
    return false;
  };

  const leaveEditing = async (keep?: boolean): Promise<void> => {
    cancelSwitch();
    const id = ++request;
    const at = get().editing;
    if (!at || !(await readyToLeave(at, keep)) || id !== request) return;
    const { editing, scopeAsk } = get();
    if (editing?.session === at.session && !scopeAsk && !unsavedIn(editing)) closeEditing();
  };

  // A refresh may clear the old selection. What matters is whether the requested occurrence still belongs here.
  const stillShown = (before: CalendarShown, target: Occurrence) => {
    const now = host.shown.get();
    if (now.view !== before.view || now.anchor !== before.anchor) return false;
    return now.instances === before.instances || now.fromMs === null ||
      now.instances.some((i) => sameOccurrence(i, target));
  };

  // Only the latest choice can replace the editor. A late answer (even an error) must leave newer input alone.
  const replace = async <T>(
    target: Occurrence | null,
    read: () => Promise<T>,
    show: (value: T, opening: Pick<Editing, "session" | "byKey">) => void | Promise<void>,
    drop?: CalendarDrop,
  ): Promise<boolean> => {
    const { editing: at, scopeAsk } = get();
    if (scopeAsk) return false;
    cancelSwitch();
    request++;
    const before = host.shown.get();
    const byKey = host.openedByKey?.();
    const swap: Switch = { drop, from: at?.session, cancelled: false, finished: !!pending?.finished && pending.from === at?.session };
    pending = swap;
    const current = () => {
      const { editing, scopeAsk } = get();
      return pending === swap && !swap.cancelled && !scopeAsk && editing?.session === swap.from &&
        (!editing || !unsavedIn(editing)) && (!target || stillShown(before, target));
    };
    let value: T;
    try {
      if (at && (!(await readyToLeave(at)) || !current())) return false;
      value = await read();
      if (!current()) return false;
      pending = undefined;
    } catch (e) {
      if (current()) host.error(messageOf(e));
      return false;
    } finally {
      if (pending === swap) {
        cancelSwitch();
        pending = undefined;
        const live = get().editing;
        if (swap.finished && live && live.session === swap.from && !unsavedIn(live) && !get().scopeAsk) closeEditing();
      }
    }
    await show(value, { session: ++sessions, byKey });
    return true;
  };

  /**
   * The open event read again into the same opening, one read at a time (each answer lands in the order asked, so an older
   * "sending" never covers a newer "failed": round 3 #8). A field the user left as it was follows the event; one they
   * changed stays theirs (round 3 #4: a title typed never keeps a guest list another window changed). A read a save
   * overtook is dropped.
   */
  let rereads: Promise<unknown> = Promise.resolve();
  const rereadOpen = (editing: Editing, afterUndo?: Restored): Promise<void> => {
    const run = rereads.then(() => rereadNow(editing.session, afterUndo));
    rereads = run.catch(() => {});
    return run;
  };
  const rereadNow = async (session: number, afterUndo?: Restored): Promise<void> => {
    const editing = get().editing;
    if (!editing?.event || editing.session !== session) return;
    const key = afterUndo ? afterUndo.occurrenceKey : editing.occurrenceKey;
    const read = await host.rpc.call("calendar.event", { id: afterUndo?.id ?? editing.event.id, occurrenceKey: key ?? undefined });
    if (!read && afterUndo && get().editing === editing && !unsavedIn(editing)) return finishEditing(session);
    // (the occurrence that was open, by its time: the fields it brings are its own, never the series' first's)
    const place = read && (await placed(read, key, instantOfTime(editing.event.start, host.zone())));
    set((s) => {
      if (!place || s.editing?.session !== session || s.editing.event !== editing.event) return {};
      return { editing: { ...s.editing, ...place, draft: merged(draftOf(editing.event!), draftOf(place.event), s.editing.draft) } };
    });
  };

  /**
   * An event as an opening shows it, and its place in a series (Astra's review of stage 5's phone tab, #1, and the
   * verification of it): a series reached with no occurrence (made repeating elsewhere since it was opened, or opened from
   * a list read before that) is shown as its occurrence nearest `near` (the time that was shown), read in that occurrence's
   * own times, so "Only this one" changes the one that was open, never moves it onto the series' first. One that isn't
   * in a series asks nothing. None found: the question still comes, and "this one" is refused rather than reach them all.
   */
  const placed = async (read: CalendarEventView, key: string | null, near: number | null): Promise<Placed> => {
    const recurring = inSeries(read);
    if (!recurring) return { event: read, recurring, occurrenceKey: read.recurrenceId === "" ? null : key };
    if (key !== null || !read.rrule || near === null) return { event: read, recurring, occurrenceKey: key };
    try {
      const around = await host.rpc.call("calendar.range", { fromMs: near - DAY_MS, toMs: near + DAY_MS, calendarIds: [read.calendarId] });
      const nearest = around.filter((i) => i.eventId === read.id).sort((a, b) => Math.abs(a.startMs - near) - Math.abs(b.startMs - near))[0];
      const one = nearest && (await host.rpc.call("calendar.event", { id: read.id, occurrenceKey: nearest.occurrenceKey }));
      return one ? { event: one, recurring: inSeries(one), occurrenceKey: nearest.occurrenceKey } : { event: read, recurring, occurrenceKey: null };
    } catch {
      return { event: read, recurring, occurrenceKey: null };
    }
  };

  /**
   * An instance shown (in a list read before the event changed, perhaps) as its opening shows it: a series' occurrence by
   * its key, or, when the list had it as no occurrence, the one at the time it was shown.
   */
  const placedInstance = async (i: Pick<CalendarInstance, "eventId" | "occurrenceKey" | "recurring"> & { startMs?: number }) => {
    const key = i.recurring ? i.occurrenceKey : null;
    const read = await host.rpc.call("calendar.event", { id: i.eventId, occurrenceKey: key ?? undefined });
    return read ? placed(read, key, i.startMs ?? instantOfTime(read.start, host.zone())) : null;
  };

  const readInstance = async (i: Parameters<typeof placedInstance>[0]): Promise<Placed> => {
    const place = await placedInstance(i);
    // The phone can open an event while its first calendar list is still loading.
    const scope = host.scope?.();
    const state = host.shown.get().state;
    if (!place || ((state.enabled || scope) && !state.calendars.some((c) => c.id === place.event.calendarId && inScope(c, scope))))
      throw new Error(t("calendar.refused.gone"));
    return place;
  };

  // A series can project an event for a key that was excluded or moved since the grid loaded.
  const verifiedInstance = async (i: CalendarInstance, write: boolean): Promise<Placed> => {
    const [place, hits] = await Promise.all([
      placedInstance(i),
      host.rpc.call("calendar.range", { fromMs: i.startMs, toMs: i.startMs + 1, calendarIds: [i.calendarId] }),
    ]);
    const home = host.shown.get().state.calendars.find((c) => c.id === i.calendarId && c.visible && inScope(c, host.scope?.()));
    const present = hits.some((h) => h.eventId === i.eventId && h.occurrenceKey === i.occurrenceKey &&
      h.startMs === i.startMs && h.endMs === i.endMs && h.recurring === i.recurring);
    if (!home || !present || !place || place.event.id !== i.eventId || place.event.calendarId !== i.calendarId)
      throw new Error(t("calendar.menu.changed"));
    if (write && (!home.writable || !place.event.writable)) throw new Error(t("calendar.refused.readonly"));
    return place;
  };

  // A wall time in the repeated hour can identify the wrong instant. Keep the occurrence's actual time.
  const copiedTime = (time: CalendarTime, ms: number) =>
    time.kind === "zoned" && instantOfTime(time, time.zone) !== ms ? zonedAt(ms, time.zone) : time;

  const deleteEditing = async (scope?: CalendarScope, tell?: boolean, target?: CalendarInstance): Promise<void> => {
    const { editing, scopeAsk } = get();
    if (!editing?.event) return closeEditing();
    const event = editing.event;
    // While the user considers a question a sync can change the series, its guests or this occurrence.
    if (scopeAsk && scopeAsk.action !== "save" && scopeAsk.target) {
      target = scopeAsk.target;
      try {
        const current = await verifiedInstance(target, true);
        if (get().scopeAsk !== scopeAsk || get().editing !== editing) return;
        if (current.recurring !== editing.recurring || current.occurrenceKey !== editing.occurrenceKey ||
            current.event.invites?.revision !== event.invites?.revision) throw new Error(t("calendar.menu.changed"));
      } catch (e) {
        if (get().scopeAsk !== scopeAsk) return;
        set({ scopeAsk: null });
        return host.error(messageOf(e));
      }
    }
    if (editing.recurring && !scope) return void set({ scopeAsk: { action: "delete", target } });
    // stage 6: the whole of an event whose invitations went out: tell its guests it's cancelled, or only delete it here (one
    // occurrence deleted is a change the next Send update carries)
    const whole = !editing.recurring || scope === "all";
    if (whole && invited(event) && tell === undefined) return void set({ scopeAsk: { action: "tell", scope, target } });
    if (whole && tell) {
      try {
        // (as it was shown: a send or change elsewhere since is refused, and shown here again: verification #9)
        await host.rpc.call("calendar.tellGuests", { id: event.id, cancel: true, revision: event.invites?.revision });
        finishEditing(editing.session);
        host.said(t("calendar.invites.cancelled", { title: event.title || t("calendar.untitled") }));
        await host.engine.refresh();
      } catch (e) {
        host.error(messageOf(e));
      }
      return;
    }
    try {
      const { undo: token } = await host.rpc.call("calendar.delete", { id: event.id, occurrenceKey: editing.occurrenceKey ?? undefined, scope: editing.recurring ? scope : undefined });
      if (!whole && invited(event)) host.recheckInvitations?.(event.seriesId ?? event.id, event.calendarId);
      finishEditing(editing.session);
      host.said(t("calendar.deleted", { title: event.title || t("calendar.untitled") }), undoOf(token, editing.session));
      await host.engine.refresh();
    } catch (e) {
      host.error(messageOf(e));
      updateSession(editing.session, (s) => (s.editing?.background ? { editing: { ...s.editing, background: false } } : {}));
      // (refused because it was made repeating elsewhere: the opening learns it, and asks which ones next time)
      void rereadOpen(get().editing?.session === editing.session ? get().editing! : editing);
    }
  };

  /** An event's times, dragged to these instants, on the clock it was kept in. */
  const timesAt = (event: CalendarEventView, startMs: number, endMs: number): Pick<CalendarEventDraft, "allDay" | "start" | "end"> => {
    if (event.allDay) return { allDay: true, start: { kind: "date", date: wallOf(startMs).slice(0, 10) }, end: { kind: "date", date: wallOf(endMs).slice(0, 10) } };
    const zone = event.start.kind === "zoned" ? event.start.zone : host.zone();
    const endZone = event.end.kind === "zoned" ? event.end.zone : zone;
    return { allDay: false, start: { kind: "zoned", local: wallOfZone(startMs, zone), zone }, end: { kind: "zoned", local: wallOfZone(endMs, endZone), zone: endZone } };
  };

  /** The event a question is waiting on, dragged again: the same question, about where it is now. Back where it was, there's nothing to ask. */
  const moveAsked = (i: CalendarInstance, startMs: number, endMs: number) => {
    const { editing, scopeAsk } = get();
    if (scopeAsk?.action !== "save" || scopeAsk.saving || !editing?.event || editing.drop?.scope) return;
    const { event, draft: was, dropped } = editing;
    // (one changed on its own has no key of its own; a series without one isn't on any of its days: which one can't be told)
    if (i.eventId !== event.id || (event.recurrenceId === "" && i.occurrenceKey !== editing.occurrenceKey)) return;
    const instant = (time: CalendarEventDraft["start"]) => instantOfTime(time, host.zone());
    const at = timesAt(event, startMs, endMs);
    // A length dragged leaves the start as the card has it, typed there or not. Back at its own time, an edge is written as
    // the event has it (by the minute, as a drag is: a provider's own way to write it isn't a change).
    const stays = startMs === i.startMs && was.allDay === event.allDay && instant(was.start) < endMs;
    const own = (time: CalendarEventDraft["start"], ms: number) => Math.floor(instant(time) / 60_000) === Math.floor(ms / 60_000);
    const start = stays ? was.start : own(event.start, startMs) ? event.start : at.start;
    const end = own(event.end, endMs) ? event.end : at.end;
    const typed = stays && JSON.stringify(was.start) !== JSON.stringify((dropped ?? event).start);
    const draft: CalendarEventDraft = { ...was, allDay: at.allDay, start, end };
    const moved = start !== event.start || end !== event.end;
    // the new preview first: the event never shows where it was in between
    const drop = moved ? host.engine.previewDrop(i, stays ? instant(start) : startMs, endMs) : undefined;
    editing.drop?.finish(false);
    const next: Editing = { ...editing, drop, dropped: typed ? undefined : { start, end }, draft };
    set({ editing: next, scopeAsk: unsavedIn(next) ? { action: "save" } : null });
  };

  return {
    defaultCalendarId,
    closeEditing,
    saveEditing,
    leaveEditing,
    cancelSwitch,
    deleteEditing,

    // A menu acts on the occurrence under the pointer, even when the inspector was editing another event.
    async actOnInstance(i, action) {
      await replace(i, () => verifiedInstance(i, action !== "open"), async (place, opening) => {
        if (action === "duplicate") {
          // Copy one occurrence. Its invitations, repeat rule and source email belong to the original.
          const { calendarId, title, location, notes, meetingUrl, start, end, allDay, alerts, busy, protection, visibility, emailAlerts } = place.event;
          const draft = { calendarId, title, location, notes, meetingUrl, start: copiedTime(start, i.startMs), end: copiedTime(end, i.endMs), allDay, alerts, busy, ...(protection && { protection }), ...(visibility && { visibility }), ...(emailAlerts && { emailAlerts }) };
          host.engine.select(null);
          set({ editing: { event: null, occurrenceKey: null, recurring: false, draft, fresh: true, ...opening }, scopeAsk: null });
          return;
        }
        host.engine.select({ eventId: i.eventId, occurrenceKey: i.occurrenceKey });
        // deleted with nothing to ask, its card doesn't open to close again (plan 536)
        const background = action === "delete" && !place.recurring && !invited(place.event);
        set({ editing: { ...place, draft: draftOf(place.event), fresh: false, keyboard: action === "open", ...(background && { background }), ...opening }, scopeAsk: null });
        if (action === "delete") await deleteEditing(undefined, undefined, i);
      });
    },

    async openInstance(i, how) {
      await replace(i, () => readInstance(i), (place, opening) => {
        host.engine.select({ eventId: i.eventId, occurrenceKey: place.occurrenceKey ?? i.occurrenceKey });
        set({ editing: { ...opening, ...place, draft: draftOf(place.event), fresh: false, keyboard: how?.keyboard }, scopeAsk: null });
      });
    },

    newEvent(span, fields = {}, accountId, targetId) {
      return replace(null, async () => {
        await calendarsRead();
        if (targetId !== undefined) {
          const selected = host.shown.get().state.calendars.find((c) => c.id === targetId);
          if (!selected?.writable || !inScope(selected, host.scope?.())) throw new Error(t("calendar.chooseSource"));
          return selected.id;
        }
        const id = defaultCalendarId(accountId);
        if (id === null) throw new Error(t("calendar.noCalendar"));
        return id;
      }, (calendarId, opening) => {
        const at = now();
        const anchor = host.shown.get().anchor;
        const base = fields.sourceMessageId ? at : anchor || at;
        const startMs = span?.startMs ?? snapped(dayStart(base), (dayStart(base) === dayStart(at) ? new Date(at).getHours() + 1 : 9) * 60);
        const defaults = host.defaults?.();
        const endMs = span?.endMs ?? startMs + (defaults?.duration ?? 60) * 60_000;
        const allDay = span?.allDay === true;
        const zone = defaults?.zone ?? host.zone();
        const draft: CalendarEventDraft = allDay
          ? { calendarId, title: "", busy: !!fields.protection, start: { kind: "date", date: wallOf(startMs).slice(0, 10) }, end: { kind: "date", date: wallOf(endMs).slice(0, 10) }, allDay: true }
          : // (in the hour the clocks go back, a wall time names two instants: the one given is kept, Astra's review #5)
            { calendarId, title: "", start: zonedAt(startMs, zone), end: zonedAt(endMs, zone), allDay: false, ...(defaults?.reminder != null && { alerts: [defaults.reminder] }) };
        host.engine.select(null);
        // (a new event from an email is made with its title and link at once: Astra round 2 #5)
        set({ editing: { event: null, occurrenceKey: null, recurring: false, draft: { ...draft, ...fields }, fresh: true, automaticBusy: !fields.protection, ...opening }, scopeAsk: null });
        // Let the caller reveal the chosen time before the editor measures its anchor.
        span?.onOpen?.();
      });
    },

    edit(patch) {
      cancelSwitch();
      set(({ editing }) => {
        if (!editing) return {};
        const automaticBusy = editing.automaticBusy && patch.busy === undefined && !patch.protection;
        const draft = { ...editing.draft, ...patch };
        if (automaticBusy && patch.allDay !== undefined) draft.busy = !patch.allDay;
        return { editing: { ...editing, automaticBusy, draft } };
      });
    },

    async retime(i, startMs, endMs) {
      const at = get().editing;
      if (get().scopeAsk) return moveAsked(i, startMs, endMs);
      const wasOpen = !!at && !at.background;
      const drop = host.engine.previewDrop(i, startMs, endMs);
      await replace(i, () => readInstance(i), async (place, { session }) => {
        if (!place.event.writable) return drop.finish(false);
        const { event, occurrenceKey, recurring } = place;
        const draft = { ...draftOf(event), ...timesAt(event, startMs, endMs) };
        const background = !wasOpen && !recurring;
        if (!background) host.engine.select({ eventId: i.eventId, occurrenceKey: occurrenceKey ?? i.occurrenceKey });
        set({ editing: { event, occurrenceKey, recurring, draft, fresh: false, session, drop, dropped: { start: draft.start, end: draft.end }, background }, scopeAsk: null });
        if (await saveEditing() && background && get().editing?.session === session && !get().scopeAsk && !unsavedIn(get().editing!)) finishEditing(session);
      }, drop);
    },

    async answerScope(scope) {
      const { scopeAsk: ask, editing } = get();
      if (!ask || !editing || ask.action === "tell" || editing.drop?.scope) return;
      if (ask.action === "delete") return deleteEditing(scope);
      if (ask.saving) return;
      if (editing.drop) editing.drop.scope = scope;
      const submitted = { action: "save", saving: true } as const;
      set({ scopeAsk: submitted });
      let saved = false;
      try {
        saved = await saveEditing(scope);
        return saved;
      } finally {
        updateSession(editing.session, (s) => s.scopeAsk === submitted ? { scopeAsk: saved ? null : ask } : {});
      }
    },

    answerTell(tell) {
      const ask = get().scopeAsk;
      if (ask?.action !== "tell") return Promise.resolve();
      return deleteEditing(ask.scope, tell);
    },

    discardTyped() {
      set((s) => (s.editing?.event ? { editing: { ...s.editing, draft: draftOf(s.editing.event) } } : {}));
    },

    /** Cancel only the requested action. A delete question can sit over unsaved edits. */
    cancelScope() {
      const { scopeAsk, editing } = get();
      if (!scopeAsk || editing?.drop?.scope || (scopeAsk.action === "save" && scopeAsk.saving)) return;
      if (scopeAsk.action !== "save") return void set({ scopeAsk: null });
      editing?.drop?.finish(false);
      set((s) => (s.editing?.event ? { scopeAsk: null, editing: { ...s.editing, drop: undefined, draft: draftOf(s.editing.event) } } : { scopeAsk: null }));
    },

    /**
     * Stage 6: Send invitations (or Send update) for the open event: what's typed is saved first, then the account sends it.
     * The event is read again, its state now as sent.
     */
    async sendInvites(heard = () => false) {
      const asked = get().editing;
      if (!asked || !(await saveEditing())) return false;
      const editing = get().editing;
      // the opening Send was pressed in, as its save left it: another opened meanwhile is never the one sent (Astra's #2)
      if (!editing || editing.session !== asked.session) return false;
      const event = editing.event;
      if (!event?.invites) return false;
      // the guests as the user approved them when they pressed Send: a save that brought back one they never saw (added in
      // another window meanwhile) sends nothing, and shows it here to look over (verification #3)
      const approved = new Set((asked.draft.guests ?? []).map((g) => g.email.trim().toLowerCase()));
      if ((draftOf(event).guests ?? []).some((g) => !approved.has(g.email.toLowerCase()))) {
        host.error(t("calendar.invites.changedElsewhere"));
        return false;
      }
      let told = false;
      try {
        const update = event.invites.state === "changed";
        // the revision shown: one changed elsewhere since is refused, and shown again here to look over (Astra's #3)
        const { sent } = await host.rpc.call("calendar.tellGuests", { id: event.id, revision: event.invites.revision });
        told = sent > 0;
        if (!told || !heard()) host.said(sent ? t(update ? "calendar.invites.updateSent" : "calendar.invites.sentSnack", { count: event.attendees.length }) : t("calendar.invites.nothing"));
      } catch (e) {
        host.error(messageOf(e));
      }
      await rereadOpen(editing);
      await host.engine.refresh();
      return told;
    },

    /** Stage 6: the open event read again when a message of its last send leaves the outbox, or fails there. */
    watchInvites(ops) {
      if (!ops.length) return () => {};
      const ids = new Set(ops);
      const reread = () => {
        const editing = get().editing;
        if (editing) void rereadOpen(editing);
      };
      const off = host.rpc.on("op", (op) => {
        if (ids.has(op.id) && op.state !== "queued" && op.state !== "running") reread();
      });
      // (one that left before this listened is read now)
      if (get().editing?.event?.invites?.state === "sending") reread();
      return off;
    },

    rereadOpen() {
      const editing = get().editing;
      return editing?.event ? rereadOpen(editing) : Promise.resolve();
    },

    async resolveConflict(id, keep) {
      try {
        await host.rpc.call("calendar.resolve", { id, keep });
      } catch (e) {
        host.error(messageOf(e));
      }
    },

    unsaved() {
      const e = get().editing;
      return e !== null && unsavedIn(e);
    },
  };
}
