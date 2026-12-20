// Plan 475 §6.2: the calendar and the mail it came from. "New event from this email" (the palette's, the reader's menu's):
// the title is the subject and the event keeps a link back to the message; no AI. An event's link opens its conversation
// in Mail, where Mail's place is as it was.

import { create } from "zustand";
import { spaceKey, windowAccounts } from "~/lib/spaces";
import type { DatedRow } from "@terno/core";
import { t } from "@terno/i18n";
import { openFromNotice } from "~/lib/notify";
import { snack } from "~/lib/snack";
import { getApp } from "~/state/app";
import { client } from "~/rpc/connection";
import { loadThread, useThreads } from "~/state/threads";
import { datedSpan } from "./items";
import { calendar, newEvent, openInstance, setSurface } from "./state";

export { calendarItemOf } from "./items";

/** The open conversation in Mail can become an event (Calendar on, a conversation open). */
export const canMakeEventFromMail = (): boolean => getApp().settings?.calendarEnabled === true && getApp().selectedId !== null;

interface MailEvent {
  title: string;
  sourceMessageId: number | null;
  accountId: number;
  space: string;
  /** plan 511: the time the email gives, and where they'd meet */
  span?: { startMs: number; endMs: number };
  meetingUrl?: string | null;
  location?: string | null;
}

/** A new event from the open conversation: Calendar shows, the inspector holds it with the subject as its title. */
export const useMailEvent = create<{
  pending: MailEvent | null;
  source?: { messageId: number; threadId: number };
}>(() => ({ pending: null }));

export async function newEventFromMail(id = getApp().selectedId): Promise<void> {
  const space = spaceKey(getApp());
  if (id === null || getApp().settings?.calendarEnabled !== true) return;
  const detail = useThreads.getState().details.get(id) ?? (await loadThread(id));
  if (!detail) return void snack.error(t("calendar.fromMail.gone"));
  const last = detail.messages.at(-1);
  const accountId = last?.accountId ?? detail.thread.accountId;
  if (getApp().settings?.calendarEnabled !== true || spaceKey(getApp()) !== space || windowAccounts()?.includes(accountId) === false) return;
  useMailEvent.setState({
    pending: { title: detail.thread.subject, sourceMessageId: last?.id ?? null, accountId, space },
    source: last ? { messageId: last.id, threadId: id } : undefined,
  });
  setSurface("calendar");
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

/** Plan 511: a time an email arranges, for the user to pick its calendar: the event opens filled in, on its day. */
export function newEventAt(event: Omit<MailEvent, "space">): void {
  if (getApp().settings?.calendarEnabled !== true) return;
  useMailEvent.setState({ pending: { ...event, space: spaceKey(getApp()) }, source: undefined });
  setSurface("calendar");
}

/** Plan 511: the event an email arranged, opened in Calendar on its day. */
export async function openEventFromMail(event: { id: number; startMs: number }): Promise<void> {
  setSurface("calendar");
  calendar.goTo(new Date(event.startMs).setHours(0, 0, 0, 0));
  await openInstance({ eventId: event.id, occurrenceKey: "", recurring: false, startMs: event.startMs });
}

/** An event's email, opened in Mail. */
export function openThreadFromCalendar(threadId: number): void {
  setSurface("mail");
  openFromNotice(threadId);
}
