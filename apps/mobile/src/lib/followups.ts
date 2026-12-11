import { aiFeaturesOffered, followupsOffered, type AiOffer } from "@terno/client/ai-offer";
import { laterPresets, laterStart } from "@terno/client/dated";
import { countsLate, followupLine, followupWhen, mayHaveArrived } from "@terno/client/followups";
import { outOfAllInbox, type FollowupRow, type MessageDetail, type RemindPreset, type ThreadSummary } from "@terno/core";
import { t } from "@terno/i18n";

/**
 * Plan 380 §7: follow-ups on the phone, apart from their drawing. A conversation's open ones (the backend's snapshot,
 * `followups.list`, kept by its `followups` event) show in the reader as rows, each in the desktop's words, with Done and
 * Later; the Follow-ups mailbox lists their conversations. Both only where follow-ups are offered (`followupsOffered`)
 * on a mailbox whose AI can run (the phone's gate for every AI place, `aiFeaturesOffered`: a fresh Free mailbox, whose
 * follow-ups setting is on by default, shows none: Astra's review of steps 5 and 6, 9), and never for mail in Trash or
 * Spam (the desktop's rule).
 */

type Conversation = Pick<ThreadSummary, "id" | "accountId" | "inTrash" | "inSpam">;

/** does this conversation show follow-ups: offered for its account, and it isn't in Trash or Spam */
export const followupsIn = (thread: Conversation, offer: AiOffer): boolean => !thread.inTrash && !thread.inSpam && aiFeaturesOffered(offer) && followupsOffered(offer, thread.accountId);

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

/**
 * Later's own moment ("Pick a date…", the desktop's, Astra's review of steps 5 and 6, 14): where the picker starts
 * (tomorrow at 9, the desktop's reminder picker's), and the moment picked as Later takes it: to the minute, and only
 * ahead (null for one that's past, "Pick a time in the future").
 */
export const followupLaterStart = (now = Date.now()): number => laterStart({ before: null, limit: null }, now);

export function followupLaterAt(picked: number, now = Date.now()): number | null {
  const at = Math.floor(picked / 60_000) * 60_000;
  return Number.isFinite(at) && at > now ? at : null;
}

/** Android picks the day, then the time: the two as one moment, in the phone's time zone */
export function dayAtTime(day: Date, time: Date): number {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), time.getHours(), time.getMinutes()).getTime();
}

/** Mailboxes' Follow-ups row shows where follow-ups are on for any account (its list asks the backend by account) */
export const followupsShown = (offer: AiOffer): boolean => aiFeaturesOffered(offer) && (offer.accounts ?? []).some((a) => followupsOffered(offer, a.id));

/**
 * Mailboxes' Follow-ups number: the conversations with something late (the desktop's `countsLate`) among those its list
 * shows (`followups.threads`, by the same accounts), so it never counts one the list leaves out (Astra's review, 10).
 * Nothing until the list is known.
 */
export function lateCount(rows: readonly FollowupRow[] | undefined, listed: readonly Pick<ThreadSummary, "id">[] | undefined): number {
  if (!rows?.length || !listed?.length) return 0;
  const shown = new Set(listed.map((t) => t.id));
  return new Set(rows.filter((r) => countsLate(r) && shown.has(r.threadId)).map((r) => r.threadId)).size;
}

/**
 * `followups.threads`' (and To sort's) question: never an account kept out of all accounts' Inbox (plan 356), as the
 * desktop's lists. With every account kept out (one account, kept out), its own is the Inbox (`firstInbox`): all of them.
 * In a space (plan 382 §6, `scoped`) the accounts are every one of the space's, always named (no list means every
 * account): the space chose them, so the all-accounts Inbox's rule doesn't apply (Astra's review, 11).
 */
export function inboxAccounts(accounts: readonly { id: number; unified?: boolean }[], scoped = false): { accounts?: number[] } {
  if (scoped) return { accounts: accounts.map((a) => a.id) };
  const out = outOfAllInbox(accounts);
  const inside = accounts.filter((a) => !out.includes(a.id)).map((a) => a.id);
  return out.length && inside.length ? { accounts: inside } : {};
}

/** the Follow-ups list's question (`followups.threads`), Mailboxes' number asking the same one */
export const followupsQuestion = (accounts: readonly { id: number; unified?: boolean }[], scoped = false) => ({ onTop: false, ...inboxAccounts(accounts, scoped) });
