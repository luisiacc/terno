import type { RpcLike } from "@terno/client/rpc";
import { sendLaterChoices } from "@terno/client/send-later";
import { dayDate, reminderShort, reminderTime, reminderWhen } from "@terno/client/when";
import type { Draft, ScheduledInfo, ScheduledSnapshot } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import type { MenuEntry } from "../ui/menu-store";

/**
 * Plan 449 §4: this phone's own scheduled sends, as Drafts and the reader show them, and what's done to one: a new time
 * (with an Undo fenced to the time it set), Send now, Don't send if they reply, and taking it back to edit (Undo of a
 * schedule too). Plain TS over the RPC, tested under Node.
 */

/** soonest first, the Mail scope's (`ids` null: every account) */
export const ownSoonest = (snapshot: ScheduledSnapshot | undefined, ids: readonly number[] | null): ScheduledInfo[] =>
  (snapshot?.items ?? []).filter((s) => ids === null || ids.includes(s.accountId)).sort((a, b) => a.sendAt - b.sendAt);

/** to whom, as the drafts' rows say it */
export const recipientsOf = (s: Pick<ScheduledInfo, "to">): string => s.to.map((a) => a.name || a.email).join(", ");

/** when it goes, short (the row's), with its condition (Codex 12: the desktop's strip says "if no reply") */
export const scheduledWhen = (s: Pick<ScheduledInfo, "sendAt" | "unlessReply">, now = Date.now()): string =>
  s.unlessReply ? `${reminderShort(s.sendAt, now)} · ${t("sendLater.unlessReplyStrip")}` : reminderShort(s.sendAt, now);

/**
 * The one quiet line under a row, when something is true of it beyond its time: what's wrong first (unsure, then a try
 * that failed), then what's under way (cancelling, the new time not out yet, the reply check), then where it sends from.
 */
export function scheduledNote(s: ScheduledInfo, now = Date.now()): { text: string; danger: boolean } | null {
  if (s.unsure) return { text: t("sendLater.unsure"), danger: true };
  if (s.cancelling) return { text: t("sendLater.cancelling"), danger: false };
  if (s.error) return { text: t("sendLater.retrying", { error: s.error, when: reminderWhen(s.retryAt ?? s.sendAt, now) }), danger: true };
  if (s.publishing) return { text: t("mobile.sendLater.publishing"), danger: false };
  if (s.checking) return { text: t("sendLater.checking"), danger: false };
  if (s.here) return { text: t("sendLater.here"), danger: false };
  return null;
}

/** what VoiceOver reads for the row: to whom and when, with its condition, the subject, and its line */
export function scheduledLabel(s: ScheduledInfo, now = Date.now()): string {
  const when = reminderWhen(s.sendAt, now);
  const recipients = recipientsOf(s) || t("compose.strip.none");
  const note = scheduledNote(s, now);
  return [t(s.unlessReply ? "sendLater.itemUnlessReply" : "sendLater.item", { recipients, when }), s.subject || t("common.noSubject"), ...(note ? [note.text] : [])].join(", ");
}

/** the menu's title: when it sends, whole */
export const scheduledTitle = (s: Pick<ScheduledInfo, "sendAt" | "unlessReply">, now = Date.now()): string =>
  t(s.unlessReply ? "sendLater.currentUnlessReply" : "sendLater.current", { when: reminderWhen(s.sendAt, now) });

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const codeOf = (error: unknown): string | undefined => (error as { code?: string } | null)?.code;

/**
 * Taking a scheduled send back to a draft: Undo of a schedule, and Edit message (Codex 4: one flow). `reopen` gets the
 * draft as stored now, after the cancel is done, and says whether it opened it (the user may have moved on).
 * - `pending`: a shared send cancelled while Terno can't be reached: it won't be sent, and the draft comes back later
 * - `tooLate`: it had gone (or was given back) already
 * - `refused`: another device has it (claimed, sent, may have sent): the backend's words
 * - `kept`: unscheduled, in Drafts (it couldn't be read back now, or `reopen` declined)
 */
export type TakeBack = { kind: "reopened" | "kept" | "pending" | "tooLate" } | { kind: "refused"; message: string };

export async function takeBackScheduled(rpc: RpcLike, draftId: number, reopen: (draft: Draft) => Promise<boolean>): Promise<TakeBack> {
  const cancelled = await oneAtATime(draftId, async (): Promise<boolean | TakeBack> => {
    try {
      return (await rpc.call("scheduled.cancel", { draftId })).pending === true;
    } catch (error) {
      if (codeOf(error) === "NOT_FOUND") return { kind: "tooLate" };
      return { kind: "refused", message: messageOf(error) };
    }
  });
  if (typeof cancelled !== "boolean") return cancelled;
  const pending = cancelled;
  if (pending) return { kind: "pending" };
  let draft: Draft | undefined;
  try {
    draft = (await rpc.call("drafts.list", {})).find((d) => d.id === draftId);
  } catch {
    return { kind: "kept" };
  }
  if (!draft) return { kind: "kept" };
  return (await reopen(draft).catch(() => false)) ? { kind: "reopened" } : { kind: "kept" };
}

/** what a take-back says once it's done (null: nothing to say, the draft is open) */
export function takeBackText(r: TakeBack): { text: string; error?: true } | null {
  switch (r.kind) {
    case "reopened":
      return null;
    case "kept":
      return { text: t("mobile.sendLater.inDrafts") };
    case "pending":
      return { text: t("sendLater.cancelling") };
    case "tooLate":
      return { text: t("errors.scheduledGone"), error: true };
    case "refused":
      return { text: r.message, error: true };
  }
}

/**
 * Every change to one scheduled send, one at a time, whatever it is (Codex review 2, 7): a new time, Send now, its
 * condition, an Undo, Edit message's cancel. A change asked while another is under way waits for it, so none is fenced
 * out by the one before it, and an Undo's look at the time and its restore are never split by another change from here.
 */
const changing = new Map<number, Promise<unknown>>();
function oneAtATime<T>(draftId: number, fn: () => Promise<T>): Promise<T> {
  const before = changing.get(draftId) ?? Promise.resolve();
  const mine = before.catch(() => {}).then(fn);
  changing.set(draftId, mine);
  void mine
    .catch(() => {})
    .finally(() => {
      if (changing.get(draftId) === mine) changing.delete(draftId);
    });
  return mine;
}

/**
 * The send as it is now (Codex review 6: a menu's entries were drawn from what it was when it opened): gone, or being
 * cancelled, says why nothing more is done to it.
 */
export async function currentScheduled(rpc: RpcLike, draftId: number): Promise<{ ok: true; s: ScheduledInfo } | { ok: false; text: string; error: boolean }> {
  let items: ScheduledInfo[];
  try {
    items = (await rpc.call("scheduled.list", {})).items;
  } catch {
    return { ok: false, text: t("sendLater.rescheduleFailed"), error: true };
  }
  const s = items.find((x) => x.draftId === draftId);
  if (!s) return { ok: false, text: t("errors.scheduledGone"), error: true };
  if (s.cancelling) return { ok: false, text: t("sendLater.cancelling"), error: false };
  return { ok: true, s };
}

/**
 * A new time for a scheduled send, checked against the clock first (Codex 2) and against the send as it is now. Its Undo
 * puts back the time it had then, only while the send is still at the time this change set and that one is still ahead
 * (Codex 6); otherwise it says why and changes nothing.
 */
export function rescheduleScheduled(rpc: RpcLike, draftId: number, at: number, now: () => number = Date.now): Promise<{ ok: true; undo: () => Promise<void> } | { ok: false; message: string }> {
  return oneAtATime(draftId, async () => {
    if (at <= now()) return { ok: false as const, message: t("remind.past") };
    const was = await currentScheduled(rpc, draftId);
    if (!was.ok) return { ok: false as const, message: was.text };
    const old = was.s.sendAt;
    try {
      await rpc.call("scheduled.reschedule", { draftId, sendAt: at });
    } catch (error) {
      return { ok: false as const, message: codeOf(error) === "NOT_FOUND" ? t("errors.scheduledGone") : t("sendLater.rescheduleFailed") };
    }
    const undo = () =>
      oneAtATime(draftId, async () => {
        const still = (await rpc.call("scheduled.list", {})).items.find((x) => x.draftId === draftId);
        if (!still || still.sendAt !== at || still.cancelling) throw new Error(t("mobile.sendLater.undoMoved"));
        if (old <= now()) throw new Error(t("mobile.sendLater.undoPast"));
        await rpc.call("scheduled.reschedule", { draftId, sendAt: old });
      });
    return { ok: true as const, undo };
  });
}

/** Send now on a scheduled send: now, on the clock (Codex 6), never `now` on an ordinary change; null once it's asked */
export function sendScheduledNow(rpc: RpcLike, draftId: number, now: () => number = Date.now): Promise<string | null> {
  return oneAtATime(draftId, async () => {
    const was = await currentScheduled(rpc, draftId);
    if (!was.ok) return was.text;
    try {
      await rpc.call("scheduled.reschedule", { draftId, sendAt: now(), now: true });
      return null;
    } catch (error) {
      return codeOf(error) === "NOT_FOUND" ? t("errors.scheduledGone") : t("sendLater.rescheduleFailed");
    }
  });
}

/**
 * Don't send if they reply, on a scheduled send (Codex 11, as the desktop's): on a refusal, nothing changed and the
 * backend's why. Resolves to the error's words, or null once it's done.
 */
export function setScheduledUnlessReply(rpc: RpcLike, draftId: number, on: boolean): Promise<string | null> {
  return oneAtATime(draftId, async () => {
    try {
      await rpc.call("scheduled.unlessReply", { draftId, on });
      return null;
    } catch (error) {
      return codeOf(error) === "BAD_REQUEST" ? messageOf(error) : t("sendLater.unlessReplyFailed");
    }
  });
}

/** Tomorrow's row's words: "Tomorrow at 8:00 AM", its day under it */
export const tomorrowWords = (at: number, now = Date.now()) => ({ label: t("sendLater.tomorrow", { time: reminderTime(at) }), subtitle: dayDate(at, now) });

/** a reply that can wait for an answer, as far as a scheduled send shows (the backend refuses, with why, otherwise) */
export const scheduledReply = (s: Pick<ScheduledInfo, "mode" | "threadId">): boolean => (s.mode === "reply" || s.mode === "replyAll") && s.threadId !== null;

/** what a menu opened for a send says, changed or not */
export function scheduledEntries(s: ScheduledInfo, now: number, acts: { sendNow: () => void; at: (at: number) => void; pick: () => void; edit: () => void }): MenuEntry[] {
  if (s.cancelling) return [];
  const choices = sendLaterChoices(now, { current: s.sendAt });
  const tomorrow = tomorrowWords(choices.tomorrow, now);
  return [
    { key: "now", label: t("sendLater.now"), icon: "send", onPress: acts.sendNow },
    { key: "tomorrow", label: tomorrow.label, subtitle: tomorrow.subtitle, icon: "tomorrow", onPress: () => acts.at(choices.tomorrow) },
    // iOS's picker is a sheet of its own, opened once this one has gone; Android's dialogs, likewise
    { key: "pick", label: t("dated.pickDate"), icon: "calendar", onPress: acts.pick, after: true },
    { key: "edit", label: t("sendLater.edit"), icon: "pen", onPress: acts.edit, after: true },
  ];
}

/** the send in the latest snapshot; before one is read, the send as it was opened; null once it's gone */
export const live = (data: ScheduledSnapshot | undefined, shown: ScheduledInfo): ScheduledInfo | null => (data ? (data.items.find((x) => x.draftId === shown.draftId) ?? null) : shown);

/** the drafts a snapshot holds back (scheduled, or back from a failed send): a cancel says no `drafts`, so a list of drafts reads again when they change (Codex 7) */
export const heldBackKey = (snapshot: ScheduledSnapshot | undefined): string =>
  [...(snapshot?.items ?? []).map((s) => `s${s.draftId}`), ...(snapshot?.failed ?? []).map((f) => `f${f.draftId}`)].sort().join();
