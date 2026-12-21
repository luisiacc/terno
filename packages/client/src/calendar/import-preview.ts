export { ICAL_MAX_BYTES } from "@terno/calendar/ical-read";
import { isCancellationFile, parseInvitation } from "@terno/core";
import { readIcal } from "@terno/calendar/ical-read";

/** Use the importer's parser and bounds. Never expand recurrences in the preview. */
export function importPreview(text: string) {
  if (isCancellationFile(text)) {
    const invite = parseInvitation(text);
    if (!invite) return { events: [], more: 0, skipped: 0, cancels: false };
    const events = invite.events.slice(0, 8).map((e) => ({ title: e.summary, location: e.location, occurrence: e.recurrenceId }));
    return { events, more: invite.events.length - events.length, skipped: 0, cancels: true };
  }
  const read = readIcal(text);
  if (read.kind === "unreadable") return { events: [], more: 0, skipped: 0, cancels: false };
  const events = read.series.flatMap((s) => s.master ? [s.master, ...s.overrides] : s.overrides);
  const cancels = events.some((event) => event.status === "cancelled");
  return { events: events.slice(0, 8), more: Math.max(0, events.length - 8), skipped: read.skipped, cancels };
}
