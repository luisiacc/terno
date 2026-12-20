// Plan 511: the scheduling lines of the conversations open in this window, on the shared engine (`@terno/client/scheduling`),
// and the replies its presses open: in the conversation, with words ready to edit, never over the user's own and never sent.

import { conversationInvitationKey } from "@terno/client/invitations";
import { anotherText, NO_SCHEDULING, scheduling, spanIn, yesText, type SchedulingState } from "@terno/client/scheduling";
import { parseAddressList, type MessageDetail, type SchedulingView, type TimeOption } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect } from "react";
import { create } from "zustand";
import { controllerFor } from "~/components/composer/controller";
import { composeLanding } from "~/lib/compose";
import { editDraft, materialize, type LocalDraft } from "~/lib/drafts";
import { registerUndo, snack } from "~/lib/snack";
import { spaceKey, windowAccounts } from "~/lib/spaces";
import { client } from "~/rpc/connection";
import { useApp } from "~/state/app";
import { askTimes } from "./find-time";
import { newEventAt } from "./from-mail";
import { weekStart } from "./state";

export const useScheduling = create<SchedulingState>(() => NO_SCHEDULING);

const engine = scheduling({
  rpc: client,
  onAttach: (listener) => client.onAttach(listener),
  state: { get: () => useScheduling.getState(), set: (next) => useScheduling.setState(next, true) },
  zone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
  weekStartsOn: () => (weekStart() === 0 ? 0 : 1),
  scope: () => windowAccounts(),
  said: (text, undo) => snack(text, { action: { label: t("common.undo"), undo: registerUndo(undo) } }),
  error: (text) => snack.error(text),
  pick: newEventAt,
});

/** What would make the conversation's line differ: its messages, their text and places. Null: a calendar's own invitation is here, which says it better. */
function schedulingKey(messages: readonly MessageDetail[]): string | null {
  if (conversationInvitationKey(messages) !== null) return null;
  return messages.map((m) => `${m.id}${m.bodyState}${m.isTrash ? "t" : ""}${m.isSpam ? "s" : ""}`).join();
}

/** A conversation read for what it arranges while it shows; returns the message its line sits on. */
export function useSchedulingRead(threadId: number, messages: readonly MessageDetail[]): number | null {
  const on = useApp((s) => s.settings?.calendarEnabled === true);
  const space = useApp((s) => (on ? spaceKey(s) : null));
  const key = on ? schedulingKey(messages) : null;
  useEffect(() => (key === null ? undefined : engine.watch(threadId)), [threadId, key, space]);
  const at = useScheduling((s) => s.byThread.get(threadId)?.view.messageId ?? null);
  return key === null ? null : at;
}

export const addTime = (threadId: number, option: TimeOption) => engine.add(threadId, option);
export const updateTime = (threadId: number, option: TimeOption) => engine.update(threadId, option);
export const removeTime = (threadId: number) => engine.remove(threadId);

/** what a press last wrote in a draft: still there untouched, the next press's words take its place */
let wrote: { key: string; words: string } | null = null;

/** it's a reply, and it goes to who asked: never a forward, or a pinned draft to someone else (Astra's review) */
const answers = (d: LocalDraft, { person }: SchedulingView) =>
  d.mode !== "forward" && (person === null || [d.toText, d.ccText, d.bccText].flatMap(parseAddressList).some((a) => a.email.toLowerCase() === person.email.toLowerCase()));

/** The conversation's reply (the draft it has, when it has one), to the message that asked; `words` when nothing's written yet. */
async function replyWith(view: SchedulingView, words: string | null): Promise<string | null> {
  const landing = await composeLanding("reply", view.threadId, 0, undefined, undefined, {
    sourceId: view.messageId,
    onLanded: ({ key }) => {
      const d = materialize(key);
      const body = d?.bodyText.trim();
      if (!words || !d || !answers(d, view) || d.sending || d.recovery || (body && !(wrote?.key === key && wrote.words === body))) return;
      if (editDraft(key, { bodyText: words, bodyHtml: "" })) wrote = { key, words };
    },
  });
  if (landing.kind === "none") return null;
  const landed = materialize(landing.key);
  if (!landed || !answers(landed, view)) {
    snack.error(t("scheduling.otherDraft"));
    return null;
  }
  if (words) controllerFor(landing.key)?.focus("last");
  return landing.key;
}

export async function replyYes(view: SchedulingView, option: { startMs: number; zone: string | null }): Promise<void> {
  await replyWith(view, await yesText(view, option));
}

/** The reply, with Find a time open in it on the day they asked for. */
export async function suggestTimes(view: SchedulingView, option: TimeOption): Promise<void> {
  const [key, intro] = await Promise.all([replyWith(view, null), anotherText(view)]);
  const span = spanIn(view, option);
  // any time of an afternoon: the length is the user's to say
  if (key) askTimes({ draftKey: key, startMs: option.startMs, endMs: span.endMs, minutes: option.window ? 30 : Math.round((span.endMs - span.startMs) / 60_000), intro, language: view.language });
}
