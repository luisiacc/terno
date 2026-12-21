import { claim, createUndo, runClaimed, type Undo } from "@terno/client/undo";
import { FLOAT_INSET } from "@terno/ui/lib/float-inset";
import { t } from "@terno/i18n";
import type { ReactNode } from "react";
import { create } from "zustand";
import { getApp } from "~/state/app";

/**
 * The docked snackbar's state (plan 13): one snack at a time, docked at the
 * bottom of the thread list. A user's snack replaces the current one; a
 * snack with the current one's id updates it in place; background news waits
 * behind the user's own snacks. Its lifetime is a countdown that pauses
 * while the dock is hovered or focused, the window is hidden, or a dialog or
 * blocking screen covers the app. No React here: anything can call it.
 *
 * Plan 232: a modal surface (Settings) can open a room for the dock; what the
 * user's own action says while it's open is said there, not behind it.
 */

export type SnackTone = "neutral" | "success" | "warning" | "error" | "loading";

/** z / ⌘Z and a snack's Undo run the same token, once (@terno/client/undo, the phone's too: plan 375). */
export type { Undo };

export interface SnackAction {
  label: string;
  /** not needed with `undo` */
  onClick?: () => void;
  /** the accessible name when the label alone is ambiguous ("Undo archive") */
  name?: string;
  /** the undo it runs: its z keycap shows while z would run the same one */
  undo?: Undo;
  /** a secondary that reads as a sentence (Remove's mute offer): on its own line under the message, at any width */
  below?: boolean;
}

export interface SnackInput {
  /** a snack with the current one's id updates it in place */
  id?: string;
  message: string;
  /** a second, quieter line */
  description?: string;
  /** the primary action: a pill whose border is the countdown */
  action?: SnackAction;
  /** a quiet text button before it ("View") */
  secondary?: SnackAction;
  /** ms; a loading snack without one stays until its id is updated or dismissed */
  duration?: number;
  tone?: SnackTone;
  /** news nobody just asked for (a send's result, the engine's adds): waits behind a snack that offers something */
  background?: boolean;
  /**
   * Plan 188 (Codex review): its time is someone else's clock (a held send goes at the backend's moment), so nothing
   * pauses it: a ring held on hover or focus would show time that isn't there
   */
  steady?: boolean;
}

export interface Snack extends Omit<SnackInput, "id" | "duration" | "tone" | "background"> {
  id: string;
  /** a new snack (not an update): its content enters and is announced */
  seq: number;
  tone: SnackTone;
  duration: number;
  /** what the live region says (progress updates don't change it) */
  spoken: string;
  /** changes each time it's to be said (a new snack, an error in place) */
  heard: number;
  /** a custom body (the categorization snackbar) in the dock's surface */
  render?: () => ReactNode;
  /** background news (or a late job result): other news may replace it, the user's own snacks hold against it */
  news?: boolean;
  /** plan 232: the room it was said in (Settings): the dock shows it there while that room is open */
  room?: string;
}

export type PauseReason = "hover" | "focus" | "hidden" | "blocked" | "busy" | "expanded";

/** Elapsed time of the current snack: `elapsed` until `since` (null while paused), then running. */
export interface Countdown {
  elapsed: number;
  since: number | null;
}

/** As today's toasts: 4 s; one with an action, or an error, 6 s (a pointer has to reach the list's bottom, an error says more). */
export const DEFAULT_MS = 4000;
export const ACTION_MS = 6000;
/** Background snacks waiting their turn, newest kept. */
const QUEUE_MAX = 3;

export const clock = { now: (): number => performance.now() };

interface SnackState {
  current: Snack | null;
  /** what the dock draws: the current snack, or the one fading out */
  last: Snack | null;
  countdown: Countdown;
  paused: readonly PauseReason[];
  /** z's undo, until another replaces it */
  undo: Undo | null;
  /** undos on their way (from z or a button): what waits on the user's undo holds while one runs (plan 192) */
  undoing: number;
  /** what the dock takes while it shows in the app (dockReserve): the reader pads its scroll end by it, List's rows end above it */
  inset: number;
  /** plan 232: the same while it shows in a room: the room's scroller pads its end by it */
  roomInset: number;
  /** plan 232: the room open over the app (Settings), where the user's own snacks are said */
  room: string | null;
  /** plan 162 (after ai162-r02): what stands at the page's foot under the dock, wherever it is (the digest's decision bar) */
  pageLift: number;
}

/** Plan 160: the room a toast of this height takes at a pane's foot: the card and --float-inset on each side of it */
export const dockReserve = (height: number): number => (height > 0 ? Math.ceil(height) + 2 * FLOAT_INSET : 0);

export const useSnack = create<SnackState>(() => ({ current: null, last: null, countdown: { elapsed: 0, since: null }, paused: [], undo: null, undoing: 0, inset: 0, roomInset: 0, room: null, pageLift: 0 }));

let seq = 0;
let heard = 0;
let ids = 0;
let publication = 0;

/** Background news is waiting behind the current snack. */
export const newsWaiting = (): boolean => queue.length > 0;

/** Ownership changes even when newer feedback waits in the queue. */
export const snackPublication = (): number => publication;
let timer: ReturnType<typeof setTimeout> | null = null;
/** what show() takes: an input, and (queued or late) the room it was said in, decided when it was */
type Entry = SnackInput & { render?: () => ReactNode; room?: string };
let queue: Entry[] = [];
/** loading snacks another one replaced, and their rooms: their results wait their turn instead of taking the dock back */
const displaced = new Map<string, string | undefined>();

export function elapsedAt(c: Countdown, now: number): number {
  return c.elapsed + (c.since === null ? 0 : now - c.since);
}

/** What's left of the current snack's lifetime (Infinity for one that never expires, 0 for none). */
export function remaining(state: SnackState = useSnack.getState(), now = clock.now()): number {
  if (!state.current) return 0;
  return Math.max(0, state.current.duration - elapsedAt(state.countdown, now));
}

function schedule(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  const s = useSnack.getState();
  if (!s.current || s.countdown.since === null || !Number.isFinite(s.current.duration)) return;
  const id = s.current.id;
  timer = setTimeout(() => dismissSnack(id), remaining(s));
}

const fresh = (paused: readonly PauseReason[]): Countdown => ({ elapsed: 0, since: paused.length ? null : clock.now() });
/**
 * What the live region says. Plan 188: a snack with an action says how to reach it, Z only when Z runs this very Undo
 * (the same rule as its keycap) and single keys are on; F6 always reaches the dock.
 */
function spokenOf(s: { message: string; description?: string; action?: SnackAction; room?: string }): string {
  const said = s.description ? `${s.message}. ${s.description}` : s.message;
  if (!s.action) return said;
  const action = s.action.name ?? s.action.label;
  // plan 232: in a room (a dialog) neither z nor F6 reaches it: it's the dialog's last stop
  if (s.room) return `${said}. ${t("snack.action.sr.room", { action })}`;
  const z = zHolds(useSnack.getState(), s.action.undo) && getApp().settings?.characterKeys !== false;
  return `${said}. ${t(z ? "snack.action.sr.undo" : "snack.action.sr", { action })}`;
}

function durationOf(input: SnackInput): number {
  if (input.tone === "loading" && input.duration === undefined) return Infinity;
  return input.duration ?? (input.action || input.tone === "error" ? ACTION_MS : DEFAULT_MS);
}

/** Does the current snack hold the dock against background news? */
function holds(s: SnackState): boolean {
  const c = s.current;
  if (!c) return false;
  if (c.render || c.action || c.tone === "error" || s.paused.includes("hover") || s.paused.includes("focus")) return true;
  // what the user just did is read before anything they didn't ask for (a job's progress isn't something to read)
  return !c.news && c.tone !== "loading";
}

function show(input: Entry): string {
  publication++;
  const s = useSnack.getState();
  const tone = input.tone ?? "neutral";
  const { id: _, duration: __, background, room: ___, ...rest } = input;
  const paused = input.steady ? [] : s.paused;
  if (input.id !== undefined && s.current?.id === input.id) {
    // an update: same entry (and room), the lifetime starts over (a loading snack's result gets its whole time)
    const current: Snack = { ...s.current, description: undefined, action: undefined, secondary: undefined, ...rest, tone, duration: durationOf(input), spoken: spokenOf({ ...input, room: s.current.room }), heard: ++heard };
    useSnack.setState({ current, last: current, countdown: fresh(paused) });
    schedule();
    return input.id;
  }
  const id = input.id ?? `snack-${++ids}`;
  const late = input.id !== undefined && displaced.has(input.id);
  const lateRoom = late ? displaced.get(id) : undefined;
  if (late) displaced.delete(id);
  const news = !!background || late;
  // plan 232: what the user does is said in the room they did it in (a late result: the room its job began in); news
  // about mail stays the app's, held behind the room. Only while that room is still open
  const said = "room" in input ? input.room : late ? lateRoom : news ? undefined : (s.room ?? undefined);
  const room = said !== undefined && said === s.room ? said : undefined;
  if (news && holds(s)) {
    queue = [...queue.filter((q) => q.id !== id), { ...input, id, background: true, room }].slice(-QUEUE_MAX);
    return id;
  }
  // (one with a lifetime has no result coming under its id)
  if (s.current?.tone === "loading" && s.current.duration === Infinity) displaced.set(s.current.id, s.current.room);
  const current: Snack = { ...rest, id, seq: ++seq, tone, duration: durationOf(input), spoken: spokenOf({ ...input, room }), heard: ++heard, news, room };
  // plan 158: a hover held the snack it was over, not the next: one that comes under a resting pointer (Undo's
  // "Restored", after a click on Undo) runs out, and the pointer moving over it holds it again (the dock's pointermove)
  const kept = s.paused.filter((r) => r !== "hover");
  useSnack.setState({ current, last: current, paused: kept, countdown: fresh(input.steady ? [] : kept) });
  schedule();
  return id;
}

type Options = Omit<SnackInput, "message" | "tone">;

/**
 * Plan 158: a snack that only says something happened (no action, no body of its own, nothing in progress or wrong)
 * is about the list it was said in; moving to another list makes it stale. One with Undo keeps its time (z runs it anyway).
 */
export function staleOnMove(c: Pick<Snack, "action" | "secondary" | "render"> & { tone?: SnackTone }): boolean {
  const tone = c.tone ?? "neutral";
  return !c.action && !c.secondary && !c.render && (tone === "success" || tone === "neutral");
}

/** Plan 232: a room opens over the app (Settings): the user's snacks are said there from now on. */
export function openRoom(name: string): void {
  useSnack.setState({ room: name });
}

/**
 * Plan 232: the room closed. Its confirmation was about it and goes with it; anything still worth having (an error, an
 * Undo) moves to the app's dock with its time left.
 */
export function closeRoom(name: string): void {
  const s = useSnack.getState();
  if (s.room === name) useSnack.setState({ room: null, roomInset: 0 });
  // what waits in the queue goes the same way; a job still running is the app's now (a reopened room is a new visit)
  queue = queue.flatMap((q) => (q.room !== name ? [q] : staleOnMove(q) ? [] : [{ ...q, room: undefined }]));
  for (const [id, room] of displaced) if (room === name) displaced.set(id, undefined);
  const c = s.current;
  if (c?.room === name) {
    if (staleOnMove(c)) dismissSnack(c.id);
    else {
      // (its hint is the app's now: z and F6 reach it)
      const moved = { ...c, room: undefined };
      moved.spoken = spokenOf(moved);
      useSnack.setState({ current: moved, last: moved });
    }
  }
  // (one fading out in the room is gone with it)
  const last = useSnack.getState().last;
  if (last?.room === name && useSnack.getState().current !== last) useSnack.setState({ last: null });
}

/** Shows a snack in the dock, replacing whatever is there; returns its id. */
export const snack = Object.assign((input: SnackInput | string, options?: Options): string => show(typeof input === "string" ? { ...options, message: input } : input), {
  success: (message: string, options?: Options) => show({ ...options, message, tone: "success" }),
  warning: (message: string, options?: Options) => show({ ...options, message, tone: "warning" }),
  error: (message: string, options?: Options) => show({ ...options, message, tone: "error" }),
  /** stays until its id is updated or dismissed */
  loading: (message: string, options?: Options) => show({ ...options, message, tone: "loading" }),
  /** a job's progress: only while its snack is still the one shown (never takes the dock back), and not announced */
  progress: (id: string, message: string) => patchSnack(id, { message }),
  /** a body of its own in the dock's surface; `message` is what's announced */
  custom: (input: { id?: string; message: string; duration: number; render: () => ReactNode }) => show(input),
});

/** Gives the current snack (if still `id`) a body of its own, in place: same entry, the countdown and duration run on, nothing said again. */
export function growSnack(id: string, render: () => ReactNode): boolean {
  const s = useSnack.getState();
  if (s.current?.id !== id) return false;
  const current = { ...s.current, render };
  useSnack.setState({ current, last: current });
  return true;
}

/** Changes the current snack if it's still `id`: no new entry, the lifetime runs on; `announce` says it again. */
export function patchSnack(id: string, patch: Partial<Pick<Snack, "message" | "description" | "tone" | "secondary">>, announce = false): void {
  const s = useSnack.getState();
  if (s.current?.id !== id) return;
  const next = { ...s.current, ...patch };
  const current = announce ? { ...next, spoken: spokenOf(next), heard: ++heard } : next;
  useSnack.setState({ current, last: current });
}

/** Closes the current snack (only if it's `id`, when given); a queued one takes its place. */
export function dismissSnack(id?: string): void {
  const s = useSnack.getState();
  if (!s.current || (id !== undefined && s.current.id !== id)) return;
  if (timer) clearTimeout(timer);
  timer = null;
  displaced.delete(s.current.id);
  useSnack.setState({ current: null, countdown: { elapsed: 0, since: null } });
  // a queued result whose undo already ran (z meanwhile) has nothing left to say
  let next = queue.shift();
  while (next?.action?.undo && next.action.undo.state !== "ready") next = queue.shift();
  if (next) show(next);
}

/** What `id` said no longer holds (plan 25: the account signed in): gone from the dock, and from the queue if it waits there. */
export function withdrawSnack(id: string): void {
  queue = queue.filter((q) => q.id !== id);
  displaced.delete(id);
  dismissSnack(id);
  if (useSnack.getState().last?.id === id) useSnack.setState({ last: null });
}

/** A click on an action: the snack closes first, so whatever the action shows next stays. */
export function runAction(which: "action" | "secondary"): void {
  const current = useSnack.getState().current;
  const action = current?.[which];
  if (!current || !action) return;
  dismissSnack(current.id);
  const undo = action.undo;
  if (undo) runUndo(undo).catch((e: unknown) => undoFailed(e, undo));
  else action.onClick?.();
}

export function pause(reason: PauseReason): void {
  const s = useSnack.getState();
  if (s.paused.includes(reason)) return;
  // (a steady snack's reason is kept, for the one after it; its own clock runs on)
  const countdown = s.countdown.since === null || s.current?.steady ? s.countdown : { elapsed: elapsedAt(s.countdown, clock.now()), since: null };
  useSnack.setState({ paused: [...s.paused, reason], countdown });
  schedule();
}

export function resume(reason: PauseReason): void {
  const s = useSnack.getState();
  if (!s.paused.includes(reason)) return;
  const paused = s.paused.filter((r) => r !== reason);
  const countdown = paused.length || s.countdown.since !== null ? s.countdown : { elapsed: s.countdown.elapsed, since: clock.now() };
  useSnack.setState({ paused, countdown });
  schedule();
}

/** z's undo from now on (an action, a filing, a discarded draft, a compose conversion). */
const calendarHistory: Undo[] = [];

export function registerUndo(run: () => unknown, group?: "calendar"): Undo {
  const undo = createUndo(run);
  if (!group || useSnack.getState().undo !== calendarHistory.at(-1)) calendarHistory.length = 0;
  if (group === "calendar") {
    calendarHistory.push(undo);
    if (calendarHistory.length > 50) calendarHistory.shift();
  }
  useSnack.setState({ undo });
  return undo;
}

/**
 * Runs an undo once, from z or a button: the snack offering it goes, z stops
 * pointing at it. A failure (thrown or rejected) makes it ready again, z
 * points back at it unless a newer undo took its place, and it rethrows.
 */
export async function runUndo(undo: Undo): Promise<void> {
  // taken before its snack goes: the queue may show another offering this token next (Astra's review)
  if (!claim(undo)) return;
  const s = useSnack.getState();
  if (s.current?.action?.undo === undo) dismissSnack(s.current.id);
  if (useSnack.getState().undo === undo) useSnack.setState({ undo: null });
  useSnack.setState((s) => ({ undoing: s.undoing + 1 }));
  try {
    await runClaimed(undo);
    if (calendarHistory.at(-1) === undo && !useSnack.getState().undo) {
      while (calendarHistory.at(-1)?.state === "done") calendarHistory.pop();
      useSnack.setState({ undo: calendarHistory.at(-1) ?? null });
    }
  } catch (error) {
    if (useSnack.getState().undo === null) useSnack.setState({ undo });
    throw error;
  } finally {
    useSnack.setState((s) => ({ undoing: s.undoing - 1 }));
  }
}

/**
 * Plan 192: the user is busy with the dock (over it, in it, its offers open, an undo of its own running) or an undo is
 * on its way: a timer of the app's own that would move them on waits.
 */
export const dockInUse = (s: Pick<SnackState, "paused" | "undoing">): boolean =>
  s.undoing > 0 || s.paused.some((r) => r === "hover" || r === "focus" || r === "expanded" || r === "busy");

/** An undo that failed says so, with a retry of the same undo (they're idempotent). */
function undoFailed(error: unknown, undo: Undo): void {
  snack.error(t("snack.undoFailed", { error: error instanceof Error ? error.message : String(error) }), { action: { label: t("common.retry"), name: t("snack.retryUndo"), undo } });
}

/** A snack body's own Undo button: runs it once, a failure says so with a retry. */
export function undoNow(undo: Undo): void {
  runUndo(undo).catch((e: unknown) => undoFailed(e, undo));
}

/** z: the last undo, if it's still there. */
export function undoLast(): void {
  const undo = useSnack.getState().undo;
  if (undo) runUndo(undo).catch((e: unknown) => undoFailed(e, undo));
}

/** Does z still run this undo? */
export function zHolds(s: Pick<SnackState, "undo">, undo: Undo | undefined): boolean {
  return !!undo && s.undo === undo && undo.state === "ready";
}

/** Tests: copies of retained identities, without changing their lifetime. */
export function snackRetentionForTests(): { queued: (string | undefined)[]; displaced: string[] } {
  return { queued: queue.map((entry) => entry.id), displaced: [...displaced.keys()] };
}

/** Tests: a clean slate. */
export function resetSnacks(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  queue = [];
  displaced.clear();
  useSnack.setState({ current: null, last: null, countdown: { elapsed: 0, since: null }, paused: [], undo: null, undoing: 0, inset: 0, roomInset: 0, room: null });
}
