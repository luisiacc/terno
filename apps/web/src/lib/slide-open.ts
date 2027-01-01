/**
 * Plan 590 (the owner, 2026-12-31): in List, what a click opens with nothing open yet slides in from the window's right
 * edge, the list giving it room as it comes. Anything opened after that is there at once, as is what a key opens (plan
 * 460) and what closes. The owner's exception to the 100 ms cap, as new mail's slide is (plan 352): half a window can't be
 * seen to move in less. The columns move, so nothing inside the page is laid out again on the way.
 */
import { type RefObject, useLayoutEffect, useRef } from "react";
import { motionToken, slideInMs } from "~/lib/flash";
import { openedByKey } from "~/lib/input-way";
import { type AppState, useApp } from "~/state/app";

/** the grid's columns as laid out now, in px: sidebar, list, page */
const columnsOf = (shell: HTMLElement): number[] => getComputedStyle(shell).gridTemplateColumns.split(" ").map(parseFloat);

/** what's open now: another in its place lands the slide (it's there at once) */
const sameOpen = (a: AppState, b: AppState): boolean => a.selectedId === b.selectedId && a.person === b.person && (a.compose === null) === (b.compose === null);

/** Slides the shell's page in from the right edge; gives back what lands it at once. */
function slideIn(el: HTMLElement, [sidebar, list, page]: [number, number, number], duration: number): () => void {
  const at = (width: number) => ({ gridTemplateColumns: `${sidebar}px ${width}px ${page}px` });
  const slide = el.animate([at(list + page), at(list)], { id: "slide-open", duration, easing: motionToken("--motion-ease-drawer") || "ease-out" });
  // (the list's edge isn't where its handle is until it lands)
  el.dataset.sliding = "";
  const land = () => {
    slide.onfinish = null;
    slide.cancel();
    delete el.dataset.sliding;
    window.removeEventListener("resize", land);
    unwatch();
  };
  // its columns are this window's, in px: a resize is the grid's own to answer
  window.addEventListener("resize", land);
  const unwatch = useApp.subscribe((s, was) => void (sameOpen(s, was) || land()));
  slide.onfinish = land;
  return land;
}

/** `open`: List has something beside it; null outside List (a switch of layout slides nothing). `still`: no slide this time. */
export function useSlideOpen(shell: RefObject<HTMLElement | null>, open: boolean | null, still: boolean): void {
  const was = useRef(open);
  const land = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = open;
    if (before === open) return;
    land.current?.();
    land.current = null;
    const el = shell.current, duration = slideInMs();
    if (!el || before !== false || !open || still || duration === 0 || openedByKey()) return;
    const [sidebar, list, page] = columnsOf(el);
    // (a window too narrow for both has no third column)
    if (sidebar === undefined || list === undefined || !page) return;
    land.current = slideIn(el, [sidebar, list, page], duration);
  }, [shell, open, still]);
}
