/**
 * The menu's close, once (Astra's review of plan 419, 12): the first press or tap outside closes it, and another while it
 * fades is nothing; what was chosen is done when the fade ends, only if the menu wasn't shut meanwhile (by the screen
 * leaving) and is the same opening.
 */
export function closeOnce<T>() {
  let opening = 0;
  let closing = false;
  let chosen: T | null = null;
  return {
    opened() {
      closing = false;
    },
    closing: () => closing,
    /** shut from outside, or gone: nothing waiting happens */
    shut() {
      opening += 1;
      closing = false;
      chosen = null;
    },
    /** a close begins, with what to do after: its opening, or null when one is already under way */
    begin(row: T | null): number | null {
      if (closing) return null;
      closing = true;
      chosen = row;
      return opening;
    },
    /** the fade ended: what was chosen, or null when that opening is over */
    end(at: number): { row: T | null } | null {
      if (at !== opening || !closing) return null;
      closing = false;
      const row = chosen;
      chosen = null;
      return { row };
    },
  };
}
