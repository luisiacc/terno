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
