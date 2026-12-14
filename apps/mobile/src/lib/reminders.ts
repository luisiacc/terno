import type { RpcLike } from "@terno/client/rpc";
import { reminderWhen } from "@terno/client/when";
import type { AskTaskReminded, Reminder, ReminderKind } from "@terno/core";
import { t } from "@terno/i18n";

/**
 * Plan 448 §4: the phone's reminders, as Ask sets them (the desktop's `announceSet` rules). A reminder a sentence set is
 * said with what it's about (whose too, when not the user's: subjects repeat); one picked in the sheet replaces the
 * conversation's, as the desktop's picker does (Codex 1). Each comes with its Undo, which takes back exactly what was
 * set and puts back what it replaced.
 */
export interface SaidReminder {
  text: string;
  undo: () => Promise<unknown>;
}

/** "I'll remind you tomorrow at 9:00 AM about “Lease”", or with no subject to name, the plain one */
export function reminderSaid(row: Pick<Reminder, "dueAt" | "kind">, about?: { subject: string; from?: string }, now = Date.now()): string {
  const when = reminderWhen(row.dueAt, now);
  const subject = about?.subject.trim();
  // the time first: a phone's snack cuts a long subject, never when (the simulator check)
  if (subject && row.kind !== "noReply") return about?.from ? t("mobile.remind.setAboutFrom", { subject, from: about.from, when }) : t("mobile.remind.setAbout", { subject, when });
  return t(row.kind === "noReply" ? "remind.snack.setNoReply" : "remind.snack.set", { count: 1, when });
}

/** the Undo: the rows set go, the ones they replaced come back, and it says so (nothing on Ask's page shows either) */
const undoOf = (rpc: RpcLike, drop: readonly Reminder[], put: readonly Reminder[], say: (text: string) => void) => async () => {
  await rpc.call("reminders.restore", { drop: [...drop], put: [...put] });
  say(t("remind.snack.undone"));
};

/** Ask set one from a sentence: what to say, with its Undo */
export function remindedSaid(rpc: RpcLike, r: AskTaskReminded, say: (text: string) => void): SaidReminder {
  return { text: reminderSaid(r.reminder, { subject: r.subject, ...(r.from ? { from: r.from } : {}) }), undo: undoOf(rpc, [r.reminder], [], say) };
}

/** The sheet's pick: set (replacing the conversation's), said with its Undo; or why it couldn't be */
export async function setReminder(rpc: RpcLike, threadId: number, dueAt: number, kind: ReminderKind, say: (text: string) => void, now: () => number = Date.now): Promise<({ ok: true } & SaidReminder) | { ok: false; text: string }> {
  // a time gone by would replace the conversation's reminder with one due at once (Codex's code review, 10)
  if (dueAt <= now()) return { ok: false, text: t("remind.past") };
  try {
    const { rows, replaced } = await rpc.call("reminders.set", { threadIds: [threadId], dueAt, kind });
    const row = rows[0];
    if (!row) return { ok: false, text: t("remind.failed") };
    return { ok: true, text: reminderSaid(row), undo: undoOf(rpc, rows, replaced, say) };
  } catch {
    return { ok: false, text: t("remind.failed") };
  }
}
