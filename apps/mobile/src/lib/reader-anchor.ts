/**
 * Plan 400 (Astra's review, 13): the message a conversation was opened at stays where it was put while what's above it
 * grows (an earlier message's HTML measuring itself, the summary card, follow-ups). Each time it moves, or the content's
 * size changes (an offset the content was too short for may reach now), the offset that puts it back under the bar, until
 * the user takes the scroll view. Each correction is an unanimated scroll; nothing runs at rest, only on a layout change.
 */
export interface ReaderAnchor {
  /** the message laid out at `y` in the content: the offset to scroll to, or null once released */
  placed(y: number, inset: number): number | null;
  /** the content's size changed: the offset again, or null (not laid out yet, or released) */
  resized(inset: number): number | null;
  /** the user dragged or touched the scroll view: no more corrections */
  release(): void;
  /** it's placed a message and still keeps it there: what grows above it is corrected for, never glided (plan 477 §3) */
  holds(): boolean;
}

/**
 * `inset`: how far under the bar the content is laid (iOS's automatic inset, the header's height; 0 on Android). The
 * message's top sits just under the bar. One already in view at rest (its offset would be 0 or less) leaves the view where
 * it is: a negative offset isn't one Fabric's `scrollTo` keeps with the automatic inset (it clamps to 0, the subject under
 * the bar), so none is asked for (Astra's code review of plan 400, 8). Once corrected, it can only come back to 0.
 */
export const anchorOffset = (y: number, inset: number): number | null => (y - inset > 0 ? y - inset : null);

export function readerAnchor(): ReaderAnchor {
  let at: number | null = null;
  let released = false;
  let moved = false;
  const offset = (y: number, inset: number) => {
    const to = anchorOffset(y, inset) ?? (moved ? 0 : null);
    if (to !== null) moved = true;
    return to;
  };
  return {
    placed(y, inset) {
      if (released) return null;
      at = y;
      return offset(y, inset);
    },
    resized(inset) {
      return released || at === null ? null : offset(at, inset);
    },
    release() {
      released = true;
    },
    holds() {
      return !released && at !== null;
    },
  };
}
