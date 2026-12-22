// Plan 511: the scheduling lines of the conversations open in this window, on the shared engine (`@terno/client/scheduling`),
// and the replies its presses open: in the conversation, with words ready to edit, never over the user's own and never sent.

import { conversationInvitationKey } from "@terno/client/invitations";
import { anotherText, NO_SCHEDULING, scheduling, schedulingLine, spanIn, yesText, type CheckedTime, type SchedulingState } from "@terno/client/scheduling";
import { parseAddressList, type MessageDetail, type SchedulingView, type TimeOption } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect, useRef } from "react";
import { create } from "zustand";
import { controllerFor } from "~/components/composer/controller";
import { composeLanding } from "~/lib/compose";
import { editDraft, materialize, type LocalDraft } from "~/lib/drafts";
import { focusReader } from "~/lib/pane-focus";
import { registerUndo, snack } from "~/lib/snack";
import { spaceKey, windowAccounts } from "~/lib/spaces";
import { client } from "~/rpc/connection";
import { schedulingAiOffered, schedulingArrivalsOffered } from "~/lib/ai";
import { getApp, useApp } from "~/state/app";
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
  // its Undo brings the line back where the keyboard was
  said: (text, undo) => snack(text, { action: { label: t("common.undo"), undo: registerUndo(async () => (focusLanding.again(), await undo())) } }),
  error: (text) => snack.error(text),
  pick: newEventAt,
  ai: (accountId) => schedulingAiOffered(getApp(), accountId),
});

/**
 * Where the keyboard goes once a press, or its Undo, has changed the line: the line's next button, or the conversation when
 * there's no line any more. Only for a moment after it, and only when focus fell out of the page.
 */
export const focusLanding = (() => {
  let at: { threadId: number; until: number; parked: Element | null } | null = null;
  const LAND_MS = 3_000;
  return {
    want: (threadId: number) => void (at = { threadId, until: Date.now() + LAND_MS, parked: null }),
    again: () => void (at = at && { ...at, until: Date.now() + LAND_MS }),
    /** focus is nowhere, or where this put it while the line was gone */
    wanted: (threadId: number) => at !== null && at.threadId === threadId && Date.now() < at.until && (document.activeElement === document.body || document.activeElement === at.parked),
    /** the line is gone: the conversation holds the keyboard's place */
    park(threadId: number) {
      if (!this.wanted(threadId) || !focusReader()) return;
      at!.parked = document.activeElement;
    },
  };
})();

/** What would make the conversation's line differ: its messages, their text and places. Null: a calendar's own invitation is here, which says it better. */
function schedulingKey(messages: readonly MessageDetail[]): string | null {
  if (conversationInvitationKey(messages) !== null) return null;
  return messages.map((m) => `${m.id}${m.bodyState}${m.isTrash ? "t" : ""}${m.isSpam ? "s" : ""}`).join();
}

/**
 * The AI is reading it, which takes a few seconds: "reply" under a line that shows, "first" before there's one (plan 523),
 * whose place is the message's header, since what's read may find nothing.
 */
export const useSchedulingWait = (threadId: number): "reply" | "first" | null =>
  useScheduling((s) => {
    if (s.reading.get(threadId) !== "ai") return null;
    const shown = s.byThread.get(threadId);
    return shown && schedulingLine(shown) ? "reply" : "first";
  });

/** A conversation read for what it arranges while it shows; returns the message its line sits on. */
export function useSchedulingRead(threadId: number, messages: readonly MessageDetail[]): number | null {
  const on = useApp((s) => s.settings?.calendarEnabled === true);
  const space = useApp((s) => (on ? spaceKey(s) : null));
  const key = on ? schedulingKey(messages) : null;
  useEffect(() => (key === null ? undefined : engine.watch(threadId, key)), [threadId, key, space]);
  // AI turned off while it shows (the account's switch, or hidden: plan 505): what it read goes, for what the rules say
  const ai = useApp((s) => on && messages.some((m) => schedulingAiOffered(s, m.accountId)));
  const had = useRef(ai);
  useEffect(() => {
    if (had.current && !ai) engine.refresh();
    had.current = ai;
  }, [ai]);
  const at = useScheduling((s) => s.byThread.get(threadId)?.view.messageId ?? null);
  return key === null ? null : at;
}

/** Plan 519: this window reads live mail early while Calendar and its AI are on, so a line is there when it's opened. */
export function useSchedulingArrivals(): void {
  const on = useApp((s) => s.settings?.calendarEnabled === true && schedulingArrivalsOffered(s));
  useEffect(() => (on ? engine.follow() : undefined), [on]);
}

export const addTime = (threadId: number, seen: SchedulingView, option: TimeOption, checked?: CheckedTime) => engine.add(threadId, seen, option, checked);
export const updateTime = (threadId: number, seen: SchedulingView, option: TimeOption, checked?: CheckedTime) => engine.update(threadId, seen, option, checked);
export const removeTime = async (threadId: number, seen: SchedulingView) => {
  await engine.remove(threadId, seen);
  // a line that's gone takes its place in the page with it
  if (!useScheduling.getState().byThread.has(threadId)) focusLanding.park(threadId);
};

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
