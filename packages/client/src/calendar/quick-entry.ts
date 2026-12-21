import { zoneTimeline } from "@terno/calendar/zone-time";
import { DAY_MS, formatDate, splitWall } from "@terno/calendar/wall";
import { withParts } from "./draft";
import type { CalendarEventDraft } from "@terno/core";

const weekdays = [
  ["sun", "sunday", "domingo", "dom"], ["mon", "monday", "lunes", "lun"], ["tue", "tuesday", "martes", "mar"],
  ["wed", "wednesday", "miércoles", "mié"], ["thu", "thursday", "jueves", "jue"], ["fri", "friday", "viernes", "vie"], ["sat", "saturday", "sábado", "sáb"],
];

function minutes(raw: string, inherit?: string) {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(raw.trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2] ?? 0), suffix = m[3] ?? inherit;
  if (min > 59 || h > 23 || (suffix && (h < 1 || h > 12))) return null;
  return (suffix ? h % 12 + (suffix === "pm" ? 12 : 0) : h) * 60 + min;
}

// Require both a named day and a clock. Never consume ordinary numbers in the title.
export function quickEntry(text: string, now: number, zone: string, defaultMinutes = 60): Pick<CalendarEventDraft, "title" | "start" | "end" | "allDay" | "location"> | null {
  const match = /^(.+?)\s+(\p{L}+)\s+(?:(at|a las)\s+)?(\d{1,2}(?::\d\d)?(?:\s?[ap]m)?)(?:(?:\s*[-–]\s*|\s+(?:to|a)\s+)(\d{1,2}(?::\d\d)?(?:\s?[ap]m)?)|\s+(?:(?:for|durante|por)\s+)?(\d{1,3})\s*(min(?:utes|utos)?|m|h(?:ours?|oras?)?))?(?:\s+(?:at|en)\s+(.+))?$/iu.exec(text.trim());
  if (!match) return null;
  const [, title, day, at, from, to, duration, unit, location] = match;
  // A bare number after a weekday can be a date ("Launch Mar 15") or part of the title.
  if (/^\d+$/.test(from!) && !to && !at) return null;
  const token = day!.toLowerCase();
  const weekday = weekdays.findIndex((a) => a.includes(token));
  const today = splitWall((zoneTimeline(zone) ?? zoneTimeline("UTC")!).wallAt(now)).days;
  const offset = ["today", "hoy"].includes(token) ? 0 : ["tomorrow", "mañana"].includes(token) ? 1 :
    weekday < 0 ? -1 : ((weekday - new Date(today * DAY_MS).getUTCDay() + 7) % 7 || 7);
  if (offset < 0) return null;
  const begin = minutes(from!.toLowerCase(), to?.toLowerCase().match(/[ap]m$/)?.[0]);
  if (begin === null) return null;
  const end = to ? minutes(to.toLowerCase()) : begin + (duration ? Number(duration) * (/^h/i.test(unit!) ? 60 : 1) : defaultMinutes);
  if (end === null || end <= begin || end > begin + 1440) return null;
  const time = (n: number) => withParts({ kind: "zoned", local: "", zone }, formatDate(today + offset + Math.floor(n / 1440)), n % 1440);
  return { title: title!.trim(), start: time(begin), end: time(end), allDay: false, ...(location && { location }) };
}
