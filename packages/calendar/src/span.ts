// Plan 475: a stretch of time in words, on every runtime the calendar runs on (the desktop's backend and renderer, the web
// worker, the phone's Hermes engine, which has no `Intl.DateTimeFormat.formatRange`).

/**
 * A stretch from one moment to another: the runtime's own range where it has one, else the two ends joined by a dash; one
 * moment alone when they read the same.
 */
export function formatSpan(f: Pick<Intl.DateTimeFormat, "format"> & { formatRange?: Intl.DateTimeFormat["formatRange"] }, from: number | Date, to: number | Date): string {
  if (typeof f.formatRange === "function") return f.formatRange(from, to);
  const a = f.format(from), b = f.format(to);
  return a === b ? a : `${a} – ${b}`;
}
