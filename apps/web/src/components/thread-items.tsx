import { HANDED, refKey, type DatedRow, type FollowupRow, type ThreadDetail } from "@terno/core";
import { t } from "@terno/i18n";
import { cn } from "@terno/ui/lib/utils";
import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type RefObject } from "react";
import { aiAllowed, followupsOffered } from "~/lib/ai";
import { itemLaterWindow, laterWindow, type LaterWindow, type TodayTask } from "~/lib/dated";
import { keysOnTo } from "~/lib/feed-leave";
import { slideInMs } from "~/lib/flash";
import { runUndo, snack, type Undo } from "~/lib/snack";
import { setFollowupsShown, useFollowupsShown } from "~/lib/followups-shown";
import { readerItems, readerLine, readerText, waitingLine, type ReaderItem, type ReaderItems } from "~/lib/reader-items";
import { handTo, seenOfReaderItem } from "~/lib/hand-to";
import { historyWhen, todayWhen } from "~/lib/today-sentence";
import { actOnReaderItem, actOnTodayRow, closeReaderLater } from "~/lib/today-task";
import { client } from "~/rpc/connection";
import { addItemToCalendar, calendarItemOf } from "~/calendar/from-mail";
import { getApp, useApp } from "~/state/app";
import { useFollowups } from "~/state/followups";
import { forgetDone, noteDone, useDoneHere, useFeedBeside, useFeedRow, useFeedTarget, useFeedWaiting, useReaderChoice, type FeedRow } from "~/state/today";
import { AI_CARD, AI_INSET } from "./ai-card";
import type { ItemActs } from "./item-actions";
import { TaskBody, TaskControls, TaskDone, TaskMenu, TaskRow, TaskText, TaskTick, TaskTickSpace, type TaskRowState } from "./task-row";

/** What the reader knows of a conversation's items. */
export interface ReaderModel extends ReaderItems {
  /** every read it needs has answered for this conversation: nothing is drawn before (no line that swaps on arrival) */
  ready: boolean;
  /** plan 216: the feed's open row while it's this conversation's waiting row (its task while it's the backend's) */
  waitingRow: FeedRow | null;
  /**
   * plan 296: the conversation's follow-up cards shown: the reader's choice, or the feed's open row asking for one of them
   * (an item opened from What matters shows, until hidden there)
   */
  shown: boolean;
  setShown: (shown: boolean) => void;
}

/**
 * Plan 210 (iteration 3, Codex revision 10): the reader's items, resolved once for the conversation (its dated items, read
 * here, and its promises, follow-ups' own), the summary reading the same model. Every read is the latest for this
 * conversation and the item it was asked about: an answer that comes back after another was asked, or for a conversation
 * left, is dropped.
 */
export function useReaderItems(detail: ThreadDetail): ReaderModel {
  const threadId = detail.thread.id;
  const hidden = detail.thread.inTrash || detail.thread.inSpam;
  // plan 211: and the conversation's account's AI
  const datedOn = useApp((s) => aiAllowed(s, detail.thread.accountId) && s.settings?.dated?.enabled === true) && !hidden;
  const promisesOn = useApp((s) => followupsOffered(s, detail.thread.accountId)) && !hidden;
  const target = useFeedTarget(threadId);
  const beside = useFeedBeside(threadId);
  const waitingRow = useFeedWaiting(threadId);
  // the open row's identity (a waiting row has no items: its own id)
  const targetKey = waitingRow ? waitingRow.id : target.map(refKey).join(" ");
  // a history line's closed item: its own read, as the feed opened it
  const datedTarget = target.filter((r) => r.source === "dated").map((r) => r.id);
  const include = datedTarget.length === 1 ? datedTarget[0] : undefined;
  // an answer is this conversation's and this item's (Codex code review of iteration 3: a history line's closed item opened
  // beside an open sibling waits for its own read, so the sibling's Done is never on top meanwhile)
  const [read, setRead] = useState<{ threadId: number; include: number | undefined; rows: readonly DatedRow[] } | null>(null);
  useEffect(() => {
    if (!datedOn) return;
    let live = true;
    let seq = 0;
    const ask = () => {
      const mine = ++seq;
      // the last answer is kept through a re-read of the same conversation and item, never another's
      const keep = (rows: readonly DatedRow[] | null) => live && mine === seq && setRead((held) => ({ threadId, include, rows: rows ?? (held?.threadId === threadId && held.include === include ? held.rows : []) }));
      void client.call("dated.ofThread", { threadId, ...(include !== undefined ? { include } : {}) }).then((r) => keep(r.rows), () => keep(null));
    };
    ask();
    // read again when What matters changes (Done here, there, or a new message settling it)
    const off = client.on("todayChanged", ask);
    return () => {
      live = false;
      off();
    };
  }, [datedOn, threadId, include]);
  const followups = useFollowups((s) => s.byThread.get(threadId));
  const closedId = promisesOn ? target.find((r) => r.source === "promise" && !followups?.some((x) => x.id === r.id))?.id : undefined;
  const [closed, setClosed] = useState<{ id: number; row: FollowupRow | null } | null>(null);
  useEffect(() => {
    if (closedId === undefined) return;
    let live = true;
    const keep = (row: FollowupRow | null) => live && setClosed({ id: closedId, row: row && row.threadId === threadId && row.state !== "open" && row.state !== "due" ? row : null });
    void client.call("followups.get", { id: closedId }).then((r) => keep(r.row), () => keep(null));
    return () => {
      live = false;
    };
  }, [closedId, threadId]);
  const readNow = read?.threadId === threadId && read.include === include;
  const ready = (!datedOn || readNow) && (closedId === undefined || closed?.id === closedId);
  const closedRow = closedId !== undefined && closed?.id === closedId ? closed.row : null;
  const items = readerItems({
    dated: datedOn && readNow ? read.rows : [],
    followups: promisesOn ? [...(followups ?? []), ...(closedRow ? [closedRow] : [])] : [],
    target,
    beside,
    waiting: waitingRow !== null,
    now: Date.now(),
  });
  // plan 296: hidden, a line holding the keys goes with its card (no keys for a line that isn't there)
  const pref = useFollowupsShown((s) => s.shown);
  const asked = target.length > 0 || waitingRow !== null ? targetKey : null;
  const [hiddenAsked, setHiddenAsked] = useState<{ threadId: number; key: string } | null>(null);
  const shown = pref || (asked !== null && !(hiddenAsked?.threadId === threadId && hiddenAsked.key === asked));
  // hidden by hand for that one opening: the feed opening another row, or this one again later, asks again (Codex code review)
  useEffect(() => setHiddenAsked(null), [asked, threadId]);
  const setShown = (next: boolean) => {
    setFollowupsShown(next);
    setHiddenAsked(next || asked === null ? null : { threadId, key: asked });
    if (!next) closeReaderLater();
  };
  useEffect(
    () => () => {
      if (useReaderChoice.getState().held?.threadId === threadId) useReaderChoice.setState({ held: null });
    },
    [threadId],
  );
  return { ...items, ready, waitingRow, shown, setShown };
}

/** An item's Later window on the line: a dated item's own, a promise of yours anywhere ahead (its Later is its own). */
const itemSpan = (item: ReaderItem, now = Date.now()): LaterWindow => (item.source === "dated" ? itemLaterWindow(item.row, now) : { before: null, limit: null });

/**
 * Plan 216 (Codex review, #6; code review, #4): a line that goes while it holds the focus (its item or row acted on, here or
 * elsewhere, at once or once the reply comes), or after the focus already fell to the page (its menu's item gone with it),
 * leaves the keys on the feed's row that's open now, or holds its place: never on the page. Focus moved elsewhere on purpose
 * stays where it is.
 */
const LINE_PORTALS = "[data-testid=thread-dated-later-custom], [data-testid=thread-dated-menu], [data-testid=thread-dated-menu-later-list]";

function useKeysWhenGone<E extends HTMLElement = HTMLDivElement>(): RefObject<E | null> {
  const ref = useRef<E>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    // plan 355 (found by its e2e): the page's focus is only this line's to hand on when it was here last; a line that goes
    // for another reason (the card re-read as j and k walk the feed) never takes the keys from the row they're on
    let had = false;
    const into = () => void (had = true);
    const away = (e: globalThis.FocusEvent) => {
      const to = e.relatedTarget as Element | null;
      if (to && !el?.contains(to) && !to.closest(LINE_PORTALS)) had = false;
    };
    el?.addEventListener("focusin", into);
    el?.addEventListener("focusout", away);
    return () => {
      el?.removeEventListener("focusin", into);
      el?.removeEventListener("focusout", away);
      const lost = () => !document.activeElement || document.activeElement === document.body;
      // (its Later's menu and picker are portals: focus there is the line's too, Codex code review of plan 216, round 2)
      const held = el?.contains(document.activeElement) || document.activeElement?.closest(LINE_PORTALS);
      if (!held && !(had && lost())) return;
      // a frame for the line's portals to go (their focus with them), a few at most
      let frames = 0;
      const after = () => {
        if (document.activeElement?.closest(LINE_PORTALS) && ++frames < 5) return void requestAnimationFrame(after);
        if (!lost() || !getApp().today) return;
        const { opened, cursor } = useFeedRow.getState();
        keysOnTo(opened ?? cursor ?? undefined);
      };
      requestAnimationFrame(after);
    };
  }, []);
  return ref;
}

/** What happened to a closed item, as its history line says it ("Done Tuesday"). */
function outcomeOf(item: ReaderItem): string {
  const state = item.row.state;
  // plan 210 (iteration 3): a promise its person replaced says so
  // (iteration 4) one handed on by a confirmed forward says to whom
  const handed = state === "done" && item.row.closedReason === HANDED && item.row.handedTo ? item.row.handedTo : undefined;
  const outcome = item.source === "promise" && item.row.closedReason === "replaced" ? "replaced" : handed ? "handed" : state === "done" ? "done" : state === "settled" ? "settled" : "dismissed";
  // (plan 210, iteration 4, revision 7: settled by mail, that mail's day and how)
  return historyWhen({ outcome, kind: item.source === "dated" ? item.row.kind : "promise", key: { at: item.row.closedAt ?? item.row.createdAt, src: item.source === "dated" ? 0 : 1, id: item.row.id }, ...(handed && { handedTo: handed }), on: item.row.settledAt ?? undefined, reason: item.row.closedReason });
}

/** (a waiting row held after an act elsewhere is words only: nothing to say or do here for it) */
const waitingTaskOf = (row: FeedRow | null) => (row?.task?.kind === "waiting" ? row.task : null);
type WaitingTask = Extract<TodayTask, { kind: "waiting" }>;

/**
 * Plan 296: how many lines `ThreadItems` draws, by the same conditions; 0, nothing drawn. A waiting row held after an act
 * elsewhere draws nothing of its own, its conversation's items still drawn (Codex code review of plan 355, #5).
 */
export function readerItemCount({ ready, top, others, waiting, waitingRow }: ReaderModel): number {
  if (!ready) return 0;
  return (waiting === "top" ? (waitingTaskOf(waitingRow) ? 1 : 0) : top ? 1 : 0) + others.length;
}

/** A line of the card: an item, or (plan 216) the feed's open row a person waiting on you. */
type Line = { key: string; kind: "item"; item: ReaderItem; targeted: boolean } | { key: string; kind: "waiting"; row: FeedRow; task: WaitingTask };
/** Plan 355 (iteration 4): live, done here (kept, struck), or leaving (put off or removed: folding away) */
type Shown = Line & { state: "live" | "done" | "leaving"; /** live again after it was done here (Undo) */ back?: boolean };

/** The model's lines, the feed's open row's first; null while a read is on its way (the card holds what it shows). */
function liveLines(items: ReaderModel): Line[] | null {
  if (!items.ready) return null;
  const task = waitingTaskOf(items.waitingRow);
  return [
    // (by its message: a later one waiting is another line, never the done one's)
    ...(items.waiting === "top" && task ? [{ key: `waiting:${task.message}`, kind: "waiting" as const, row: items.waitingRow!, task }] : []),
    ...(items.top ? [{ key: items.top.key, kind: "item" as const, item: items.top, targeted: items.targeted }] : []),
    ...items.others.map((o) => ({ key: o.key, kind: "item" as const, item: o, targeted: false })),
  ];
}

/** What a line is, for whether the card changed (a re-read makes new objects of the same items). */
const lineSig = (l: Shown) => `${l.key}|${l.state}|${l.back ?? ""}|${l.kind === "item" ? `${l.item.row.revision}|${l.targeted}|${l.item.open}` : `${l.task.rev}`}`;

/**
 * Plan 355 (iteration 4, the owner): the card's lines as they were first shown, in that order (nothing jumps when one is
 * done or the feed opens another): live ones as the model has them, one done here kept and struck, one gone otherwise (put
 * off, removed, settled elsewhere) folding away, then dropped. A conversation's own; a read on its way changes nothing.
 */
function useCardLines(threadId: number, live: readonly Line[] | null, done: ReadonlySet<string>): { lines: Shown[]; drop: () => void } {
  const [held, setHeld] = useState<{ threadId: number; lines: Shown[] }>({ threadId, lines: [] });
  const base = held.threadId === threadId ? held.lines : [];
  let lines = base;
  if (live) {
    const now = new Map(live.map((l) => [l.key, l]));
    lines = [];
    for (const b of base) {
      const l = now.get(b.key);
      // (back after it was done here: so till its note is let go, then a tick again strikes it again)
      if (l) lines.push({ ...l, state: "live", ...((b.state === "done" || b.back) && done.has(b.key) && { back: true }) });
      // (kept or leaving, it's no longer what the feed has open: one current row at most, Codex code review of iteration 4)
      else lines.push({ ...b, ...(b.kind === "item" && { targeted: false }), state: b.state === "done" || done.has(b.key) ? "done" : "leaving" });
      now.delete(b.key);
    }
    for (const l of now.values()) lines.push({ ...l, state: "live" });
  }
  if (held.threadId !== threadId || lines.map(lineSig).join() !== base.map(lineSig).join()) setHeld({ threadId, lines });
  // an item back after it was done here (Undo) is no longer done here
  const back = lines.filter((l) => l.back).map((l) => l.key).join(" ");
  useEffect(() => {
    if (back) noteDone(threadId, back.split(" "), false);
  }, [back, threadId]);
  // a folding row goes once folded
  const leaving = lines.filter((l) => l.state === "leaving").map((l) => l.key).join(" ");
  const anyLive = lines.some((l) => l.state === "live");
  // (with nothing live the card folds as one, its rows with it)
  useEffect(() => {
    if (!leaving || !anyLive) return;
    const t = setTimeout(() => setHeld((h) => ({ ...h, lines: h.lines.filter((l) => l.state !== "leaving") })), slideInMs());
    return () => clearTimeout(t);
  }, [leaving, anyLive]);
  return {
    lines,
    drop: () => {
      setHeld({ threadId, lines: [] });
      forgetDone(threadId);
    },
  };
}

/** Plan 355 (iteration 4): a beat for the last tick to land before the card goes (no beat when nothing was done here). */
const LAST_TICK_BEAT_MS = 450;

/**
 * Plan 210 (iteration 3, Codex revision 10): the conversation's items on the AI card's surface at its top, in one design for
 * a dated item and a promise of yours ("Due Friday · Pay the electricity bill", "Due today · You told Jess you'd send the
 * script"), the feed's open row's first (a history line's, closed, says what happened). Only while dates or follow-ups are
 * read; never in Trash or Spam. Plan 216: the feed's open row a person waiting on you is a line too ("Lucas is waiting on
 * your reply · since Oct 21"). Plan 355 (the owner): a row each, a round tick (Done) at its start and ⋯ at its end on
 * hover; iteration 4: always so, one alone too; one done here stays, faded and struck through; one put off or removed
 * folds away; once nothing on it is left to do, a beat, then the whole card fades, lifts and folds (the drawer's curve,
 * the owner's exception to the motion cap as new mail's slide is: 3.5 × the motion setting, at most 300 ms; none when
 * motion is off).
 */
export default function ThreadItems({ detail, items }: { detail: ThreadDetail; items: ReaderModel }) {
  const threadId = detail.thread.id;
  const done = useDoneHere((s) => (s.threadId === threadId ? s.keys : NO_KEYS));
  const undos = useDoneHere((s) => (s.threadId === threadId ? s.undos : NO_UNDOS));
  // (iteration 5) a struck row's tick unticks with its Done's own Undo (the snack's and z's), which lets its note go; one
  // already running or used (z, another member of a merged row) asks nothing, and a failure says so, as z's does
  const untick = (key: string) => {
    const undo = undos.get(key);
    if (!undo) return null;
    return async (): Promise<boolean> => {
      if (undo.state !== "ready") return false;
      try {
        await runUndo(undo);
      } catch (error) {
        snack.error((error as { message?: string }).message ?? t("dated.actFailed"));
        return false;
      }
      return true;
    };
  };
  const { lines, drop } = useCardLines(threadId, liveLines(items), done);
  const active = lines.some((l) => l.state === "live");
  const ticked = lines.some((l) => l.state === "done");
  const [folding, setFolding] = useState(false);
  useEffect(() => {
    if (active || !lines.length) return void setFolding(false);
    const ms = slideInMs();
    const beat = setTimeout(() => setFolding(true), ms === 0 || !ticked ? 0 : LAST_TICK_BEAT_MS);
    const gone = setTimeout(drop, (ms === 0 || !ticked ? 0 : LAST_TICK_BEAT_MS) + ms);
    return () => {
      clearTimeout(beat);
      clearTimeout(gone);
    };
    // the card's own: what's on it, not each render's new objects
  }, [active, lines.length, ticked, threadId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!lines.length) return null;
  const now = Date.now();
  const fold = slideInMs();
  return (
    // the fold: its rows' height to none on the drawer's curve, fading and lifting a little as it goes, its margin with it
    // (folding, it's out of the tab order and a screen reader's page: nothing on it is to do)
    <div data-testid="thread-dated-fold" data-folding={folding || undefined} inert={folding || undefined} className={FOLD} style={{ transitionDuration: `${fold}ms` }}>
      <div className="min-h-0 overflow-hidden">
        {/* the summary card's surface and inset (plan 181): a model's reading; its own query container (Codex code review, #9) */}
        <section aria-label={t("dated.section")} data-testid="thread-dated" className={cn(AI_CARD, AI_INSET, "@container/items py-2")}>
          <ul className="flex flex-col">
            {lines.map((l) =>
              l.kind === "waiting" ? (
                <WaitingRow key={`waiting:${l.row.id}:${l.task.message}:${l.task.rev}`} row={l.row} task={l.task} state={rowState(l, done)} untick={untick(l.key)} now={now} fold={fold} />
              ) : (
                <ItemRow key={l.key} threadId={threadId} item={l.item} targeted={l.targeted} state={rowState(l, done)} untick={untick(l.key)} now={now} fold={fold} />
              ),
            )}
          </ul>
        </section>
      </div>
    </div>
  );
}

const NO_KEYS: ReadonlySet<string> = new Set();
const NO_UNDOS: ReadonlyMap<string, Undo> = new Map();

/** A row's look: struck once done here (from the tick, before the re-read drops it), folding when it's leaving. */
type RowState = TaskRowState;
const rowState = (l: Shown, done: ReadonlySet<string>): RowState => (l.state === "live" && done.has(l.key) && !l.back ? "done" : l.state);

/** The card's fold (a row's is the task row's own): a grid whose one row goes from its height to none (no measuring), on the drawer's curve. */
const FOLD =
  "mb-4 grid grid-rows-[1fr] transition-[grid-template-rows,opacity,translate,margin] ease-drawer data-folding:mb-0 data-folding:-translate-y-1 data-folding:grid-rows-[0fr] data-folding:opacity-0";

/**
 * Plan 355 (Codex review, #2): while the keyboard is in an item's line, D, b, ⇧D, ⇧B and ⇧F are that item's (`keyTarget`),
 * never another line's; the line's latest item is kept while it holds them, and let go when the focus leaves it or it goes.
 * A waiting line holds nothing: its acts are the feed's open row's, which the keys reach anyway.
 */
function useHoldKeys(threadId: number, item: ReaderItem | null, line?: RefObject<HTMLElement | null>) {
  const key = item?.key ?? null;
  // back to do (Undo) while the focus is already in it: no focus event will come, so it holds the keys now (Codex code
  // review of iteration 4)
  useEffect(() => {
    if (item && line?.current?.contains(document.activeElement)) useReaderChoice.setState({ held: { threadId, item } });
  }, [key, threadId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const was = useReaderChoice.getState().held;
    if (item && was?.threadId === threadId && was.item.key === item.key && was.item !== item) useReaderChoice.setState({ held: { threadId, item } });
  });
  useEffect(
    () => () => {
      const was = useReaderChoice.getState().held;
      if (was?.threadId === threadId && was.item.key === key) useReaderChoice.setState({ held: null });
    },
    [threadId, key],
  );
  if (!item?.open) return {};
  return {
    onFocus: () => {
      const was = useReaderChoice.getState().held;
      if (was?.threadId !== threadId || was.item !== item) useReaderChoice.setState({ held: { threadId, item } });
    },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      const was = useReaderChoice.getState().held;
      if (was?.threadId === threadId && was.item.key === item.key) useReaderChoice.setState({ held: null });
    },
  };
}

/** Plan 216: who's waiting, and the feed row's own when ("since Oct 21", "back Fri 9:00 AM"). */
const waitingWords = (row: FeedRow, task: WaitingTask, now: number): string => waitingLine(task.name, (row.entry && todayWhen(row.entry, now).text) ?? "");

/**
 * Plan 355: a row of the card: the round tick on the card's edge, always there (the owner: a row is a thing to finish, and
 * that should read at a glance), the words beside it, wrapping, and at the end, on hover (plan 388: Done, then ⋯), their
 * room kept at rest so the words wrap the same; always on a touch screen, under the words on a narrow card. The row itself
 * is the shared task row (`task-row.tsx`); here only the reader's wiring.
 */

/** An item's row: its tick (Done), Done and ⋯ with Later, Hand to… and Remove (a history row's: what happened, always shown). */
function ItemRow({ threadId, item, targeted, state, untick, now, fold }: { threadId: number; item: ReaderItem; targeted: boolean; state: RowState; untick: (() => Promise<boolean>) | null; now: number; fold: number }) {
  const text = readerText(item);
  const lineRef = useKeysWhenGone<HTMLLIElement>();
  // done here, it's history on the card: no keys, no menu
  const acting = item.open && state === "live";
  const hold = useHoldKeys(threadId, acting ? item : null, lineRef);
  useFocusStaysInRow(lineRef, state);
  // plan 475 §6.2: a dated item with a day can become an event, with Calendar on
  const calendarOn = useApp((s) => s.settings?.calendarEnabled === true);
  const calendarItem = calendarItemOf({ item });
  return (
    <TaskRow
      ref={lineRef}
      {...hold}
      label={text}
      state={state}
      fold={fold}
      done={() => actOnReaderItem(threadId, item, "done")}
      untick={untick}
      data-testid="thread-dated-item"
      data-key={item.key}
      data-source={item.source}
      data-kind={item.source === "dated" ? item.row.kind : "promise"}
      data-target={targeted || undefined}
      data-closed={!item.open || undefined}
      // the feed's open row's item: in medium, and said so to a screen reader (Codex review, #7)
      aria-current={targeted ? "true" : undefined}
    >
      {/* a closed one has nothing to tick: its place kept, so the words stay on one edge */}
      {item.open ? <TaskTick testId="thread-dated-done" /> : <TaskTickSpace />}
      <TaskBody>
        <TaskText data-testid="thread-dated-text" className={cn(targeted && "font-medium", !item.open && "text-muted-foreground")}>{readerLine(item, now)}</TaskText>
        {acting ? (
          <ReaderControls
            itemKey={item.key}
            span={itemSpan(item, now)}
            acts={{
              later: (at) => void actOnReaderItem(threadId, item, "later", at),
              hand: () => void handTo(seenOfReaderItem(item)),
              addToCalendar: calendarOn && calendarItem !== null ? () => void addItemToCalendar(threadId, calendarItem) : null,
              remove: () => void actOnReaderItem(threadId, item, "dismiss"),
            }}
          />
        ) : (
          !item.open && <span data-testid="thread-dated-outcome" className="shrink-0 py-1 text-muted-foreground tabular">{outcomeOf(item)}</span>
        )}
      </TaskBody>
    </TaskRow>
  );
}

/**
 * A row struck while the focus was on its ⋯ or Done (D, the palette): they go, so the focus goes to its tick, never the page
 * (Codex code review of iteration 4). The row itself stays.
 */
function useFocusStaysInRow(ref: RefObject<HTMLElement | null>, state: RowState) {
  const had = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const into = () => void (had.current = true);
    const away = (e: globalThis.FocusEvent) => {
      const to = e.relatedTarget as Element | null;
      if (to && !el.contains(to) && !to.closest(LINE_PORTALS)) had.current = false;
    };
    el.addEventListener("focusin", into);
    el.addEventListener("focusout", away);
    return () => {
      el.removeEventListener("focusin", into);
      el.removeEventListener("focusout", away);
    };
  }, [ref]);
  useEffect(() => {
    const lost = !document.activeElement || document.activeElement === document.body;
    if (state === "done" && had.current && lost) ref.current?.querySelector<HTMLElement>("[data-testid=thread-dated-done]")?.focus({ preventScroll: true });
  }, [state, ref]);
}

/** Plan 216 in rows: a person waiting on you, the feed's open row, its acts the row's (no Hand to…). */
function WaitingRow({ row, task, state, untick, now, fold }: { row: FeedRow; task: WaitingTask; state: RowState; untick: (() => Promise<boolean>) | null; now: number; fold: number }) {
  const act = (action: "done" | "dismiss" | "later", at?: number) => actOnTodayRow(row.id, task, action, at);
  const lineRef = useKeysWhenGone<HTMLLIElement>();
  // its Done beside ⋯ goes with the act too (Codex review of plan 388)
  useFocusStaysInRow(lineRef, state);
  return (
    <TaskRow ref={lineRef} label={task.name} state={state} fold={fold} done={() => act("done")} untick={untick} data-testid="thread-dated-item" data-source="waiting" data-target aria-current="true">
      <TaskTick testId="thread-dated-done" />
      <TaskBody>
        <TaskText data-testid="thread-dated-text" className="font-medium">{waitingWords(row, task, now)}</TaskText>
        <ReaderControls itemKey={null} span={laterWindow(task, now)} acts={{ later: (at) => void act("later", at), hand: null, remove: () => void act("dismiss") }} />
      </TaskBody>
    </TaskRow>
  );
}

/**
 * A reader row's Done and ⋯ (`TaskMenu`): b on a row holding the keys (`itemKey`) opens its menu, and the open menu holds
 * the app's keys (⌘⌫ under it would reach the mail behind), however it opened, until it closes or its row goes; never another
 * row's (Codex code review, #2). Hand to… opens a composer that takes the focus: the menu closing mustn't take it back to ⋯
 * (as the message menu's).
 */
function ReaderControls({ itemKey, span, acts }: { itemKey: string | null; span: LaterWindow; acts: Pick<ItemActs, "later" | "hand" | "remove" | "addToCalendar"> }) {
  const handedOff = useRef(false);
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  // b: the app's (`openReaderLater`), for the item whose line held the keys (the palette's, as it opened)
  const keyed = useReaderChoice((s) => itemKey !== null && s.later && s.laterKey === itemKey);
  useEffect(() => {
    if (keyed) setOpen(true);
  }, [keyed]);
  // (the menu holds the app's keys itself: here, b's request is let go as it closes)
  useEffect(() => {
    if (!open) return;
    return () => closeReaderLater();
  }, [open]);
  return (
    <TaskControls data-testid="thread-dated-controls" picking={picking}>
      <TaskDone testId="thread-dated-done-button" />
      <TaskMenu
        testPrefix="thread-dated"
        span={span}
        open={open}
        onOpenChange={setOpen}
        onPicking={setPicking}
        finalFocus={() => {
          const back = !handedOff.current;
          handedOff.current = false;
          return back;
        }}
        acts={{
          ...acts,
          hand:
            acts.hand &&
            (() => {
              handedOff.current = true;
              acts.hand!();
            }),
        }}
      />
    </TaskControls>
  );
}
