/**
 * Plan 419: the phone's Inbox pills (Inbox, Newsletters, Promotions, All) as the store reads them. The backend resolves,
 * once a read, what the store can't know: the accounts a tab without `accountId` covers (those in scope that have the tab
 * and separate tabs; all accounts' leave out plan 238's kept-out ones, a space names its own) and the senders out of
 * Newsletters at read (not a newsletter, and What matters' shown senders: revision 6, so a change moves them at once).
 */
import { accountScope, addressKey, hasTab, inAccountScope, inAllInbox, scopeParams, separatesTabs, type AccountScope, type InboxPart, type InboxPartsResult, type Tab } from "@terno/core";
import type { InboxPartScope } from "@terno/store";
import { checkTab } from "./scope";
import type { BackendCore } from "./core";

interface Where {
  accountId?: number;
  accounts?: readonly number[];
  tab?: Tab;
  part?: InboxPart;
}

/** The accounts a tab covers in a scope: those in it (all accounts' leave plan 238's out) with the tab, separating tabs. */
async function tabAccounts(b: BackendCore, scope: AccountScope, tab: Tab): Promise<number[]> {
  if (scope.kind === "none") return [];
  return (await b.store.accounts.list())
    .filter((a) => (scope.kind === "all" ? inAllInbox(a) : inAccountScope(scope, a.id)) && hasTab(a.kind, tab) && separatesTabs(a))
    .map((a) => a.id);
}

/** The senders out of Newsletters, as `addressKey`s: bounded by the not-a-newsletter list's cap and the shown senders'. */
async function notNewsletterKeys(b: BackendCore): Promise<string[]> {
  const [not, shown] = await Promise.all([b.today.notNewsletterList.read(), b.store.today.shown.list()]);
  return [...new Set([...not.map((e) => addressKey(e.email)), ...shown.map((s) => s.key)])];
}

/**
 * Plan 440: a conversation of one message the phone reads as a newsletter (its Byline look): its newsletter fact holds and
 * its sender isn't kept out of Newsletters (Not a newsletter, What matters' shown senders: the person's own say). What it
 * is, not where it is: archived, starred or in Gmail's Social tab, it's the same issue (Codex's critique, 2: a tab
 * changes with an archive). Of several messages it's a conversation, and nothing is read.
 * Plan 561: takes the thread's stored `newsletterFrom` from `threads.get` instead of re-querying `threads` and `messages`.
 */
export async function readsAsNewsletter(b: BackendCore, newsletterFrom: string | null, messages: number): Promise<boolean> {
  if (messages !== 1 || newsletterFrom === null) return false;
  return !(await notNewsletterKeys(b)).includes(addressKey(newsletterFrom));
}

/**
 * A list's or a scope's where, as the store takes it: one account's tab checked as before (plan 275), every account's
 * resolved to their ids, and the senders out of Newsletters when a part tells newsletters apart.
 */
export async function inboxWhere<P extends Where>(b: BackendCore, p: P): Promise<P & { notNewsletters?: string[] }> {
  let out: P & { notNewsletters?: string[] } = p;
  if (p.tab !== undefined) {
    // Astra's code review 9: an account outside the space named reaches nothing (the store's scope is empty), so
    // there's no account's tab to check
    const scope = accountScope(p);
    if (p.accountId === undefined) out = { ...out, accounts: await tabAccounts(b, scope, p.tab) };
    else if (scope.kind !== "none") await checkTab(b, p);
  }
  if (p.part === "main" || p.part === "newsletters") out = { ...out, notNewsletters: await notNewsletterKeys(b) };
  return out;
}

/** `counts.inboxParts`: each pill's unread count for a scope, and whether Promotions is a pill there at all. */
export async function inboxPartCounts(b: BackendCore, p: { accountId?: number; accounts?: readonly number[] }): Promise<InboxPartsResult> {
  // Astra's code review 9: the scope is resolved first (an account outside the space named reaches nothing), and
  // Promotions' accounts come from it, never from the account asked alone
  const scope = accountScope(p);
  if (scope.kind === "none") return { main: 0, newsletters: 0, promotions: 0, all: 0, promotionsShown: false };
  const promotions = await tabAccounts(b, scope, "promotions");
  const where: InboxPartScope = { ...scopeParams(scope), tabAccounts: promotions, notNewsletters: await notNewsletterKeys(b) };
  return { ...(await b.store.threads.inboxPartCounts(where)), promotionsShown: promotions.length > 0 };
}

/**
 * `today.notNewsletterThreads` (revision 12): each conversation's classified sender, named as their message wrote it, goes
 * on plan 166's list, so the same Undo (`today.notNewslettersUndo`) takes it off.
 */
export async function notNewsletterThreads(b: BackendCore, threadIds: readonly number[]) {
  const senders = await b.store.threads.newsletterSenders(threadIds);
  if (!senders.length) return { added: [], evicted: [] };
  return b.today.notNewsletter({ senders: senders.map(({ email, name }) => ({ email, name })) });
}
