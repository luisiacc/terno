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
}

/**
 * `inset`: how far under the bar the content is laid (iOS's automatic inset, the header's height; 0 on Android). The
 * message's top sits just under the bar, never past the content's own top (the offset at rest is `-inset`).
 */
export const anchorOffset = (y: number, inset: number): number => Math.max(-inset, y - inset);

export function readerAnchor(): ReaderAnchor {
  let at: number | null = null;
  let released = false;
  return {
    placed(y, inset) {
      if (released) return null;
      at = y;
      return anchorOffset(y, inset);
    },
    resized(inset) {
      return released || at === null ? null : anchorOffset(at, inset);
    },
    release() {
      released = true;
    },
  };
}
