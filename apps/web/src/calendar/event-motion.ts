// Plan 535. What the grid's events do when something done here changes them: one at another time glides there, the ones
// gone fade where they were, the ones that came fade in. The store tells its listeners before React draws, so they're
// measured where they are, and played once they're where they're going. Only the ones in sight; never on paging.
// Plan 536: the ones beside them make room, a new one settles where its preview was, and the event card fades as it closes.
// Plan 538: a new event's preview goes to another time as a moved event does, and between the hours and the all-day row.
import type { CalendarInstance } from "@terno/core";
import { useLayoutEffect, useRef, type RefObject } from "react";
import { motionNow, motionToken } from "~/lib/flash";
import { openedByKey } from "~/lib/input-way";
import { acting, actOver, dropped } from "./calendar-act";
import { pairEvents, type Instances } from "./pair-events";
import { eventKey, useCalendar, useEditing, type Editing } from "./state";

const HOURS = "[data-testid=calendar-hours]";
const BAND = "[data-testid=calendar-band]";
const DRAWN = ["[data-testid=calendar-time-grid]", "[data-testid=calendar-month]"].map((at) => `${at} [data-calendar-instance]`).join();

function drawn(root: HTMLElement): Map<string, HTMLElement[]> {
  const all = new Map<string, HTMLElement[]>();
  for (const el of root.querySelectorAll<HTMLElement>(DRAWN)) {
    const key = el.dataset.calendarInstance!;
    const of = all.get(key);
    if (of) of.push(el);
    else all.set(key, [el]);
  }
  return all;
}

/** Where an event is from: its day's hours scroll and its band grows, so places are kept from what holds them. */
type Place = { el: HTMLElement; parent: HTMLElement; /** as laid out, whatever is moving it */ laid: string; at: DOMRect; in: string | null; x: number; y: number; width: number; height: number; /** in sight */ seen: boolean };
const ground = (el: HTMLElement) => el.closest<HTMLElement>(HOURS)?.firstElementChild ?? el.closest(BAND);

function inSight(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  const view = (el.closest(HOURS) ?? el.closest("[data-testid=calendar-main]") ?? document.body).getBoundingClientRect();
  return r.bottom > view.top && r.top < view.bottom;
}

const laidOut = ({ style: s }: HTMLElement) => [s.left, s.top, s.width, s.height].join();

function placeOf(el: HTMLElement): Place {
  const r = el.getBoundingClientRect();
  const from = (ground(el) ?? el.parentElement!).getBoundingClientRect();
  return { el, parent: el.parentElement!, laid: laidOut(el), at: r, in: el.closest(HOURS) ? HOURS : el.closest(BAND) ? BAND : null, x: r.x - from.x, y: r.y - from.y, width: r.width, height: r.height, seen: inSight(el) };
}

const slow = (ms: number) => Math.min(Math.round(ms * 1.33), 100);
const SMALLER = "0.97";
const GLIDE = "calendar-glide";
/** the ones on their way, and the size they'll be; one coming in grows from its middle */
const resting = new WeakMap<Element, { width: number; height: number; middle?: boolean }>();

/** Where an event is, or is on its way to: a card stands beside that. */
export function restingRect(el: Element): DOMRect {
  const r = el.getBoundingClientRect();
  const at = resting.get(el);
  if (!at) return r;
  if (at.middle) return new DOMRect(r.x + (r.width - at.width) / 2, r.y + (r.height - at.height) / 2, at.width, at.height);
  const [x = 0, y = 0] = getComputedStyle(el).translate.split(" ").map((v) => parseFloat(v) || 0);
  return new DOMRect(r.x - x, r.y - y, at.width, at.height);
}

function rests(el: Element, a: Animation, at: { width: number; height: number; middle?: boolean }) {
  resting.set(el, at);
  a.onfinish = a.oncancel = () => {
    if (resting.get(el) === at) resting.delete(el);
  };
}

const still = (a: Place, b: Place) => (["x", "y", "width", "height"] as const).every((side) => Math.abs(a[side] - b[side]) < 0.5);

/** From one place to another. `over` the rest: the one that was moved, not the ones that make room for it. */
function glide(el: HTMLElement, from: Place, to: Place, ms: number, over: boolean) {
  const z = over && { zIndex: 30 };
  const a = el.animate([
    { ...z, translate: `${from.x - to.x}px ${from.y - to.y}px`, width: `${from.width}px`, height: `${from.height}px` },
    { ...z, translate: "0px 0px", width: `${to.width}px`, height: `${to.height}px` },
  ], { id: GLIDE, duration: slow(ms), easing: motionToken("--motion-ease-drawer") || "ease-out" });
  rests(el, a, { width: to.width, height: to.height });
}

function comeIn(el: HTMLElement, ms: number, alone: boolean) {
  const { offsetWidth: width, offsetHeight: height } = el;
  const a = el.animate([{ opacity: 0, ...(alone && { scale: SMALLER }) }, {}], { id: "calendar-arrive", duration: ms, easing: motionToken("--motion-ease") || "ease-out" });
  if (alone) rests(el, a, { width, height, middle: true });
}

/** (a copy is only seen: nothing finds it as what it's of) */
export const nameless = (copy: HTMLElement, names: RegExp) => {
  for (const el of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) {
    for (const name of el.getAttributeNames()) if (names.test(name)) el.removeAttribute(name);
  }
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
};
const leaving = (copy: HTMLElement, ms: number, alone: boolean) => {
  const a = copy.animate([{}, { opacity: 0, ...(alone && { scale: SMALLER }) }], { id: "calendar-leave", duration: Math.round(ms * 0.66), easing: motionToken("--motion-ease") || "ease-out", fill: "forwards" });
  a.onfinish = a.oncancel = () => copy.remove();
};

/** A copy fades where the event was: no name, key or focus, so nothing finds it as the event. */
function goOut(was: Place, root: HTMLElement, ms: number, alone: boolean) {
  const copy = was.el.cloneNode(true) as HTMLElement;
  nameless(copy, /^(id$|title$|data-|aria-)/);
  Object.assign(copy.style, { position: "absolute", left: "0", top: "0", width: `${was.width}px`, height: `${was.height}px`, pointerEvents: "none", transition: "none" });
  // the band goes with its last event: then over the page, where it was on screen
  const kept = was.parent.isConnected;
  (kept ? was.parent : root).append(copy);
  const now = placeOf(copy);
  copy.style.translate = kept ? `${was.x - now.x}px ${was.y - now.y}px` : `${was.at.x - now.at.x}px ${was.at.y - now.at.y}px`;
  leaving(copy, ms, alone);
}

type Seen = {
  before: Instances; places: Map<string, Place[]>;
  /** where the pointer put the one it dropped */
  drop: Place[] | null;
  /** the new event's preview, and the event it is or (its save not answered yet) will be */
  fresh: { is(i: CalendarInstance): boolean; places: Place[] } | null;
};

const PREVIEW = "[data-fresh]";
const LIFTED = "[data-lifted]";
const previews = (root: HTMLElement, at: string) => [...root.querySelectorAll<HTMLElement>(at)];

function look(root: HTMLElement, before: Instances): Seen {
  const places = new Map<string, Place[]>();
  for (const [key, all] of drawn(root)) places.set(key, all.map(placeOf));
  const { editing } = useEditing.getState();
  const fresh = editing ? previews(root, PREVIEW) : [];
  return {
    before, places,
    drop: dropped() ? previews(root, LIFTED).map(placeOf) : null,
    fresh: editing && fresh.length ? {
      is: (i) => i.startMs === Number(fresh[0]!.dataset.fresh) &&
        (editing.event ? i.eventId === editing.event.id : i.calendarId === editing.draft.calendarId && i.title === editing.draft.title.trim()),
      places: fresh.map(placeOf),
    } : null,
  };
}

function play(root: HTMLElement, { before, places, drop, fresh }: Seen, now: Instances) {
  const { moved, gone, came } = pairEvents(before, now);
  // (a drop's save is still to come, and is an act of its own; a preview's change is none)
  const retimed = before === now;
  if (!drop && !retimed) actOver();
  const ms = motionNow();
  const all = drawn(root);
  const alone = new Set([...gone, ...came].map((i) => i.eventId)).size <= 1;
  const arriving: HTMLElement[] = [];
  const going: { el: HTMLElement; from: Place; over: boolean }[] = [];
  const left: Place[] = [];
  const settled: HTMLElement[] = [];
  const go = (from: readonly Place[], to: readonly HTMLElement[], over: boolean) => {
    for (let n = 0; n < Math.max(from.length, to.length); n++) {
      const a = from[n], el = to[n];
      // a month's day clips what's in it, and hours aren't the band: there it fades from one to the other
      if (a && el && a.in && el.closest(a.in)) {
        if (a.seen || inSight(el)) going.push({ el, from: a, over });
      } else if (over) {
        if (a) left.push(a);
        if (el) arriving.push(el);
      }
    }
  };
  const changed = new Set<string>();
  for (const [was, is] of moved) {
    changed.add(eventKey(is));
    go(drop?.length ? drop : places.get(eventKey(was)) ?? [], all.get(eventKey(is)) ?? [], true);
  }
  for (const i of gone) left.push(...(places.get(eventKey(i)) ?? []));
  for (const i of came) {
    const els = all.get(eventKey(i)) ?? [];
    changed.add(eventKey(i));
    // a new event is where its preview was
    if (els.length && fresh?.is(i)) {
      go(fresh.places, els, true);
      settled.push(...els);
    } else arriving.push(...els);
  }
  if (retimed && fresh) go(fresh.places, previews(root, PREVIEW), true);
  // the ones beside them make room, or take it back
  for (const [key, from] of places) {
    if (changed.has(key)) continue;
    const to = all.get(key) ?? [];
    // (one still on its way there from the last change goes on)
    if (from.length !== to.length || from.some((a, n) => a.el !== to[n] || a.laid !== laidOut(a.el))) go(from, to, false);
  }
  // read, then write
  for (const { el } of going) for (const a of el.getAnimations()) if (a.id === GLIDE) a.cancel();
  const moves = going.map((g) => ({ ...g, to: placeOf(g.el) })).filter(({ from, to }) => !still(from, to));
  for (const { el, from, to, over } of moves) glide(el, from, to, ms, over);
  for (const el of arriving.filter(inSight)) comeIn(el, ms, alone);
  for (const was of left) if (was.seen) goOut(was, root, ms, alone);
  // (nothing in the all-day row is lifted)
  for (const el of settled) if (!el.closest(BAND)) land(el);
}

const timeOf = ({ draft }: Editing) => JSON.stringify([draft.start, draft.end, !!draft.allDay]);

export function useEventMotion(root: RefObject<HTMLElement | null>, instances: Instances): void {
  const seen = useRef<Seen | null>(null);
  useLayoutEffect(() => useCalendar.subscribe((s, was) => {
    if (s.instances === was.instances) return;
    if (s.fromMs !== was.fromMs || s.toMs !== was.toMs) actOver();
    const el = root.current;
    // two changes can be drawn as one: from where the events are on screen
    seen.current = el && (acting() || dropped()) && motionNow() > 0 ? look(el, seen.current?.before ?? was.instances) : null;
  }), [root]);
  useLayoutEffect(() => {
    const from = seen.current;
    seen.current = null;
    if (from && root.current) play(root.current, from, instances);
  }, [instances, root]);

  // a new event given another time in its card
  const retimed = useRef<Seen | null>(null);
  useLayoutEffect(() => useEditing.subscribe(({ editing }, { editing: was }) => {
    if (!root.current || !editing || !was || editing.event || was.event || editing.session !== was.session || timeOf(editing) === timeOf(was)) return;
    retimed.current = motionNow() > 0 && !openedByKey() ? look(root.current, useCalendar.getState().instances) : null;
  }), [root]);
  const time = useEditing((s) => (s.editing && !s.editing.event ? timeOf(s.editing) : null));
  useLayoutEffect(() => {
    const from = retimed.current;
    retimed.current = null;
    if (from && root.current) play(root.current, from, from.before);
  }, [time, root]);

  // a new event let go before it was kept: its preview goes as a deleted event does (once React has, and its row with it)
  const letGone = useRef<Place[]>([]);
  useLayoutEffect(() => useEditing.subscribe(({ editing }, { editing: was }) => {
    const el = root.current;
    if (!el || !motionNow() || !was || was.event || editing?.session === was.session || openedByKey()) return;
    letGone.current = previews(el, PREVIEW).map(placeOf).filter((at) => at.seen);
  }), [root]);
  const made = useEditing((s) => (s.editing && !s.editing.event ? s.editing.session : null));
  // (one from before the calendar was shown is only there)
  const last = useRef(made);
  useLayoutEffect(() => {
    if (root.current) for (const at of letGone.current) goOut(at, root.current, motionNow(), true);
    letGone.current = [];
    const here = pressed.here || last.current === made;
    last.current = made;
    pressed.here = false;
    const ms = motionNow();
    if (made === null || here || !ms || !root.current || openedByKey()) return;
    for (const el of previews(root.current, PREVIEW)) if (inSight(el)) comeIn(el, ms, true);
  }, [made, root]);
}

/** A press in the hours already drew where the new event goes: its preview takes that box's place. */
const pressed = { here: false };
export const drawnByPress = () => { pressed.here = true; };

/** The box of a press fills while it's held: full, it's a new event. (The fill is the time left: it takes all of it.) */
export function fillHold(el: HTMLElement, duration: number): void {
  if (motionNow()) el.animate([{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0% 0 0)" }], { id: "calendar-hold", duration, fill: "both" });
}

/** Let go before that, the box goes, as full as it was. */
export function letGo(box: HTMLElement | null | undefined): void {
  const ms = motionNow();
  if (!box?.parentElement || !ms) return;
  const copy = box.cloneNode(true) as HTMLElement;
  const fill = box.querySelector("[data-hold]"), copied = copy.querySelector<HTMLElement>("[data-hold]");
  if (fill && copied) copied.style.clipPath = getComputedStyle(fill).clipPath;
  nameless(copy, /^data-testid$/);
  box.parentElement.append(copy);
  leaving(copy, ms, false);
}

/** The event card closes: its content is the open event's, so what fades is a copy, where it was. */
export function cardGoes(card: HTMLElement | null): void {
  const ms = motionNow();
  // (one still coming in was hardly seen: it only goes)
  if (!card?.isConnected || !ms || openedByKey() || getComputedStyle(card).opacity !== "1") return;
  const { x, y } = card.getBoundingClientRect();
  const copy = card.cloneNode(true) as HTMLElement;
  // what was typed, and how far it was scrolled, aren't in the markup
  const typed = card.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
  copy.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea").forEach((field, n) => { field.value = typed[n]!.value; });
  nameless(copy, /^(id|name|for|title|data-testid|data-own-keys|aria-labelledby|aria-describedby|aria-controls)$/);
  copy.classList.add("**:transition-none!", "**:animate-none!");
  Object.assign(copy.style, { position: "fixed", left: `${x}px`, top: `${y}px`, zIndex: "50", width: `${card.offsetWidth}px`, height: `${card.offsetHeight}px`, maxHeight: "none", maxWidth: "none", animation: "none", transition: "none", pointerEvents: "none" });
  const scrolled = [...card.querySelectorAll("*")].map((el, n) => [n, el.scrollTop] as const).filter(([, top]) => top > 0);
  document.body.append(copy);
  const all = copy.querySelectorAll("*");
  for (const [n, top] of scrolled) all[n]!.scrollTop = top;
  leaving(copy, ms, false);
}

const FLAT = "0 0 0 0 transparent";

/** An event picked up: its shadow comes in under it. `since`: when, as another day's block takes over halfway. */
export function lift(el: Element | null | undefined, since: number): void {
  const duration = Math.round(motionNow() * 0.66);
  const at = performance.now() - since;
  if (!el || at >= duration) return;
  el.animate([{ boxShadow: FLAT }, {}], { id: "calendar-lift", duration, easing: motionToken("--motion-ease") || "ease-out" }).currentTime = at;
}

/** Put down: the shadow goes. */
export function land(el: Element | null | undefined): void {
  const duration = motionNow();
  if (!el || !duration) return;
  el.animate([{ boxShadow: "var(--shadow-menu)", zIndex: 30 }, { zIndex: 30 }], { id: "calendar-land", duration, easing: motionToken("--motion-ease") || "ease-out" });
}
