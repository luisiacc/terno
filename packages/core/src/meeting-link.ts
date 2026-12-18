// Plan 491. Recognize hosts locally. A URL is never fetched to identify a meeting.
export function meetingLink(value: unknown) {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw || raw.length > 4096 || /[\s\\]/.test(raw)) return null;
  const full = /^https:\/\//i.test(raw);
  if (!full && /^[a-z][a-z0-9+.-]*:/i.test(raw)) return null;
  try {
    const url = new URL(full ? raw : "https://" + raw);
    const host = url.hostname;
    if (url.username || url.password || !host.includes(".") || url.toString().length > 4096) return null;
    const provider = url.host !== host ? null : host === "meet.google.com" ? "Google Meet"
      : ["zoom.us", "zoom.com"].some((d) => host === d || host.endsWith("." + d)) ? "Zoom"
      : ["teams.microsoft.com", "teams.live.com", "teams.cloud.microsoft"].includes(host) ? "Microsoft Teams" : null;
    return { href: url.toString(), host: url.host, provider } as const;
  } catch {
    return null;
  }
}

// A plain-text final paragraph works in both provider descriptions and iCalendar DESCRIPTION.
const prefix = "Meeting link: ";

export function calendarDescription(detail: { notes?: unknown; meetingUrl?: unknown }): string | null {
  const notes = typeof detail.notes === "string" ? detail.notes : null;
  const link = meetingLink(detail.meetingUrl);
  return link ? [notes, prefix + link.href].filter(Boolean).join("\n\n") : notes;
}

export function calendarDescriptionFields(description: string | null) {
  if (!description) return {};
  const last = description.trimEnd();
  const line = last.slice(last.lastIndexOf("\n") + 1);
  if ((line === last || /\r?\n\r?\n$/.test(last.slice(0, -line.length))) && line.startsWith(prefix + "https://")) {
    const link = meetingLink(line.slice(prefix.length));
    if (link) {
      const notes = last.slice(0, -line.length).trimEnd();
      return { ...(notes && { notes }), meetingUrl: link.href };
    }
  }
  return { notes: description };
}
