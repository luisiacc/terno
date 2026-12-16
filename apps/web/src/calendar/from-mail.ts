// Plan 475 §6.2: the calendar and the mail it came from. "New event from this email" (the palette's, the reader's menu's):
// the title is the subject and the event keeps a link back to the message; no AI. An event's link opens its conversation
// in Mail, where Mail's place is as it was.

import type { DatedRow } from "@terno/core";
import { t } from "@terno/i18n";
import { openFromNotice } from "~/lib/notify";
import { snack } from "~/lib/snack";
import { getApp } from "~/state/app";
import { client } from "~/rpc/connection";
import { loadThread, useThreads } from "~/state/threads";
import { datedSpan } from "./items";
import { calendar, newEvent, setSurface } from "./state";

export { calendarItemOf } from "./items";

/** The open conversation in Mail can become an event (Calendar on, a conversation open). */
export const canMakeEventFromMail = (): boolean => getApp().settings?.calendarEnabled === true && getApp().selectedId !== null;

/** A new event from the open conversation: Calendar shows, the inspector holds it with the subject as its title. */
export async function newEventFromMail(): Promise<void> {
  const id = getApp().selectedId;
  if (id === null || getApp().settings?.calendarEnabled !== true) return;
  const detail = useThreads.getState().details.get(id) ?? (await loadThread(id));
  if (!detail) return void snack.error(t("calendar.fromMail.gone"));
  const last = detail.messages.at(-1);
  setSurface("calendar");
  await newEvent(undefined, { title: detail.thread.subject, sourceMessageId: last?.id ?? null });
}

/**
 * Plan 475 §6.2, "Add to calendar" on a dated What matters item: Calendar shows its day, and the inspector holds a new event
 * with the item's words as its title, at its time or on its day, linked to the email it came from. Nothing is saved until
 * the user keeps it, as with any new event.
 */
export async function addItemToCalendar(threadId: number, itemId: number): Promise<void> {
  if (getApp().settings?.calendarEnabled !== true) return;
  let row: DatedRow | undefined;
  try {
    row = (await client.call("dated.ofThread", { threadId })).rows.find((r) => r.id === itemId);
  } catch {
    // said below
  }
  const span = row?.dated ? datedSpan(row) : null;
  if (!row || !span) return void snack.error(t("calendar.fromItem.gone"));
  setSurface("calendar");
  // its day, once the inspector holds it (an edit still open, waiting on a question, stays where it is)
  if (await newEvent(span, { title: row.text, sourceMessageId: row.messageId })) calendar.goTo(new Date(span.startMs).setHours(0, 0, 0, 0));
}

/** An event's email, opened in Mail. */
export function openThreadFromCalendar(threadId: number): void {
  setSurface("mail");
  openFromNotice(threadId);
}
