/**
 * Plan 590 (the owner, 2026-12-31 and 2027-01-02): a pane that isn't shown always slides in from the window's right edge,
 * by a click or a key, the list giving it room as it comes: List's page, and in Split the reader beside What matters'
 * feed. Anything opened after that is there at once, as is what closes. The owner's exception to the 100 ms cap, as new
 * mail's slide is (plan 352): half a window can't be seen to move in less. The columns move, so nothing inside the page is
 * laid out again on the way.
 */
import { type RefObject, useLayoutEffect, useRef } from "react";
import type { Layout } from "~/lib/appearance";
import { motionToken, slideInMs } from "~/lib/flash";
import { type AppState, useApp } from "~/state/app";

/** the grid's columns as laid out now, in px: sidebar, list, page */
const columnsOf = (shell: HTMLElement): number[] => getComputedStyle(shell).gridTemplateColumns.split(" ").map(parseFloat);

/** what's open now: another in its place lands the slide (it's there at once) */
const sameOpen = (a: AppState, b: AppState): boolean => a.selectedId === b.selectedId && a.person === b.person && (a.compose === null) === (b.compose === null);

/** the slide on its way in, and what waits for it to land */
let sliding = false;
const waiting = new Set<() => void>();

/** Runs `fn` a frame after the panes have their width: the next frame, or the one after a slide lands. Gives back its cancel. */
export function whenLanded(fn: () => void): () => void {
  let frame = 0;
  const go = () => {
    waiting.delete(go);
    frame = requestAnimationFrame(fn);
  };
  if (sliding) waiting.add(go);
  else go();
  return () => {
    waiting.delete(go);
    cancelAnimationFrame(frame);
  };
}

/** Slides the shell's page in from the right edge; gives back what lands it at once. */
function slideIn(el: HTMLElement, [sidebar, list, page]: [number, number, number], duration: number): () => void {
  const at = (width: number) => ({ gridTemplateColumns: `${sidebar}px ${width}px ${page}px` });
  const slide = el.animate([at(list + page), at(list)], { id: "slide-open", duration, easing: motionToken("--motion-ease-drawer") || "ease-out" });
  // (the list's edge isn't where its handle is until it lands)
  el.dataset.sliding = "";
  sliding = true;
  const land = () => {
    slide.onfinish = null;
    slide.cancel();
    delete el.dataset.sliding;
    window.removeEventListener("resize", land);
    window.removeEventListener("keydown", onKey, true);
    unwatch();
    sliding = false;
    for (const go of waiting) go();
  };
  // the next key too (typing in a new message just opened), not the one that opened it held down
  const onKey = (e: KeyboardEvent) => void (e.repeat || land());
  window.addEventListener("keydown", onKey, true);
  // its columns are this window's, in px: a resize is the grid's own to answer
  window.addEventListener("resize", land);
  const unwatch = useApp.subscribe((s, was) => void (sameOpen(s, was) || land()));
  slide.onfinish = land;
  return land;
}

/**
 * `open`: the pane beside the list is shown; null where it always is (Split, but for What matters' feed): coming from there
 * slides nothing. Nor does a switch of `layout`. `still`: no slide this time.
 */
export function useSlideOpen(shell: RefObject<HTMLElement | null>, layout: Layout, open: boolean | null, still: boolean): void {
  const was = useRef({ layout, open });
  const land = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = { layout, open };
    if (before.open === open && before.layout === layout) return;
    land.current?.();
    land.current = null;
    const el = shell.current, duration = slideInMs();
    if (!el || before.layout !== layout || before.open !== false || !open || still || duration === 0) return;
    const [sidebar, list, page] = columnsOf(el);
    // (a window too narrow for both has no third column)
    if (sidebar === undefined || list === undefined || !page) return;
    land.current = slideIn(el, [sidebar, list, page], duration);
  }, [shell, layout, open, still]);
  // (the shell itself gone on the way, drafts being recovered: nothing waits for it)
  useLayoutEffect(() => () => land.current?.(), []);
}
