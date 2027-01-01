import { todayAvailable } from "~/lib/ai";
import { readStorage, writeStorage } from "~/lib/storage";
import { addressKey, dayKeyOf, DIGEST_FEED_ROW, DIGEST_ROW_ID, type DigestItem, type DigestRow, type FeedRowId, type HistoryKey, type ItemRef, type TodayCounts, type TodayHistoryItem, type TodayList, type ThreadSummary } from "@terno/core";
import { t } from "@terno/i18n";
import { useState } from "react";
import { create } from "zustand";
import { comingBucket, comingUpCount, digestHasRow, feedRows, type FeedRow } from "@terno/client/feed";
import type { TodayTask } from "~/lib/dated";
import { momentsOfList, type Moment } from "~/lib/clear";
import type { ReaderItem } from "~/lib/reader-items";
import { client } from "~/rpc/connection";
import type { Undo } from "~/lib/snack";
import { getApp, navigate, setApp, setAppOpened, useApp } from "./app";
import { moveNextRows, reloadList } from "./list";

/** The feed's groups, rows and words moved to @terno/client (plan 375), so the phone draws What matters alike. */
export { comingBucket, digestLabel, groupDay, groupWeek, type FeedGroupKind, type FeedRow } from "@terno/client/feed";

/**
 * Plan 161: what the digest page was left as, so opening a newsletter and coming back finds it so: the rows unticked
 * (ticked, for automated mail) and where it was scrolled. Its day's: a new digest starts afresh.
 */
export interface DigestPick {
  day: string;
  toggled: ReadonlySet<number>;
  /**
   * Plan 235: read rows the person ticked. An opened row starts unticked on both pages; kept apart from `toggled` so a row
   * that turns read never flips (a digest's unread row unticked, then read, stays unticked).
   */
  readTicked?: ReadonlySet<number>;
  scroll: number;
  /** what this page archived, an entry per Archive: those rows leave it, and its header says it's done (plan 161, pass 2) */
  done?: readonly DigestDone[] | null;
  /** the row a newsletter was opened from: the cursor again on the way back */
  from?: number | null;
  /**
   * Plan 251: the row the list was left on, and its distance from the top of its scroller, so the other form (the page in
   * the reader, the list beside the newsletter) puts it at the same height and the move between them is sideways
   */
  anchor?: { id: number; y: number } | null;
  /**
   * Plan 162 (after ai162-r02): what was opened from the page, recorded the moment it opens. Opened is read and stays in
   * the Inbox (plan 145), so it's out of Archive whichever way the page is come back to; it was learnt from the backend's
   * read mark, which lands after the reader's dwell and reached the page only on a list refresh.
   */
  opened?: ReadonlySet<number>;
}

/** Plan 457: what the digest's page shows (`ids`, in order) and which of them are still in the Inbox (`inbox`). */
export interface DigestView {
  ids: readonly number[];
  inbox: ReadonlySet<number>;
}

/** One Archive from the page: the ids it really archived (they stay out of its list until its Undo), and that Undo (the snack's runs the same one). */
export interface DigestDone {
  ids: readonly number[];
  undo: Undo | null;
}

interface TodayState {
  /**
   * plan 210 (iteration 2): the feed's rows in order (the open part, held rows where they were, the digest's, the history),
   * each by its own id; the list keeps their conversations once each (`useList`), for what acts on conversations
   */
  rows: readonly FeedRow[];
  /** plan 210 (iteration 3): the header's numbers ("1 missed · 3 today · 5 waiting"), the backend's projection's */
  counts: TodayCounts;
  /** plan 204: what Coming up holds, shown or not (never counted) */
  comingUp: number;
  /** plan 222: the answer's items' moments (`momentsOfList`), what a clear What matters reads what you're free until from */
  moments: readonly Moment[];
  /** plan 222: an answer has been published, so zero counts mean clear, never "not loaded yet" */
  answered: boolean;
  /** plan 222: the local day the answer is for (its `now`): a clear day is counted only on an answer for that day */
  answeredDay: string | null;
  /** plan 204: Coming up open under the rest (closed by default; remembered on this machine; iteration 4: the feed's last part) */
  comingUpOpen: boolean;
  /** plan 204 (after the panel, fix 10): the row whose task Later's "Pick a date…" is choosing a moment for */
  laterPick: { rowId: FeedRowId; task: TodayTask; next?: FeedRowId } | null;
  /**
   * plan 210 (iteration 1): the feed item whose Later menu is open (its button, or b), with the task as it was when it
   * opened: a reload meanwhile can't move its presets to another item; `next`, where the keys go once it's acted on
   */
  laterMenu: { rowId: FeedRowId; task: TodayTask; next?: FeedRowId } | null;
  /** plan 210 (iteration 2): the row the right-click menu was opened on, whose task its Done, Remove and Later are */
  menuRow: FeedRowId | null;
  digest: DigestRow | null;
  /** the conversation opened from the digest page: its Back returns there, and only it shows one (plan 161) */
  fromDigest: number | null;
  pick: DigestPick | null;
  /**
   * Plan 312: newsletters the reader took away (Archive, Trash, Spam) on its way back to the digest: their rows leave the
   * page, as its own Archive's do, while they're out of the Inbox (an Undo from anywhere, or an action that failed, and
   * they're back)
   */
  takenAway: ReadonlySet<number>;
  /**
   * Plan 457: the rows the digest's page (either form) shows, in its order, and those of them still in the Inbox: where
   * Archive on a newsletter it opened moves on to. The page's, kept while it's away (List's newsletter is a page over it).
   */
  digestView: DigestView | null;
  /**
   * Plan 166: senders just said not to be newsletters (address keys), left out of every view of the digest at once, before
   * the backend's read agrees (and whatever an older read brings), until their Undo.
   */
  notNewsletters: ReadonlySet<string>;
}

/** Plan 204: Coming up's open or closed, a convenience of this machine's: storage can be missing or refuse. */
const COMING_UP_KEY = "terno.today.comingUp";
const storedComingUp = (): boolean => readStorage(COMING_UP_KEY) === "open";

export const useToday = create<TodayState>(() => ({ rows: [], counts: { missed: 0, today: 0, waiting: 0, overdue: 0 }, comingUp: 0, moments: [], answered: false, answeredDay: null, comingUpOpen: storedComingUp(), laterPick: null, laterMenu: null, menuRow: null, digest: null, fromDigest: null, pick: null, takenAway: new Set(), digestView: null, notNewsletters: new Set() }));

/**
 * Plan 210 (iteration 2): which row the feed has open, and the one a conversation was put away from (Esc, the reader's
 * Close, a second click), where j/k go on from. The app's `selectedId` stays the open conversation; this says which of its
 * rows. `moves` counts the feed's own selections, so an Undo restores its row only when none came since.
 */
export const useFeedRow = create<{
  opened: FeedRowId | null;
  cursor: FeedRowId | null;
  moves: number;
  /**
   * plan 210 (iteration 4): the row Done (or Remove, Later) went on to from one the user had open: its mail opened by the
   * app, but the reading is still theirs, so the next Done goes on again (`leaveFeedRows`)
   */
  carried: FeedRowId | null;
}>(() => ({ opened: null, cursor: null, moves: 0, carried: null }));

/**
 * The feed opens this row (its conversation is the app's to open), or none. A conversation opened through the feed's own
 * row has no way back to the digest, even one the digest opened before: the reader's × and Esc then close it to the feed
 * (Codex review, 2026-11-18: back on the digest, then a newsletter's own row, × went to the digest).
 */
export function openFeedRow(id: FeedRowId | null): void {
  if (id !== null && id !== DIGEST_FEED_ROW && useToday.getState().fromDigest !== null) useToday.setState({ fromDigest: null });
  useFeedRow.setState(({ moves }) => ({ opened: id, ...(id !== null ? { cursor: null } : {}), moves: moves + 1, carried: null }));
}

/**
 * The reader's item whose line holds the keyboard (plan 355; plan 210's iteration 3 had it chosen from an Also line): what
 * D, b, ⇧D, ⇧B and ⇧F and the palette's item commands act on for its conversation, never the feed's open row's item. The
 * line sets it on focus and lets go on blur or when it goes; `later`, the reader's Later menu open (its button, or b), for
 * `laterKey`'s item when a row's (the palette takes the focus, and the line lets go).
 */
export const useReaderChoice = create<{ held: { threadId: number; item: ReaderItem } | null; later: boolean; laterKey: string | null }>(() => ({ held: null, later: false, laterKey: null }));

const heldOf = (threadId: number | null | undefined): ReaderItem | null => {
  const held = useReaderChoice.getState().held;
  return threadId != null && held?.threadId === threadId ? held.item : null;
};

/**
 * The reader's held item of this conversation, while What matters is shown and its line has the focus now (else the feed's
 * row is what's acted on). The focus is asked again, not trusted from the hold: a line moved or replaced under the focus
 * can lose it without a blur, and a stale hold must never take D from the open row (plan 355, found by its e2e).
 */
export const readerHeld = (threadId: number | null | undefined): ReaderItem | null => {
  if (!getApp().today || typeof document === "undefined") return null;
  const line = document.activeElement?.closest<HTMLElement>("[data-testid=thread-dated-item]");
  const item = heldOf(threadId);
  return item && line?.dataset.key === item.key ? item : null;
};

/**
 * `readerHeld`, as the palette reads it: as it was when the palette opened for this conversation (Codex code review of plan
 * 355, #1: opening it takes the focus and the line lets go, yet what ⌘K was pressed over is what its commands act on).
 */
export function useReaderHeld(threadId: number | null | undefined): ReaderItem | null {
  const today = useApp((s) => s.today);
  const [at, setAt] = useState<{ threadId: number | null | undefined; item: ReaderItem | null }>({ threadId: null, item: null });
  if (at.threadId !== threadId) setAt({ threadId, item: heldOf(threadId) });
  return today && at.threadId === threadId ? at.item : null;
}

/**
 * Plan 355 (iteration 4, the owner): what was done while its conversation is open, by its line's key ("dated:42", a
 * waiting row's "waiting"): the reader keeps it on its card, faded and struck through, till nothing on the card is left to
 * do. Noted as the act starts (the re-read that drops it may come first), let go when it fails or the item comes back
 * (Undo). One conversation's at a time.
 */
export const useDoneHere = create<{ threadId: number | null; keys: ReadonlySet<string>; /** iteration 5: each one's Undo, for its tick to untick */ undos: ReadonlyMap<string, Undo> }>(() => ({ threadId: null, keys: new Set<string>(), undos: new Map() }));

export function noteDone(threadId: number, keys: readonly string[], done = true): void {
  const s = useDoneHere.getState();
  // a late failure in a conversation left since never touches the open one's (Codex code review of iteration 4)
  if (!done && s.threadId !== threadId) return;
  const same = s.threadId === threadId;
  const next = new Set(same ? s.keys : []);
  const undos = new Map(same ? s.undos : []);
  for (const k of keys) {
    if (done) next.add(k);
    else next.delete(k);
    // (plan 496, Codex code review) a new Done has no Undo yet: the last one's, still finishing, never lets this note go
    undos.delete(k);
  }
  useDoneHere.setState({ threadId, keys: next, undos });
}

/** Plan 355 (iteration 5): a Done undone, its note let go, unless a newer Done of the key holds another Undo by now. */
function releaseDone(threadId: number, key: string, undo: Undo): void {
  const s = useDoneHere.getState();
  if (s.threadId !== threadId || s.undos.get(key) !== undo) return;
  noteDone(threadId, [key], false);
}

/**
 * Plan 355 (iteration 5): the Undo of a Done noted here, kept for its row's tick (the snack's and z's own). Plan 496: it lets
 * the note go however it's run: a card that closed before it folded (the feed's last row done) never would, and the item
 * came back struck.
 */
export function noteDoneUndo(threadId: number, keys: readonly string[], undo: Undo | null): void {
  const s = useDoneHere.getState();
  if (s.threadId !== threadId || !undo) return;
  const undos = new Map(s.undos);
  for (const k of keys) if (s.keys.has(k)) undos.set(k, undo);
  useDoneHere.setState({ undos });
  undo.undone = () => keys.forEach((k) => releaseDone(threadId, k, undo));
}

/** The card gone (nothing left to do): what was done there is forgotten, so an Undo after brings it back as new. */
export function forgetDone(threadId: number): void {
  if (useDoneHere.getState().threadId === threadId) useDoneHere.setState({ keys: new Set<string>(), undos: new Map() });
}

/** A row by its id, from the rows loaded. */
export const feedRow = (id: FeedRowId | null | undefined): FeedRow | undefined => (id == null ? undefined : useToday.getState().rows.find((r) => r.id === id));

/**
 * The row of this conversation the feed means: the right-click menu's (`menuRow`), else the open one, else its first with
 * a task. Plan 210 (iteration 2): what the menu's, the palette's and the reader's Done, Remove and Later act on.
 */
function pickRow(rows: readonly FeedRow[], threadId: number | null | undefined, prefer: readonly (FeedRowId | null)[]): FeedRow | undefined {
  if (threadId == null) return undefined;
  for (const id of prefer) {
    const r = id === null ? undefined : rows.find((x) => x.id === id);
    if (r?.threadId === threadId) return r;
  }
  return rows.find((r) => r.threadId === threadId && r.task);
}

export const rowOfThread = (threadId: number | null | undefined): FeedRow | undefined => pickRow(useToday.getState().rows, threadId, [useToday.getState().menuRow, useFeedRow.getState().opened]);

/**
 * Plan 204 (after the panel): a What matters row's task for a conversation, with its row, only while What matters is shown.
 * Plan 210 (iteration 2): the right-click menu's is the row it was opened on (`from: "menu"`); the palette's, the open row.
 */
export function useTodayTask(threadId: number | null | undefined, from: "menu" | "open" = "open"): { rowId: FeedRowId; task: TodayTask } | undefined {
  const opened = useFeedRow((s) => s.opened);
  const row = useToday((s) => pickRow(s.rows, threadId, from === "menu" ? [s.menuRow, opened] : [opened]));
  const today = useApp((s) => s.today);
  return today && row?.task ? { rowId: row.id, task: row.task } : undefined;
}

/**
 * Plan 210 (iteration 2): the items the feed's open row is, while it's this conversation's: what the reader's line
 * highlights (a merged row's every member; a history line's closed item). Empty otherwise.
 */
export function useFeedTarget(threadId: number): readonly ItemRef[] {
  const opened = useFeedRow((s) => s.opened);
  const row = useToday((s) => (opened === null ? undefined : s.rows.find((r) => r.id === opened)));
  const today = useApp((s) => s.today);
  if (!today || row?.threadId !== threadId) return NO_TARGET;
  // plan 215: a waiting conversation's Done line names a message, no item of the reader's
  if (row.line) return row.line.item.source === "waiting" ? NO_TARGET : [row.line.item];
  const members = row.entry?.why.members;
  if (members) return members;
  const task = row.task;
  return task?.kind === "dated" ? [{ source: "dated", id: task.item.id }] : task?.kind === "promise" ? [{ source: "promise", id: task.id }] : NO_TARGET;
}
const NO_TARGET: readonly ItemRef[] = [];

/** Plan 537: what else the feed's open row says and acts on (its mail's other questions, its reply's other promises), while it's this conversation's. */
export function useFeedBeside(threadId: number): readonly ItemRef[] {
  const opened = useFeedRow((s) => s.opened);
  const row = useToday((s) => (opened === null ? undefined : s.rows.find((r) => r.id === opened)));
  const today = useApp((s) => s.today);
  return (today && row?.threadId === threadId && row.entry?.why.with) || NO_TARGET;
}

/**
 * Plan 216: the feed's open row while it's this conversation's waiting row: what the reader's card leads with. Its `task` is
 * there while the row is the backend's; one held after an act elsewhere (words only) has none, and the card shows nothing for it.
 */
export function useFeedWaiting(threadId: number): FeedRow | null {
  const opened = useFeedRow((s) => s.opened);
  const row = useToday((s) => (opened === null ? undefined : s.rows.find((r) => r.id === opened)));
  const today = useApp((s) => s.today);
  return today && row?.threadId === threadId && !row.line && row.entry?.why.kind === "waiting" ? row : null;
}

/**
 * The feed's rows standing for an item: its own, or a merged row it's a member of (plan 210, iteration 2). What leaves with
 * the item's act, and (iteration 3) the row the reader's line opens when the item is chosen there.
 */
export function feedRowsOfItem(ref: ItemRef): FeedRow[] {
  const own = (r: FeedRow) => (ref.source === "dated" ? r.task?.kind === "dated" && r.task.item.id === ref.id : r.task?.kind === "promise" && r.task.id === ref.id);
  return useToday.getState().rows.filter((r) => own(r) || r.entry?.why.members?.some((m) => m.source === ref.source && m.id === ref.id));
}

/**
 * Plan 204: Coming up opens under the rest, or closes; the list is read again with it (held rows and the selection kept).
 * Plan 210 (iteration 4, revision 9): closing it while the feed is on one of its rows (open beside the feed, or where a
 * conversation was put away), the feed is on the last row above it instead, and that row's conversation is put away, as
 * Esc does: its rows leave the feed, and j/k never walk them while it's closed.
 */
export function setComingUpOpen(open: boolean): void {
  writeStorage(COMING_UP_KEY, open ? "open" : "closed");
  if (!open) leaveComingUp();
  useToday.setState({ comingUpOpen: open });
  if (!getApp().today) return;
  // plan 271: its rows arrive (or leave) while the rest slide, in the answer that brings (or takes) them
  moveNextRows(null, { ahead: true });
  void reloadList({ keepSelection: true });
}

/** Closing Coming up: the feed's place on one of its rows moves to the row above it, its conversation put away. */
function leaveComingUp(): void {
  const { rows } = useToday.getState();
  const { opened, cursor } = useFeedRow.getState();
  const app = getApp();
  const open = feedRow(opened);
  const shown = open !== undefined && app.selectedId === open.threadId;
  const place = shown ? open : feedRow(cursor);
  if (!place || comingBucket(place.group) === null) return;
  const above = rows.slice(0, rows.indexOf(place)).reverse().find((r) => comingBucket(r.group) === null && r.threadId !== DIGEST_ROW_ID);
  useFeedRow.setState(({ moves }) => ({ opened: shown ? null : opened, cursor: above?.id ?? null, moves: moves + 1 }));
  if (shown) setApp({ selectedId: null });
}

/**
 * Plan 324 (Codex's critique, 3): closing Earlier. The history's rows leave at once; the feed's place on one of them moves to
 * the last row above the history, and a conversation open from one is put away, as closing Coming up does. One whose
 * conversation still has a row in the feed stays open on that row (Codex code review, 1: never a cursor on another
 * conversation's row while this one is read, which D and B would act on).
 */
export function leaveHistory(): void {
  const { rows } = useToday.getState();
  const { opened, cursor } = useFeedRow.getState();
  const app = getApp();
  const open = feedRow(opened);
  const shown = open !== undefined && app.selectedId === open.threadId;
  const place = shown ? open : feedRow(cursor);
  const left = rows.filter((r) => r.group !== "history");
  if (left.length !== rows.length) useToday.setState({ rows: left });
  if (!place || place.group !== "history") return;
  const still = shown ? left.find((r) => r.threadId === open.threadId) : undefined;
  if (still) {
    useFeedRow.setState(({ moves }) => ({ opened: still.id, cursor: null, moves: moves + 1 }));
    return;
  }
  const above = left.filter((r) => r.threadId !== DIGEST_ROW_ID).at(-1);
  useFeedRow.setState(({ moves }) => ({ opened: shown ? null : opened, cursor: above?.id ?? null, moves: moves + 1 }));
  if (shown) setApp({ selectedId: null });
}

/** Plan 166: an item's sender, as the list of senders that aren't newsletters keys it. */
export const senderKey = (item: Pick<DigestItem, "fromEmail">): string => addressKey(item.fromEmail ?? "");

/** Plan 166: the digest without these senders: its items, and what it counts (still to archive, opened). */
export function withoutSenders(digest: DigestRow, keys: ReadonlySet<string>): DigestRow {
  if (!keys.size) return digest;
  const gone = new Set(digest.items.filter((i) => keys.has(senderKey(i))).map((i) => i.threadId));
  if (!gone.size) return digest;
  return { ...digest, items: digest.items.filter((i) => !gone.has(i.threadId)), liveIds: digest.liveIds.filter((id) => !gone.has(id)), readIds: digest.readIds?.filter((id) => !gone.has(id)) };
}

/** The digest as it's now known here, and the feed's rows without its row when it has none left (never drawn, never stepped onto). */
const digestNow = (digest: DigestRow | null, rows: readonly FeedRow[]): { digest: DigestRow | null; rows?: FeedRow[] } =>
  !digest || digestHasRow(digest) ? { digest } : { digest, rows: rows.filter((r) => r.threadId !== DIGEST_ROW_ID) };

/** Plan 166: "Not a newsletter" (plan 235: or Hide sender): out of the digest everywhere at once (the page, Today's header), until `letBackIn`. */
export function leaveOut(keys: readonly string[]): void {
  useToday.setState(({ notNewsletters, digest, rows }) => ({ notNewsletters: new Set([...notNewsletters, ...keys]), ...digestNow(digest && withoutSenders(digest, new Set(keys)), rows) }));
}

/** Plan 166: its Undo, or Settings' Remove: the rows come back with the next read. */
export function letBackIn(keys: readonly string[]): void {
  useToday.setState(({ notNewsletters }) => {
    const next = new Set(notNewsletters);
    for (const key of keys) next.delete(key);
    return { notNewsletters: next };
  });
}

/** The page's pick for this day: what was left, or nothing toggled. */
export function digestPick(day: string): DigestPick {
  const held = useToday.getState().pick;
  return held?.day === day ? held : { day, toggled: new Set(), scroll: 0 };
}

/** What the page was left as; the day's other parts (what it archived, where it was opened from) stay unless given. */
export const keepDigestPick = (pick: DigestPick): void => useToday.setState((s) => ({ pick: s.pick?.day === pick.day ? { ...s.pick, ...pick } : pick }));

/**
 * Plan 162 (after ai162-r02): the digest page's own keys, the list's (j/k move, x ticks, Enter opens; Esc puts the
 * page away, as What matters' feed puts away a conversation, plan 210), while it has them: focus in the page, or nowhere with the page on screen. Set by the page while it's mounted.
 */
export const digestKeys: {
  current: {
    has: () => boolean;
    step: (delta: 1 | -1) => void;
    toggle: () => void;
    open: () => void;
    focus: () => boolean;
    leave: () => void;
    /** plan 457: `e`: the ticked rows, else (the page) the row the keys are on; false when it's the open newsletter's to take */
    archive: () => boolean;
    /** plan 457: ⌘A ticks every row */
    selectAll: () => void;
    /** plan 457: * n unticks; Esc (`esc`) on Automated mail unticks first; false with nothing unticked */
    clearTicks: (esc: boolean) => boolean;
    beside: boolean;
  } | null;
} = { current: null };

/** Plan 251: the digest's list is beside the newsletter, in the list column: the list's own commands are its. */
export const digestListBeside = (): boolean => digestKeys.current?.beside === true;

/** The digest page's keys, when it has them. */
export const digestHasKeys = (): boolean => digestKeys.current?.has() === true;

/** Plan 162 (after ai162-r02): a newsletter opened from the page: kept, where the page was kept, then shown. */
export function openFromDigest(day: string, threadId: number, scroll: number, ticks: Pick<DigestPick, "toggled" | "readTicked">, anchor?: DigestPick["anchor"]): void {
  const pick = digestPick(day);
  keepDigestPick({ day, ...ticks, scroll, from: threadId, opened: new Set([...(pick.opened ?? []), threadId]), ...(anchor !== undefined ? { anchor } : {}) });
  useToday.setState({ fromDigest: threadId });
  // plan 457 (Codex review): the feed's checks go (out of sight under the list beside, they'd be what e and the toolbar act on)
  const s = getApp();
  // (open: a new message over List's column closes it, and what was chosen is read beside the column again)
  setApp({ selectedId: threadId, readerOpen: true, ...(s.checked.size || s.scope ? { checked: new Set(), scope: null } : {}) });
}

/**
 * Plan 457: the newsletter after `from` still to look at, in the digest's order: the next one down, else the one above.
 * Not one going (`gone`), one the reader or the page already took, or one out of the Inbox (archived elsewhere: nothing
 * left to do with it). From state, not the page: List's newsletter has no page mounted beside it.
 */
export function nextInDigest(from: number, gone: readonly number[]): number | null {
  const view = useToday.getState().digestView;
  if (!view) return null;
  const left = (id: number) => view.inbox.has(id) && !gone.includes(id);
  const at = view.ids.indexOf(from);
  if (at < 0) return null;
  return view.ids.slice(at + 1).find(left) ?? view.ids.slice(0, at).findLast(left) ?? null;
}

/** Plan 457: these newsletters left the Inbox (false) or came back to it (true): the page's view, until it says so itself. */
function inInboxView(ids: readonly number[], inbox: boolean): Partial<Pick<TodayState, "digestView">> {
  const view = useToday.getState().digestView;
  if (!view) return {};
  const next = new Set(view.inbox);
  for (const id of ids) {
    if (inbox) next.add(id);
    else next.delete(id);
  }
  return { digestView: { ids: view.ids, inbox: next } };
}

/**
 * Plan 457: the reader moves on to this newsletter, as opened from the digest (its way back, j/k), the app's opening (plan
 * 158), the page's pick kept as it was. The action that moved on marks it read (plan 162: opened from the digest is read).
 */
function moveOnInDigest(threadId: number): void {
  useToday.setState(({ pick }) => ({ fromDigest: threadId, pick: pick && { ...pick, from: threadId, opened: new Set([...(pick.opened ?? []), threadId]) } }));
  setAppOpened(threadId);
}

/**
 * Plan 251: a newsletter the digest opened in the reader: the digest's list is beside it, in the list column, where the feed
 * was. `reading`: the reader shows the selected conversation (always in Split; in List, while one is open: plan 590).
 */
export const digestBeside = (selectedId: number | null, fromDigest: number | null, today: boolean, reading: boolean): boolean => today && reading && fromDigest !== null && selectedId === fromDigest;

/**
 * Plan 161: Esc, the reader's ×, List's Back, from the newsletter the digest opened: back to the page. Plan 251: `glide`
 * (`digestMorph`), from a person's way back (never an action's, whose Undo reads the selection it leaves at once), moves the
 * list beside back into the reader as one view transition; its state then changes on the transition's frame, checked again
 * there. Passed in, so this store stays free of the DOM's modules (every state module reaches it through the list's).
 */
export function backToDigest(glide?: (update: () => void) => void): boolean {
  // the newsletter it was asked from: a later one opened before the frame isn't put away (Codex review)
  const from = useToday.getState().fromDigest;
  const ready = () => {
    const back = useToday.getState().fromDigest;
    const s = getApp();
    return back !== null && back === from && s.today && s.selectedId === back;
  };
  if (!ready()) return false;
  const go = () => {
    if (!ready()) return;
    // the list beside says where it was left, while it's still there
    digestKeys.current?.leave();
    useToday.setState({ fromDigest: null });
    setApp({ selectedId: DIGEST_ROW_ID });
  };
  if (glide) glide(go);
  else go();
  return true;
}

/**
 * Plan 145, owner's decisions (2): Archive, Trash or Spam on the newsletter the digest opened goes back to the page, not
 * on to Today's first conversation, and the way back restores where the page was. Plan 312 (the owner): its row leaves
 * the page at once, as the page's own Archive takes its rows (it was shown muted, "Archived", and could only be looked
 * at), and the keys go to the row that took its place. Plan 457 (the owner): on to the next newsletter instead, in place,
 * while there's one; back to the page once none is left. False when the reader holds anything else.
 */
export function leaveToDigest(targets: readonly number[]): boolean {
  const back = useToday.getState().fromDigest;
  const s = getApp();
  if (back === null || !s.today || s.selectedId !== back || !targets.includes(back)) return false;
  // plan 457 (the owner): on to the next newsletter in place, the page only once none is left
  const next = nextInDigest(back, targets);
  useToday.setState(({ digest, takenAway, rows }) => ({
    ...inInboxView([back], false),
    takenAway: new Set([...takenAway, back]),
    ...digestNow(digest && { ...digest, liveIds: digest.liveIds.filter((id) => id !== back), readIds: digest.readIds?.filter((id) => id !== back) }, rows),
  }));
  if (next === null) return backToDigest();
  moveOnInDigest(next);
  return true;
}

/**
 * Its Undo, exact: the newsletter open again from the digest (back in the Inbox, its row is back), with its way back and the
 * row it came from; the app's opening again when the app had opened it (plan 457: moved on to by an Archive).
 */
export function reopenFromDigest(threadId: number, byApp = false): void {
  useToday.setState(({ pick }) => ({ ...inInboxView([threadId], true), fromDigest: threadId, pick: pick && { ...pick, from: threadId, opened: new Set([...(pick.opened ?? []), threadId]) } }));
  if (byApp) setAppOpened(threadId);
  else setApp({ selectedId: threadId });
}

/** At boot, once there's a connection to listen on. */
export function installToday(): void {
  // the digest moved on, or what's automated did: only Today shows it
  client.on("todayDigest", () => {
    if (getApp().today) void reloadList({ keepSelection: true });
  });
  // plan 204: a dated item came, was done, moved, or its time came round (the backend's one timer)
  client.on("todayChanged", ({ replied }) => {
    // plan 470: a reply confirmed from a conversation: its open row goes with this read, not held (noted whichever is open
    // now: one opened again before the read lands is it, Codex code review)
    if (replied !== undefined) repliedHere = replied;
    if (getApp().today) void reloadList({ keepSelection: true });
  });

  // plan 210 (iteration 2): the feed's open row is one of the open conversation's: another conversation opened by other
  // means (the reader's arrows, a search, a link) opens its first row; none open, none
  useApp.subscribe((s, prev) => {
    if (s.selectedId === prev.selectedId) return;
    if (repliedHere !== s.selectedId) repliedHere = null;
    const { opened } = useFeedRow.getState();
    // the digest's page (however it came back: Esc from a newsletter it opened too) is the digest's row
    const want = s.selectedId === null ? null : s.selectedId === DIGEST_ROW_ID ? DIGEST_FEED_ROW : undefined;
    if (want !== undefined) {
      if (opened !== want) useFeedRow.setState({ opened: want });
      return;
    }
    if (feedRow(opened)?.threadId === s.selectedId) return;
    useFeedRow.setState(({ moves }) => ({ opened: useToday.getState().rows.find((r) => r.threadId === s.selectedId)?.id ?? null, moves: moves + 1 }));
  });
  // no provider any more: no row, no list. The digest's data stays until Clear AI data.
  useApp.subscribe((s) => {
    // plan 147: a way back to the digest goes with it, and whatever brings Today back (a preview's Cancel) leaves again.
    // Plan 161: so does leaving Today, or opening anything but the newsletter it was for
    const back = useToday.getState().fromDigest;
    if (back !== null && ((s.settings && !todayAvailable(s)) || !s.today || (s.selectedId !== back && s.selectedId !== DIGEST_ROW_ID))) useToday.setState({ fromDigest: null });
    if (!s.today) return;
    if (s.settings && !todayAvailable(s)) navigate({ view: "inbox" }, "auto");
  });
}

/** Plan 204 (after the panel, revision 10): the digest's place in the list, its last option; no thread has its id (it's never checked or acted on). */
function digestThread(): ThreadSummary {
  return { id: DIGEST_ROW_ID, accountId: 0, subject: t("today.newsletters"), snippet: "", fromName: t("today.newsletters"), fromEmail: "", lastDate: 0, messageCount: 1, unread: false, starred: false, hasAttachments: false, categoryIds: [], inInbox: false, inSpam: false, inTrash: false } as unknown as ThreadSummary;
}

/**
 * The sections as one list, in their groups and all of them (plan 204: no cap); Coming up only while it's open (plan 210,
 * iteration 4: its own buckets, after the automated section). Held rows stay where they were until the selection lets go
 * (revision 9).
 */
export function flattenToday(list: TodayList, before: readonly ThreadSummary[]): ThreadSummary[] {
  const answer = todayAnswer(list, before);
  answer.publish();
  return answer.items;
}

/**
 * Plan 470: the open conversation a reply of the user's was just confirmed sent from (the backend's `todayChanged`): its
 * open row isn't held when the answer no longer has it (a request the reply answers, a conversation no longer waiting).
 * Forgotten once that row has gone, or when a conversation other than it opens.
 */
let repliedHere: number | null = null;

/**
 * Plan 470: the open row the answer let go of (`repliedHere`): the feed's open row moves to another row of the same
 * conversation if it has one, else none is open; the reader stays on the conversation (the confirmation comes after the
 * send, so nothing moves under the user).
 */
function letGoOfReplied(prior: readonly FeedRow[], shown: readonly FeedRow[]): void {
  if (repliedHere === null) return;
  const threadId = repliedHere;
  const { opened } = useFeedRow.getState();
  const was = prior.findIndex((r) => r.id === opened);
  // (an answer read before the reply was confirmed still has it: kept for the next one)
  if (was < 0 || prior[was]!.threadId !== threadId || shown.some((r) => r.id === opened) || getApp().selectedId !== threadId) return;
  repliedHere = null;
  const still = shown.find((r) => r.threadId === threadId && !r.line);
  if (still) {
    useFeedRow.setState(({ moves }) => ({ opened: still.id, cursor: null, moves: moves + 1 }));
    return;
  }
  // no place on another conversation's row while this one is read, which D and B would act on (Codex code review)
  useFeedRow.setState(({ moves }) => ({ opened: null, cursor: null, carried: null, moves: moves + 1 }));
}

/**
 * The rows the feed holds where they are while they leave the backend's answer (revision 9): the open one, and the rows of
 * checked conversations. Plan 210 (iteration 2): by their ids; a history line is the history's, never held.
 */
export function heldRows(): FeedRowId[] {
  const s = getApp();
  const { opened } = useFeedRow.getState();
  const open = feedRow(opened);
  const ids = new Set<FeedRowId>();
  // plan 470: not the open row of a conversation the user's reply just went from: they finished it, as with Done
  if (open && !open.line && open.threadId === s.selectedId && open.threadId !== DIGEST_ROW_ID && open.threadId !== repliedHere) ids.add(open.id);
  if (s.checked.size) for (const r of useToday.getState().rows) if (!r.line && s.checked.has(r.threadId) && r.threadId !== DIGEST_ROW_ID) ids.add(r.id);
  return [...ids].slice(0, 500);
}

/**
 * Plan 210 (iteration 2): an answer as the feed's rows and the list's threads (each conversation once, in the rows' order),
 * its rows published only when asked (Codex code review of plan 210): the list publishes them with its threads, in the
 * commit that shows them, so an answer it drops changes nothing.
 */
export function todayAnswer(list: TodayList, before: readonly ThreadSummary[], here = true): { items: ThreadSummary[]; publish: () => void } {
  const open = useToday.getState().comingUpOpen;
  const comingUp = comingUpCount(list);
  // plan 249: a held row the user's words now hide lets go, but for the one open in the reader (its place is kept while read)
  const reading = here && list.hidden?.length ? feedRow(useFeedRow.getState().opened)?.id : undefined;
  // plan 166: the digest without the senders left out here, so its row is drawn from what the row will count
  const digest = list.digest && withoutSenders(list.digest, useToday.getState().notNewsletters);
  const rows = feedRows({ ...list, digest }, { comingUpOpen: open, prior: here ? useToday.getState().rows : [], held: new Set(here ? heldRows() : []), reading });
  // the list's threads: each once, in the rows' order, as the backend or the list had them
  const threads = new Map<number, ThreadSummary>();
  const had = new Map(before.map((t) => [t.id, t]));
  for (const section of list.sections) for (const item of section.items) threads.set(item.thread.id, item.thread);
  for (const line of list.history?.items ?? []) if (!threads.has(line.thread.id)) threads.set(line.thread.id, line.thread);
  const items: ThreadSummary[] = [];
  const listed = new Set<number>();
  for (const r of rows) {
    if (listed.has(r.threadId)) continue;
    const thread = r.threadId === DIGEST_ROW_ID ? digestThread() : (threads.get(r.threadId) ?? had.get(r.threadId));
    if (!thread) continue;
    listed.add(r.threadId);
    items.push(thread);
  }
  const shown = rows.filter((r) => listed.has(r.threadId));
  const moments = momentsOfList(list);
  const answeredDay = dayKeyOf(list.now || Date.now());
  // (senders left out since the answer came are out of its digest too, and its row with them when it has none left)
  const prior = useToday.getState().rows;
  const publish = () => {
    useToday.setState(({ notNewsletters }) => ({ rows: shown, counts: list.counts, comingUp, moments, answered: true, answeredDay, ...digestNow(list.digest && withoutSenders(list.digest, notNewsletters), shown) }));
    letGoOfReplied(prior, shown);
  };
  return { items, publish };
}

/**
 * Conversations left the list before it reloads (Archive, anything `patchRows` takes out): their rows go with them, every
 * row of each (Codex code review: the headings follow the rows that are left).
 */
export function todayRowsLeft(items: readonly ThreadSummary[]): void {
  if (!getApp().today) return;
  const here = new Set(items.map((t) => t.id));
  useToday.setState(({ rows }) => ({ rows: rows.filter((r) => here.has(r.threadId)) }));
}

/**
 * Plan 210: lines of a history page the list has just taken (in the commit that shows their threads): they join the rows
 * once each, by their ids, whatever conversation they're of. A page's key travels as the list's cursor, never kept here,
 * so a page the list drops moves nothing (Codex code review).
 */
export function publishHistory(fresh: readonly TodayHistoryItem[]): void {
  if (!fresh.length) return;
  useToday.setState(({ rows }) => {
    const have = new Set(rows.map((r) => r.id));
    const more = fresh.filter((line) => !have.has(line.id) && (have.add(line.id), true)).map((line): FeedRow => ({ id: line.id, threadId: line.thread.id, group: "history", line }));
    return more.length ? { rows: [...rows, ...more] } : {};
  });
}

/** Plan 210: the deepest history line the feed holds, what a reload asks down to (so it keeps the depth it had). */
export function historyThrough(): HistoryKey | null {
  const { rows } = useToday.getState();
  for (let i = rows.length - 1; i >= 0; i--) {
    const line = rows[i]!.line;
    if (line) return line.key;
  }
  return null;
}

/** Plan 210: the list's cursor for a history key, and back (the list's cursor carries the key's three parts). */
export const historyCursor = (key: HistoryKey | null | undefined): { lastDate: number; id: number; src: HistoryKey["src"] } | null => (key ? { lastDate: key.at, id: key.id, src: key.src } : null);
export const cursorKey = (c: { lastDate: number; id: number; src?: HistoryKey["src"] }): HistoryKey => ({ at: c.lastDate, id: c.id, src: c.src ?? 0 });
