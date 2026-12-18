import { meetingLink } from "@terno/core";

// A plain-text final paragraph works in both provider descriptions and iCalendar DESCRIPTION.
const prefix = "Meeting link: ";

export function descriptionOf(detail: { notes?: unknown; meetingUrl?: unknown }): string | null {
  const notes = typeof detail.notes === "string" ? detail.notes : null;
  const link = meetingLink(detail.meetingUrl);
  return link ? [notes, prefix + link.href].filter(Boolean).join("\n\n") : notes;
}

export function descriptionFields(description: string | null) {
  if (!description) return {};
  const last = description.trimEnd();
  const line = last.slice(last.lastIndexOf("\n") + 1);
  if (line.startsWith(prefix + "https://")) {
    const link = meetingLink(line.slice(prefix.length));
    if (link) {
      const notes = last.slice(0, -line.length).trimEnd();
      return { ...(notes && { notes }), meetingUrl: link.href };
    }
  }
  return { notes: description };
}
