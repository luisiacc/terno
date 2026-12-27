import type { ThreadDetail } from "@terno/core";
import { getApp, mailHidden } from "~/state/app";
import { drawAhead, letGoOfDrawn, useDrawnAhead } from "~/state/drawn-ahead";
import { loadThread, threadCached } from "~/state/threads";
import { listCovered, listLayout, readerShown } from "./page";

/**
 * Plan 221: conversations warmed ahead of a click, so one opens from the cache. Callers say what is likely next (the rows
 * on screen, the keyboard's next ones); this decides whether, when and how much. A read of this Mac's store only: no
 * network, no read state, and a mail's remote pictures still load only once it's opened (the owner's choice).
 *
 * Plan 472: the row the pointer rests on (or presses, in List) is the likeliest next of all: it goes first, and it is
 * R12's one exception, on List's list page too (the user is aiming at that row; nothing passive warms there).
 *
 * Plan 580: there, once it's read, its page is drawn ahead too (`state/drawn-ahead`), so the click only shows it.
 */

/** a fling or a held scroll warms nothing until the list rests this long */
const SETTLE_MS = 150;
/** a tall window of compact rows (32 px) shows about 45 */
const SCREEN_MAX = 48;
/** the keyboard looks two ahead */
const NEXT_MAX = 2;
const IN_FLIGHT_MAX = 2;
/** a row the pointer rests on this long is aimed at; a sweep across rows warms none */
export const INTENT_MS = 100;

const work = {
  /** the rows on screen, in the order they're warmed; empty until the list rests */
  screen: [] as number[],
  /** the rows on screen as last reported, while the list hasn't rested */
  reported: [] as number[],
  /** the list is scrolling: nothing on screen starts */
  scrolling: false,
  /** the keyboard's next conversations: first, and without waiting */
  next: [] as number[],
  /** plan 472: the pointer's row once aimed at (one), and the one its timer waits on */
  pointer: null as number | null,
  aimed: null as number | null,
  /** plan 580: the row whose aim held (rested on, or pressed): drawn ahead once it's read */
  held: null as number | null,
  /** where the aimed row stood on screen: a row moving under a still pointer isn't aim any more */
  aimAt: -1,
  /** the rows on screen as last reported, unfiltered */
  shown: [] as readonly number[],
  aimTimer: null as ReturnType<typeof setTimeout> | null,
  /** plan 472: in Split, the conversation an action on the open one would open (one) */
  after: [] as number[],
  timer: null as ReturnType<typeof setTimeout> | null,
  running: 0,
  /** a hidden window waits for this listener (only while something waits) */
  waking: false,
};

/**
 * The rows on screen, top first (the digest's row, 0, isn't a thread), and whether the list is scrolling. Replaces the
 * last set; warmed once the list has rested a moment.
 */
export function warmOnScreen(ids: readonly number[], scrolling = false): void {
  // from the open row outward, the likeliest next click being beside it (top first when it isn't on screen); trimmed after.
  // The open one is the reader's to load
  const open = getApp().selectedId;
  const at = ids.indexOf(open ?? -1);
  const near = at < 0 ? ids : ids.map((id, i) => ({ id, far: Math.abs(i - at) })).sort((a, b) => a.far - b.far).map((r) => r.id);
  work.reported = near.filter((id) => id !== 0 && id !== open).slice(0, SCREEN_MAX);
  // plan 472: a scroll, or rows moving under a still pointer (gone, or shifted by new mail), aren't aim (Codex critique #7, review #4)
  const aim = work.pointer ?? work.aimed ?? work.held;
  if (aim !== null && (scrolling || ids.indexOf(aim) !== work.aimAt)) dropPointer();
  // plan 580: the page drawn ahead stays through a scroll and the next aim (building it again costs more), while its row is here
  const drawn = useDrawnAhead.getState().id;
  if (drawn !== null && !scrolling && !ids.includes(drawn)) letGoOfDrawn();
  work.shown = ids;
  work.screen = [];
  work.scrolling = scrolling;
  if (work.timer) clearTimeout(work.timer);
  work.timer = work.reported.length && !scrolling ? setTimeout(settle, SETTLE_MS) : null;
  if (!work.reported.length) quiet();
}

/** The keyboard's next conversations, nearest first: warmed now, ahead of what's on screen. Replaces the last ones. */
export function warmNext(ids: readonly number[]): void {
  // (R12: on List's list page the keyboard's next aren't kept for later either: a pointer's read mustn't release them, Codex critique #8)
  work.next = readerShown() ? ids.filter((id) => id !== 0).slice(0, NEXT_MAX) : [];
  if (work.next.length) pump();
  else quiet();
}

/**
 * Plan 472: the row the pointer is on (null: off the rows), warmed once it rests there INTENT_MS; `now` for a press. One at
 * a time, ahead of everything else; the same row again changes nothing.
 */
export function warmPointer(id: number | null, now = false): void {
  if (id === 0) id = null;
  if (id !== null && !now && (work.aimed === id || work.pointer === id)) return;
  dropPointer();
  if (id === null) {
    letGoOfDrawn();
    return quiet();
  }
  work.aimAt = work.shown.indexOf(id);
  if (now) {
    work.pointer = work.held = id;
    return pump();
  }
  work.aimed = id;
  work.aimTimer = setTimeout(() => {
    work.aimTimer = null;
    work.aimed = null;
    // (a page came over the list meanwhile: nothing is kept for when it goes, Codex review #2)
    if (listCovered()) return quiet();
    work.pointer = work.held = id;
    pump();
  }, INTENT_MS);
}

/** Plan 472: in Split, what an action on the open conversation would open next (its successor), even past the screen. */
export function warmAfter(id: number | null): void {
  work.after = id !== null && id !== 0 ? [id] : [];
  if (work.after.length) pump();
  else quiet();
}

/** Nothing on screen, nothing next (the list went): nothing waits. */
export function warmNothing(): void {
  warmOnScreen([]);
  warmNext([]);
  warmPointer(null);
  warmAfter(null);
}

function dropPointer(): void {
  if (work.aimTimer) clearTimeout(work.aimTimer);
  work.aimTimer = null;
  work.aimed = null;
  work.aimAt = -1;
  work.pointer = null;
  work.held = null;
}

/** Plan 580: a conversation just read is drawn ahead if it's still the one aimed at, on List's list page, seen. */
function drawIfHeld(id: number, detail: ThreadDetail | null): void {
  if (detail && work.held === id && !work.scrolling && listLayout() && !listCovered() && !mailHidden() && getApp().dialog === null) drawAhead(detail);
}

function settle(): void {
  work.timer = null;
  work.screen = work.reported;
  pump();
}

/** with nothing left to warm, a hidden window has nothing to wake for */
function quiet(): void {
  if (work.next.length || work.screen.length || work.reported.length || work.after.length || work.pointer !== null || !work.waking) return;
  document.removeEventListener("visibilitychange", wake);
  work.waking = false;
}

function take(): number | undefined {
  // (on List's list page the cursor is only a place, not an open conversation: its row can be aimed at, Codex critique #1)
  const open = readerShown() ? getApp().selectedId : null;
  // plan 472: the pointer's row first; never under a page that covers the list (List's), nor while it scrolls
  if (work.pointer !== null && !work.scrolling) {
    const id = work.pointer;
    work.pointer = null;
    if (!listCovered() && id !== open) {
      if (!threadCached(id)) return id;
      // (cached, or already on its way: nothing to read, only to draw)
      void loadThread(id).then((detail) => drawIfHeld(id, detail));
    }
  }
  // R12 (plan 24): no other conversation work while List's list page is up; there, the rows on screen never warm either,
  // as opening one covers them
  if (!readerShown()) return undefined;
  for (const queue of listLayout() || work.scrolling ? [work.next] : [work.next, work.after, work.screen]) {
    while (queue.length) {
      const id = queue.shift()!;
      if (id !== open && !threadCached(id)) return id;
    }
  }
  return undefined;
}

function pump(): void {
  if (document.visibilityState !== "visible") {
    if ((work.next.length || work.screen.length || work.reported.length || work.after.length || work.pointer !== null) && !work.waking) {
      work.waking = true;
      document.addEventListener("visibilitychange", wake);
    }
    return;
  }
  while (work.running < IN_FLIGHT_MAX) {
    const id = take();
    if (id === undefined) return;
    work.running++;
    void loadThread(id).then((detail) => drawIfHeld(id, detail)).finally(() => {
      work.running--;
      pump();
    });
  }
}

function wake(): void {
  if (document.visibilityState !== "visible") return;
  document.removeEventListener("visibilitychange", wake);
  work.waking = false;
  pump();
}

/** Tests only: nothing waits, nothing is listened for. */
export function resetWarmForTests(): void {
  if (work.timer) clearTimeout(work.timer);
  if (work.aimTimer) clearTimeout(work.aimTimer);
  if (work.waking) document.removeEventListener("visibilitychange", wake);
  letGoOfDrawn();
  Object.assign(work, { screen: [], reported: [], scrolling: false, next: [], pointer: null, aimed: null, held: null, aimAt: -1, shown: [], aimTimer: null, after: [], timer: null, running: 0, waking: false });
}
