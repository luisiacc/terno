// Plan 475 §6.2: the calendar and the mail it came from. "New event from this email" (the palette's, the reader's menu's):
// the title is the subject and the event keeps a link back to the message; no AI. An event's link opens its conversation
// in Mail, where Mail's place is as it was.

import { t } from "@terno/i18n";
import { openFromNotice } from "~/lib/notify";
import { snack } from "~/lib/snack";
import { getApp } from "~/state/app";
import { loadThread, useThreads } from "~/state/threads";
import { newEvent, setSurface, useEditing } from "./state";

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
  await newEvent();
  useEditing.setState((s) => (s.editing ? { editing: { ...s.editing, draft: { ...s.editing.draft, title: detail.thread.subject, sourceMessageId: last?.id ?? null } } } : s));
}

/** An event's email, opened in Mail. */
export function openThreadFromCalendar(threadId: number): void {
  setSurface("mail");
  openFromNotice(threadId);
}
