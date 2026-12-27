import type { EventName, Events } from "@terno/core/rpc";
import { client } from "~/rpc/connection";
import { arrivingAt, navigate, projected, useApp, type AppState, type Destination } from "~/state/app";
import { useDrag } from "~/state/drag";
import { arrivalCurrent, arriveWith, listKey, quietToRead, readArrival, refreshList, refreshPolicy, type Arrival, type ListPosition } from "~/state/list";
import { loadThread } from "~/state/threads";
import { INTENT_MS } from "./intent";
import { placeOf, placeValid } from "./place";

/**
 * Plan 581: going somewhere never flashes. A gesture's way to another list (a sidebar's place, `g i`, a pill, a space, ⌘[)
 * goes through `go`: the list there is asked for first, and the place, its rows and what's open there change in one commit.
 * The pointer resting on a place or pressing it asks ahead, so the click has it in hand; with nothing in hand the click
 * waits for it, briefly, the old place whole meanwhile.
 *
 * One answer is held at most, for the place last aimed at. News of a row of its lets go of it: that mail may have gone from
 * there, and a list opens on its first conversation, which the next key acts on. News of other mail (it may belong there)
 * keeps it: it's shown, and the list read again at once, as the one on screen is.
 */

/** the longest a gesture waits for its list: past it the place changes with nothing in it, as it always did */
export const WAIT_MS = 80;

/** Somewhere to go: what going there writes (nothing is written to find out). */
export interface Way {
  writes: (s: AppState) => Partial<AppState>;
  /** where its list was left, when that isn't the last time it was seen (Back's own visit) or how it opens isn't (a pill) */
  left?: (key: string) => ListPosition | undefined;
  /** what else it shows at once, read with it once it's asked for by going */
  also?: () => Promise<unknown> | undefined;
}

export const wayTo = (to: Destination): Way => ({ writes: (s) => arrivingAt(s, to) });

/** the one answer: its list, and what's still on its way of it */
interface Ahead {
  key: string;
  left: string;
  arrival: Arrival | null;
  /** the conversations news has named since it was asked for */
  named: Set<number>;
  /** nothing more is on its way: its list is in, and in Split the conversation it opens (or it failed: going asks again) */
  done: boolean;
  asked: Promise<void>;
  stop: () => void;
}
const held: { ahead: Ahead | null; aim: ReturnType<typeof setTimeout> | null } = { ahead: null, aim: null };
/** a gesture waiting for its list */
const waiting: { settle: (() => void) | null; cancel: (() => void) | null } = { settle: null, cancel: null };
/** Boot turns the waiting on: without it a gesture goes at once, its list loading after. */
export const goingPolicy = { waits: false };

/** what the backend says that changes a mailbox (and the app's own state, below); */
const MAILBOX_NEWS = new Set<EventName>(["pins", "reminders", "foldersRenamed"]);
/** and what it says that changes no list at all: What matters, Reminders and their like hear all the rest */
const NOT_NEWS = new Set<EventName>(["icons", "syncProgress", "bulkProgress", "counts", "owner", "op", "proCode", "devices", "notify", "favoriteFolders", "aiSummary", "aiReply", "aiAction", "aiAsk", "aiAskGone", "aiCompose", "aiFill", "aiStudy"]);
/** the app's own state an answer was asked with */
const ASKED_WITH = ["settings", "accounts", "categories", "folders", "spaces", "spaceId", "listFilters"] as const;

function letGo(): void {
  held.ahead?.stop();
  held.ahead = null;
}

/** News named a row of it. */
const changedUnder = ({ arrival, named }: Ahead): boolean => named.size > 0 && arrival !== null && arrival.page.items.some((t) => named.has(t.id));

/** Asks for the list a way leads to, unless it's the one held already. */
function ask(way: Way, going: boolean): Ahead {
  const s = projected(way.writes), key = listKey(s);
  const left = way.left?.(key), leftKey = JSON.stringify(left ?? null);
  const same = held.ahead;
  if (same?.key === key && same.left === leftKey && (!same.arrival || arrivalCurrent(same.arrival))) return same;
  letGo();
  const mailbox = quietToRead(s);
  const offs = [
    client.onAnyEvent((event, payload) => {
      if (event === "changed" && mailbox) {
        const { threadIds } = payload as Events["changed"];
        for (const id of threadIds) mine.named.add(id);
        // (no names: any may have)
        if (!threadIds.length || changedUnder(mine)) letGo();
      } else if (mailbox ? MAILBOX_NEWS.has(event) : !NOT_NEWS.has(event)) letGo();
    }),
    useApp.subscribe((a, b) => {
      if (ASKED_WITH.some((k) => a[k] !== b[k])) letGo();
    }),
  ];
  const mine: Ahead = { key, left: leftKey, arrival: null, named: new Set(), done: false, asked: Promise.resolve(), stop: () => offs.forEach((off) => off()) };
  held.ahead = mine;
  const also = going ? way.also?.() : undefined;
  mine.asked = readArrival(s, left)
    .then(async (arrival) => {
      if (held.ahead !== mine) return;
      mine.arrival = arrival;
      if (changedUnder(mine)) return letGo();
      // (a read of this Mac's store only: nothing is marked read, nor a picture fetched; List's cursor opens nothing)
      if (arrival.opens !== null && !refreshPolicy.cursor()) await loadThread(arrival.opens);
      await also;
    })
    // (going there asks again, and says what failed)
    .catch(() => undefined)
    .finally(() => (mine.done = true));
  return mine;
}

/** The pointer rests on a place (null: it left it), or presses it: its list is asked for ahead of the click, where that only reads. */
export function aimAt(way: Way | null, pressed = false): void {
  if (held.aim) clearTimeout(held.aim);
  held.aim = null;
  if (waiting.settle) return;
  if (!way) return letGo();
  const now = () => {
    held.aim = null;
    if (waiting.settle || useDrag.getState().phase !== "idle" || document.visibilityState !== "visible") return;
    const s = projected(way.writes);
    if (listKey(s) !== listKey() && quietToRead(s)) ask(way, false);
  };
  if (pressed) now();
  else held.aim = setTimeout(now, INTENT_MS);
}

/** `go` with the answer in hand, if there is one (a traversal's, once the browser has landed on it) */
export function landAhead(go: () => void): void {
  const { arrival, named } = held.ahead ?? { arrival: null };
  letGo();
  // (other mail changed since it was read, and some may belong here)
  if (arriveWith(arrival, go) && named?.size) refreshList(false);
}

/** A gesture waiting for its list goes now: a key, a press or a command is about to act on what's on screen. */
export function settleGoing(): void {
  waiting.settle?.();
}

/** The app went somewhere by other means: a gesture still waiting for its list is off. */
export function stopGoing(): void {
  if (!waiting.cancel) return;
  waiting.cancel();
  letGo();
}

/** Whether a gesture is waiting for its list: its place comes yet. */
export const stillGoing = (): boolean => waiting.settle !== null;

/**
 * Goes somewhere: `write` is what goes there (`way.writes`, and whatever else it does). Its list in hand, at once; else when it
 * comes, at most `WAIT_MS` later. `lands`: false when the write lands it itself (⌘[: the history does).
 */
export function go(way: Way, write: () => void, { lands = true }: { lands?: boolean } = {}): void {
  waiting.cancel?.();
  if (held.aim) clearTimeout(held.aim);
  held.aim = null;
  const run = () => (lands ? landAhead(write) : write());
  const from = listKey();
  const to = projected(way.writes);
  if (!goingPolicy.waits || listKey(to) === from) return run();
  // (a place the catalogs lost since it was drawn is the app's to correct, as before)
  const valid = placeValid(placeOf(to), to);
  const end = () => {
    clearTimeout(cap);
    offApp();
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("beforeinput", onKey, true);
    window.removeEventListener("pointerdown", onPress, true);
    waiting.settle = waiting.cancel = null;
  };
  const settle = () => {
    end();
    // gone while it waited (deleted in another window): nowhere to go
    const there = projected(way.writes);
    if (valid && !placeValid(placeOf(there), there)) return letGo();
    run();
  };
  const onKey = () => settle();
  // another place pressed takes over from this one, which would be a Back step nobody made
  const onPress = (e: PointerEvent) => {
    if (e.button === 0 && e.target instanceof Element && e.target.closest("[data-goes]")) end();
    else settle();
  };
  const cap = setTimeout(settle, WAIT_MS);
  // the app went elsewhere by itself: that's where it is
  const offApp = useApp.subscribe(() => {
    if (listKey() !== from) stopGoing();
  });
  window.addEventListener("keydown", onKey, true);
  // (dictated or pasted text comes with no key)
  window.addEventListener("beforeinput", onKey, true);
  window.addEventListener("pointerdown", onPress, true);
  waiting.settle = settle;
  waiting.cancel = end;
  const wait = () => {
    const ahead = ask(way, true);
    // (in hand already: the pointer asked)
    if (ahead.done) return settle();
    void ahead.asked.then(() => {
      if (waiting.settle !== settle) return;
      // (news came while it was read: asked again, within the same wait)
      if (held.ahead === ahead) settle();
      else wait();
    });
  };
  wait();
}

/** A visit by a gesture: `navigate`, its list with it. */
export function visit(to: Destination): void {
  go(wayTo(to), () => navigate(to));
}

/** What a control that goes somewhere spreads: aimed at, its list is asked for ahead; a press on it takes over a wait. */
export const goes = (way: Way) => ({
  "data-goes": "",
  onPointerEnter: (e: React.PointerEvent) => {
    if (e.pointerType !== "touch" && e.buttons === 0) aimAt(way);
  },
  onPointerLeave: () => aimAt(null),
  onPointerDown: (e: React.PointerEvent) => {
    if (e.button === 0) aimAt(way, true);
  },
});
