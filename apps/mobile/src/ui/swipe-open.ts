/**
 * One swiped-open row at a time (plan 399 §2, Astra's UI review, 6): a row that opens closes the one open before it, and
 * a list that starts scrolling closes it, as iOS Mail's do. A row says when it opens and closes, with its own `close`.
 */
let open: (() => void) | null = null;

export const swipeOpen = {
  opened(close: () => void): void {
    if (open && open !== close) open();
    open = close;
  },
  closed(close: () => void): void {
    if (open === close) open = null;
  },
  /** a list began to scroll, or a screen is leaving */
  closeAny(): void {
    const close = open;
    open = null;
    close?.();
  },
};
