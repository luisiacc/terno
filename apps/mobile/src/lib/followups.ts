import { followupsOffered, type AiOffer } from "@terno/client/ai-offer";
import { laterPresets } from "@terno/client/dated";
import { followupLine, followupWhen, mayHaveArrived } from "@terno/client/followups";
import { outOfAllInbox, type FollowupRow, type MessageDetail, type RemindPreset, type ThreadSummary } from "@terno/core";
import { t } from "@terno/i18n";

/**
 * Plan 380 §7: follow-ups on the phone, apart from their drawing. A conversation's open ones (the backend's snapshot,
 * `followups.list`, kept by its `followups` event) show in the reader as rows, each in the desktop's words, with Done and
 * Later; the Follow-ups mailbox lists their conversations. Both only where follow-ups are offered (`followupsOffered`),
 * and never for mail in Trash or Spam (the desktop's rule).
 */

type Conversation = Pick<ThreadSummary, "id" | "accountId" | "inTrash" | "inSpam">;

/** does this conversation show follow-ups: offered for its account, and it isn't in Trash or Spam */
export const followupsIn = (thread: Conversation, offer: AiOffer): boolean => !thread.inTrash && !thread.inSpam && followupsOffered(offer, thread.accountId);

/** the open ones of one conversation, the most pressing first (due before open, then by when they come back) */
export function threadFollowups(rows: readonly FollowupRow[] | undefined, thread: Conversation, offer: AiOffer): FollowupRow[] {
  if (!rows?.length || !followupsIn(thread, offer)) return [];
  return rows
    .filter((r) => r.threadId === thread.id && (r.state === "open" || r.state === "due"))
    .sort((a, b) => (a.state === b.state ? a.dueAt - b.dueAt : a.state === "due" ? -1 : 1));
}

/** What a row says: the fact, then when it comes back (none for a promise with no day) */
export function followupWords(row: FollowupRow, messages: readonly Pick<MessageDetail, "id" | "date" | "from">[], now = Date.now()): { line: string; when: string | null } {
  // a promise of theirs that may have been kept asks first (plan 280 §6), as the desktop's card does
  const arrived = mayHaveArrived(row, messages);
  const name = row.personName?.split(/\s+/)[0] || row.personEmail?.split("@")[0] || t("followup.someone");
  const line = arrived === "wrote" ? t("followup.theirsWroteSince", { name }) : arrived === "notice" ? t("followup.theirsMayHaveArrived") : followupLine(row, now);
  return { line, when: followupWhen(row, now) };
}

/** Later's choices: any moment ahead, as the desktop's card offers */
export const followupLater = (now = Date.now()): RemindPreset[] => laterPresets({ before: null, limit: null }, now);

/** Mailboxes' Follow-ups row shows where follow-ups are on for any account (its list asks the backend by account) */
export const followupsShown = (offer: AiOffer): boolean => (offer.accounts ?? []).some((a) => followupsOffered(offer, a.id));

/**
 * `followups.threads`' (and To sort's) question: never an account kept out of all accounts' Inbox (plan 356), as the
 * desktop's lists. With every account kept out (one account, kept out), its own is the Inbox (`firstInbox`): all of them.
 */
export function inboxAccounts(accounts: readonly { id: number; unified?: boolean }[]): { accounts?: number[] } {
  const out = outOfAllInbox(accounts);
  const inside = accounts.filter((a) => !out.includes(a.id)).map((a) => a.id);
  return out.length && inside.length ? { accounts: inside } : {};
}
