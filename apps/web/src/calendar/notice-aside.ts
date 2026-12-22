// Plan 531. The event card stays where it is when a notice comes: the notice stands beside it.
import { FLOAT_INSET } from "@terno/ui/lib/float-inset";
import { useLayoutEffect, useState } from "react";

/** a notice narrower than this wraps into a column */
const NARROWEST = 320;

type Span = { left: number; right: number };

/** How far from the page's sides a notice keeps so a card doesn't cover it: as it was when it clears the card already;
 * null when neither side of the card has room for one. */
export function noticeAside(page: Span, card: Span, width: number): { left: number; right: number } | null {
  const middle = (page.left + page.right) / 2;
  const half = Math.min(width, page.right - page.left - 2 * FLOAT_INSET) / 2;
  if (card.left - FLOAT_INSET >= middle + half || card.right + FLOAT_INSET <= middle - half) return { left: FLOAT_INSET, right: FLOAT_INSET };
  const before = card.left - page.left, after = page.right - card.right;
  if (Math.max(before, after) - 2 * FLOAT_INSET < NARROWEST) return null;
  return before >= after ? { left: FLOAT_INSET, right: page.right - card.left + FLOAT_INSET } : { left: card.right - page.left + FLOAT_INSET, right: FLOAT_INSET };
}

function middle(dock: HTMLElement) {
  dock.style.left = dock.style.right = "";
}

/** a notice that outlives its card stays put; the next one is in the middle again */
const outlived: { watch?: ResizeObserver } = {};

/** Moves the calendar's notice clear of the card, and says how much of the window's foot the card must leave it instead.
 * `at` is what the card stands by: it moves to another event without a change of size. */
export function useNoticeAside(card: HTMLElement | null, at: unknown): number {
  const [needed, setNeeded] = useState(0);
  useLayoutEffect(() => {
    const dock = document.querySelector<HTMLElement>("[data-testid=calendar-surface] [data-testid=snack-dock]");
    const page = dock?.offsetParent;
    if (!card || !dock || !page) return;
    outlived.watch?.disconnect();
    // a notice can come between a press and its click, which would miss a card that rose
    let held = false;
    const place = () => {
      if (held) return;
      const height = dock.offsetHeight;
      if (!height) {
        middle(dock);
        setNeeded(0);
        return;
      }
      const box = card.getBoundingClientRect();
      const aside = noticeAside(page.getBoundingClientRect(), box, 30 * parseFloat(getComputedStyle(document.documentElement).fontSize));
      setNeeded(aside ? 0 : height + 2 * FLOAT_INSET);
      if (!aside) middle(dock);
      else if (box.bottom > dock.getBoundingClientRect().top - FLOAT_INSET) {
        dock.style.left = `${aside.left}px`;
        dock.style.right = `${aside.right}px`;
      }
    };
    // once the card is where it goes
    const frame = requestAnimationFrame(place);
    const press = () => { held = true; };
    const release = () => {
      held = false;
      requestAnimationFrame(place);
    };
    const observer = new ResizeObserver(place);
    for (const el of [dock, card, page]) observer.observe(el);
    // the card follows its event as the hours scroll
    document.addEventListener("scroll", place, { capture: true, passive: true });
    addEventListener("pointerdown", press, true);
    addEventListener("pointerup", release, true);
    addEventListener("pointercancel", release, true);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      removeEventListener("pointerdown", press, true);
      removeEventListener("pointerup", release, true);
      removeEventListener("pointercancel", release, true);
      document.removeEventListener("scroll", place, { capture: true });
      const watch = new ResizeObserver(() => {
        if (dock.offsetHeight) return;
        middle(dock);
        watch.disconnect();
      });
      outlived.watch = watch;
      watch.observe(dock);
    };
  }, [card, at]);
  return needed;
}
