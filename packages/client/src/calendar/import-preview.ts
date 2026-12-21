import { readIcal } from "@terno/calendar/ical-read";

/** Use the importer's parser and bounds. Never expand recurrences in the preview. */
export function importPreview(text: string) {
  const read = readIcal(text);
  const cancels = /^METHOD:CANCEL\s*$/im.test(text);
  if (read.kind === "unreadable") return { events: [], more: 0, skipped: 0, cancels };
  const events = read.series.flatMap((s) => s.master ? [s.master, ...s.overrides] : s.overrides);
  return { events: events.slice(0, 8), more: Math.max(0, events.length - 8), skipped: read.skipped, cancels };
}
