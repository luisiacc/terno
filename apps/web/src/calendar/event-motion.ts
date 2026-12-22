// Plan 535. What the grid's events do when something done here changes them: one at another time glides there, the ones
// gone fade where they were, the ones that came fade in. The store tells its listeners before React draws, so they're
// measured where they are, and played once they're where they're going. Only the ones in sight; never on paging.
import { useLayoutEffect, useRef, type RefObject } from "react";
import { motionNow, motionToken } from "~/lib/flash";
import { acting, actOver } from "./calendar-act";
import { pairEvents, type Instances } from "./pair-events";
import { eventKey, useCalendar } from "./state";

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
type Place = { el: HTMLElement; parent: HTMLElement; at: DOMRect; in: string | null; x: number; y: number; width: number; height: number };
const ground = (el: HTMLElement) => el.closest<HTMLElement>(HOURS)?.firstElementChild ?? el.closest(BAND);

function inSight(el: HTMLElement, root: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  const view = (el.closest(HOURS) ?? root).getBoundingClientRect();
  return r.bottom > view.top && r.top < view.bottom;
}

function placeOf(el: HTMLElement): Place {
  const r = el.getBoundingClientRect();
  const from = (ground(el) ?? el.parentElement!).getBoundingClientRect();
  return { el, parent: el.parentElement!, at: r, in: el.closest(HOURS) ? HOURS : el.closest(BAND) ? BAND : null, x: r.x - from.x, y: r.y - from.y, width: r.width, height: r.height };
}

const slow = (ms: number) => Math.min(Math.round(ms * 1.33), 100);
const SMALLER = "0.97";
const GLIDE = "calendar-glide";
/** the ones on their way, and how tall they'll be */
const gliding = new WeakMap<Element, number>();

/** Where an event is, or is on its way to: a card stands beside that. */
export function restingRect(el: Element): DOMRect {
  const r = el.getBoundingClientRect();
  const height = gliding.get(el);
  if (height === undefined) return r;
  const [x = 0, y = 0] = getComputedStyle(el).translate.split(" ").map((v) => parseFloat(v) || 0);
  return new DOMRect(r.x - x, r.y - y, r.width, height);
}

function glide(el: HTMLElement, from: Place, ms: number) {
  for (const a of el.getAnimations()) if (a.id === GLIDE) a.cancel();
  const to = placeOf(el);
  const over = { zIndex: 30 };
  gliding.set(el, to.height);
  const a = el.animate([
    { ...over, translate: `${from.x - to.x}px ${from.y - to.y}px`, height: `${from.height}px` },
    { ...over, translate: "0px 0px", height: `${to.height}px` },
  ], { id: GLIDE, duration: slow(ms), easing: motionToken("--motion-ease-drawer") || "ease-out" });
  a.onfinish = a.oncancel = () => gliding.delete(el);
}

function comeIn(el: HTMLElement, ms: number, alone: boolean) {
  el.animate([{ opacity: 0, ...(alone && { scale: SMALLER }) }, {}], { id: "calendar-arrive", duration: ms, easing: motionToken("--motion-ease") || "ease-out" });
}

/** A copy fades where the event was: no name, key or focus, so nothing finds it as the event. */
function goOut(was: Place, root: HTMLElement, ms: number, alone: boolean) {
  const copy = was.el.cloneNode(true) as HTMLElement;
  for (const el of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) {
    for (const name of el.getAttributeNames()) if (/^(id$|title$|data-|aria-)/.test(name)) el.removeAttribute(name);
  }
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  Object.assign(copy.style, { position: "absolute", left: "0", top: "0", width: `${was.width}px`, height: `${was.height}px`, pointerEvents: "none", transition: "none" });
  // the band goes with its last event: then over the page, where it was on screen
  const kept = was.parent.isConnected;
  (kept ? was.parent : root).append(copy);
  const now = placeOf(copy);
  copy.style.translate = kept ? `${was.x - now.x}px ${was.y - now.y}px` : `${was.at.x - now.at.x}px ${was.at.y - now.at.y}px`;
  const a = copy.animate([{}, { opacity: 0, ...(alone && { scale: SMALLER }) }], { id: "calendar-leave", duration: Math.round(ms * 0.66), easing: motionToken("--motion-ease") || "ease-out", fill: "forwards" });
  a.onfinish = a.oncancel = () => copy.remove();
}

type Seen = { before: Instances; places: Map<string, Place[]> };

function look(root: HTMLElement, before: Instances, now: Instances): Seen {
  const { moved, gone } = pairEvents(before, now);
  const places = new Map<string, Place[]>();
  if (moved.length || gone.length) {
    const all = drawn(root);
    for (const i of [...moved.map(([was]) => was), ...gone]) {
      const key = eventKey(i);
      places.set(key, (all.get(key) ?? []).filter((el) => inSight(el, root)).map(placeOf));
    }
  }
  return { before, places };
}

function play(root: HTMLElement, { before, places }: Seen, now: Instances) {
  const { moved, gone, came } = pairEvents(before, now);
  actOver();
  if (!moved.length && !gone.length && !came.length) return;
  const ms = motionNow();
  const all = drawn(root);
  const alone = new Set([...gone, ...came].map((i) => i.eventId)).size <= 1;
  // read, then write
  const arriving: HTMLElement[] = [];
  const going: [HTMLElement, Place][] = [];
  const leaving: Place[] = [];
  for (const [was, is] of moved) {
    const from = places.get(eventKey(was)) ?? [];
    const to = all.get(eventKey(is)) ?? [];
    for (let n = 0; n < Math.max(from.length, to.length); n++) {
      const a = from[n], b = to[n];
      // a month's day clips what's in it, and hours aren't the band: there it fades from one to the other
      if (a && b && a.in && b.closest(a.in)) going.push([b, a]);
      else {
        if (a) leaving.push(a);
        if (b && inSight(b, root)) arriving.push(b);
      }
    }
  }
  for (const i of gone) leaving.push(...(places.get(eventKey(i)) ?? []));
  for (const i of came) arriving.push(...(all.get(eventKey(i)) ?? []).filter((el) => inSight(el, root)));
  for (const [el, from] of going) glide(el, from, ms);
  for (const el of arriving) comeIn(el, ms, alone);
  for (const was of leaving) goOut(was, root, ms, alone);
}

export function useEventMotion(root: RefObject<HTMLElement | null>, instances: Instances): void {
  const seen = useRef<Seen | null>(null);
  useLayoutEffect(() => useCalendar.subscribe((s, was) => {
    if (s.instances === was.instances) return;
    if (s.fromMs !== was.fromMs || s.toMs !== was.toMs) actOver();
    const el = root.current;
    // two changes can be drawn as one: from where the events are on screen
    seen.current = el && acting() && motionNow() > 0 ? look(el, seen.current?.before ?? was.instances, s.instances) : null;
  }), [root]);
  useLayoutEffect(() => {
    const from = seen.current;
    seen.current = null;
    if (from && root.current) play(root.current, from, instances);
  }, [instances, root]);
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
