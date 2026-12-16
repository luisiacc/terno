// Plan 475 §6.2: which What matters items can become events, and where each goes in the calendar. Pure, for the menus,
// the palette and their tests.

import type { TodayTask } from "@terno/client/dated";
import { localDay, type DatedRow } from "@terno/core";
import type { ReaderItem } from "~/lib/reader-items";

/**
 * The dated item a reader line (else a feed row's task) is, when it has a day: what "Add to calendar" offers (an ask, an alert
 * that named no day, a promise or a conversation waiting on you: none).
 */
export function calendarItemOf(o: { task?: TodayTask | null; item?: ReaderItem | null }): number | null {
  // a reader line in hand is what the palette acts on, never the feed's row behind it (Astra's review #2)
  if (o.item) return o.item.source === "dated" && o.item.open && o.item.row.dated ? o.item.row.id : null;
  if (o.task?.kind === "dated") return o.task.item.dated ? o.task.item.id : null;
  return null;
}

/**
 * Plan 475 §6.2: where a dated item goes in the calendar. A time the mail gave: an hour from it; a day alone: that whole
 * day, as the user's own date.
 */
export function datedSpan(row: Pick<DatedRow, "dueDay" | "dueAt" | "timed">): { startMs: number; endMs: number; allDay: boolean } | null {
  if (row.timed) return { startMs: row.dueAt, endMs: row.dueAt + 3_600_000, allDay: false };
  const day = localDay(row.dueDay);
  if (!day) return null;
  const next = new Date(day);
  next.setDate(next.getDate() + 1);
  return { startMs: day.getTime(), endMs: next.getTime(), allDay: true };
}

