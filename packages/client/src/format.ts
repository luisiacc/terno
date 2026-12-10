import { CATEGORY_COLORS, dateStyle, fullDateFormat, type CategoryColor, type DateStyle } from "@terno/core";
import { formatNumber, getLocale, t, type LocaleId } from "@terno/i18n";

interface Formats {
  style: DateStyle;
  time: Intl.DateTimeFormat;
  day: Intl.DateTimeFormat;
  year: Intl.DateTimeFormat;
  full: Intl.DateTimeFormat;
  weekday: Intl.DateTimeFormat;
}
const cache = new Map<LocaleId, Formats>();

function formats(): Formats {
  const id = getLocale();
  let f = cache.get(id);
  if (!f) {
    const style = dateStyle(id);
    f = {
      style,
      time: new Intl.DateTimeFormat(style.tag, style.time),
      day: new Intl.DateTimeFormat(style.tag, { day: "numeric", month: "short" }),
      year: new Intl.DateTimeFormat(style.tag, { day: "numeric", month: "short", year: "numeric" }),
      full: fullDateFormat(id),
      weekday: new Intl.DateTimeFormat(style.tag, { weekday: "long" }),
    };
    cache.set(id, f);
  }
  return f;
}

interface DayBounds {
  todayStart: number;
  tomorrowStart: number;
  yesterdayStart: number;
  yearStart: number;
  nextYearStart: number;
  tzOffset: number;
}
let cachedBounds: DayBounds | null = null;

/** Cached local calendar boundaries for `now` (DST, timezone change, and Jan-1 safe): avoids allocating Date + toDateString on every row/message (plan 360). */
function dayBounds(now: number): DayBounds {
  const n = new Date(now);
  const tzOffset = n.getTimezoneOffset();
  if (cachedBounds && cachedBounds.tzOffset === tzOffset && now >= cachedBounds.todayStart && now < cachedBounds.tomorrowStart) return cachedBounds;
  const y = n.getFullYear(), m = n.getMonth(), d = n.getDate();
  cachedBounds = {
    todayStart: new Date(y, m, d).getTime(),
    tomorrowStart: new Date(y, m, d + 1).getTime(),
    yesterdayStart: new Date(y, m, d - 1).getTime(),
    yearStart: new Date(y, 0, 1).getTime(),
    nextYearStart: new Date(y + 1, 0, 1).getTime(),
    tzOffset,
  };
  return cachedBounds;
}

/** Compact list date: the time today, "Yesterday" (English), "Oct 22" this year, "Oct 22, 2024" before. */
export function listDate(ms: number, now = Date.now()): string {
  const f = formats();
  const b = dayBounds(now);
  if (ms >= b.todayStart && ms < b.tomorrowStart) return f.time.format(ms);
  if (f.style.yesterday && ms >= b.yesterdayStart && ms < b.todayStart) return t("date.yesterday");
  const out = (ms >= b.yearStart && ms < b.nextYearStart ? f.day : f.year).format(ms);
  return f.style.stripPeriod ? out.replace(".", "") : out;
}

/** A day as a date, never a time: "Nov 12" this year, "Nov 12, 2024" before (plan 282: when a rule was made). */
export function dayDate(ms: number, now = Date.now()): string {
  const f = formats();
  const b = dayBounds(now);
  const out = (ms >= b.yearStart && ms < b.nextYearStart ? f.day : f.year).format(ms);
  return f.style.stripPeriod ? out.replace(".", "") : out;
}

/** The day of the week ("Monday"), capitalized as a heading */
export function weekdayName(ms: number): string {
  const name = formats().weekday.format(ms);
  return name.charAt(0).toLocaleUpperCase() + name.slice(1);
}

/**
 * Plan 279: a calendar day, never a time: "today", "yesterday" (in every language: the caller words them), else the day
 * as `dayDate` writes it.
 */
export function calendarDay(ms: number, now = Date.now()): { day: "today" | "yesterday" } | { date: string } {
  const b = dayBounds(now);
  if (ms >= b.todayStart && ms < b.tomorrowStart) return { day: "today" };
  if (ms >= b.yesterdayStart && ms < b.todayStart) return { day: "yesterday" };
  return { date: dayDate(ms, now) };
}

/** A message's own date: the list's, with the time added on an earlier day, so a conversation's messages can be told apart and put in order. */
export function messageDate(ms: number, now = Date.now()): string {
  const f = formats();
  const b = dayBounds(now);
  if (ms >= b.todayStart && ms < b.tomorrowStart) return f.time.format(ms);
  return `${listDate(ms, now)}, ${f.time.format(ms)}`;
}

/** What messageDate adds to listDate (", 3:41 PM"), so a tight row can give it up first. */
export function messageTime(ms: number, now = Date.now()): string {
  const b = dayBounds(now);
  if (ms >= b.todayStart && ms < b.tomorrowStart) return "";
  return `, ${formats().time.format(ms)}`;
}

export function fullDate(ms: number): string {
  return formats().full.format(ms);
}

export function initials(name: string): string {
  // (plan 281: "Ana Muñoz (Orbita Labs)" is Ana Muñoz: a company in parentheses isn't part of the name)
  const bare = name.replace(/\s*\([^)]*\)\s*/g, " ").trim();
  const parts = (bare || name).replace(/[<>"()]/g, "").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1]![0] : "")).toUpperCase();
}

/** an avatar's tint: the category colors (plan 194: none of them blue, as unread is in most palettes) */
const AVATAR = CATEGORY_COLORS;
export function avatarColor(seed: string): CategoryColor {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return AVATAR[Math.abs(h) % AVATAR.length]!;
}

const VIEW_KEYS = { inbox: "view.inbox", starred: "view.starred", sent: "view.sent", archive: "view.archive", spam: "view.spam", trash: "view.trash", all: "view.all" } as const;

/** A mailbox's name ("Inbox", "Entrada"); an unknown view shows its id. */
export function viewLabel(view: string): string {
  return Object.hasOwn(VIEW_KEYS, view) ? t(VIEW_KEYS[view as keyof typeof VIEW_KEYS]) : view;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${formatNumber(n)} B`;
  if (n < 1024 * 1024) return `${formatNumber(Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${formatNumber(n / 1024 / 1024, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;
  return `${formatNumber(n / 1024 / 1024 / 1024, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} GB`;
}
