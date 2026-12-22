// Plan 538: a calendar deleted here. Its row is gone from the list at once, and a copy in its place closes, so the ones
// under it move up.
import { useLayoutEffect, useRef, type RefObject } from "react";
import { motionNow, motionToken } from "~/lib/flash";
import { openedByKey } from "~/lib/input-way";
import { nameless } from "./event-motion";

/** a row, and its places: in its list, then in what holds that (an account left with one calendar loses its heading, and the list) */
type Row = { el: HTMLElement; places: { parent: HTMLElement; next: Element | null }[] };

/** the lists drawn, each taking the row that's about to go as it is then */
const lists = new Set<(id: number) => void>();
/** a calendar is being deleted, and by the pointer (what a key did is there at once, plan 460) */
export const rowGoes = (id: number): void => { if (!openedByKey()) for (const take of lists) take(id); };

/** The rows of a list of calendars: `ids` as it shows them, each found by `row`. */
export function useRowClose(root: RefObject<HTMLElement | null>, ids: readonly number[], row: (id: number) => string): void {
  const going = useRef<{ id: number; row: Row } | null>(null);
  const find = useRef(row);
  useLayoutEffect(() => {
    const take = (id: number) => {
      const el = root.current?.querySelector<HTMLElement>(find.current(id));
      const places: Row["places"] = [];
      for (let at = el; at && at !== root.current; at = at.parentElement) places.push({ parent: at.parentElement!, next: at.nextElementSibling });
      going.current = el ? { id, row: { el, places } } : null;
    };
    lists.add(take);
    return () => { lists.delete(take); };
  }, [root]);
  const shown = ids.join();
  useLayoutEffect(() => {
    const gone = going.current;
    if (!gone || shown.split(",").includes(String(gone.id))) return;
    going.current = null;
    if (!gone.row.el.isConnected) close(gone.row);
  }, [shown]);
}

function close({ el, places }: Row): void {
  const duration = motionNow();
  const place = places.find((p) => p.parent.isConnected);
  if (!duration || !place) return;
  const { parent, next } = place;
  const copy = el.cloneNode(true) as HTMLElement;
  nameless(copy, /^(id$|title$|data-|aria-|for$|name$)/);
  Object.assign(copy.style, { overflow: "hidden", flexShrink: "0", pointerEvents: "none" });
  parent.insertBefore(copy, next?.parentElement === parent ? next : null);
  // the list's gap goes with it
  const gap = parseFloat(getComputedStyle(parent).rowGap) || 0;
  const { paddingTop, paddingBottom } = getComputedStyle(copy);
  const a = copy.animate([
    { height: `${copy.offsetHeight}px`, minHeight: "0", paddingTop, paddingBottom, marginBottom: "0px", opacity: 1 },
    { height: "0px", minHeight: "0", paddingTop: "0px", paddingBottom: "0px", marginBottom: `${-gap}px`, opacity: 0 },
  ], { id: "calendar-row-close", duration, easing: motionToken("--motion-ease") || "ease-out", fill: "forwards" });
  a.onfinish = a.oncancel = () => copy.remove();
}
