import type { Account } from "@terno/core";
import { t } from "@terno/i18n";
import { useMemo, useSyncExternalStore } from "react";
import type { Which } from "../host/mailbox";
import { useMailbox } from "./mailbox-context";
import { firstInbox } from "./mailboxes";
import { useSpace, type SpaceView } from "./space";

/**
 * Plan 419 §1: the Mail tab's scope: all accounts (the Space's, while one is on), a Space, or one account. The account is
 * Mail's own choice (What matters and People keep the Space's), never remembered: the tab opens on all accounts. A Space
 * stays the app's (plan 382), so choosing one here is the same switch as before. Every page the Mail menu opens reads its
 * accounts from here (Codex review of plan 419, 10), as they read the Space's before.
 */
export type MailChoice = { kind: "all" } | { kind: "space"; id: string } | { kind: "account"; id: number };

export interface MailScope {
  /** the account chosen; null: the Space's or every account */
  accountId: number | null;
  /** the accounts shown: the one chosen, the Space's, or all */
  accounts: readonly Account[];
  /** their ids, or null for every account (no Space, no account) */
  ids: readonly number[] | null;
  /** an "all accounts" read's params: one account's, a Space's, or nothing */
  reads: { accountId?: number; accounts?: number[] };
  /** said under the title: All accounts, the account's name, or the Space's */
  label: string;
  /** the choice ticked in the menu */
  choice: MailChoice;
}

/** The scope from the Space shown and the account chosen. An account gone, or now outside the Space, is no choice. */
export function mailScopeOf(space: Pick<SpaceView, "space" | "ids" | "accounts">, chosen: number | null): MailScope {
  const account = chosen === null ? undefined : space.accounts.find((a) => a.id === chosen);
  if (account) return { accountId: account.id, accounts: [account], ids: [account.id], reads: { accountId: account.id }, label: accountName(account), choice: { kind: "account", id: account.id } };
  // a lone account kept out of all accounts' Inbox opens on its own (firstInbox: Astra's step 2 review, 11)
  const lone = space.space === null ? firstInbox(space.accounts).accountId : undefined;
  if (lone !== undefined) {
    const own = space.accounts.find((a) => a.id === Number(lone))!;
    return { accountId: own.id, accounts: [own], ids: [own.id], reads: { accountId: own.id }, label: accountName(own), choice: { kind: "account", id: own.id } };
  }
  if (space.space) return { accountId: null, accounts: space.accounts, ids: space.ids, reads: space.ids ? { accounts: [...space.ids] } : {}, label: space.space.name, choice: { kind: "space", id: space.space.id } };
  return { accountId: null, accounts: space.accounts, ids: null, reads: {}, label: t("space.all"), choice: { kind: "all" } };
}

/**
 * A page that names its account (a folder's): its reads while that account is in the scope; null once it isn't (taken out
 * of the Space shown, or removed), so the page shows nothing of it and goes back (Astra's review of plan 419, 2)
 */
export function namedReads(scope: Pick<MailScope, "accounts" | "reads">, named: number | null): MailScope["reads"] | null {
  if (named === null) return scope.reads;
  return scope.accounts.some((a) => a.id === named) ? { accountId: named } : null;
}

export const accountName = (a: Pick<Account, "displayName" | "email">) => a.displayName || a.email;

/**
 * What a choice does: the Space to switch to (undefined: stays) and the account to show. All accounts leaves the Space;
 * an account outside the Space shown leaves it for all accounts first, then shows the account.
 */
export function chooseIn(space: Pick<SpaceView, "space" | "ids">, choice: MailChoice): { space?: string | null; account: number | null } {
  switch (choice.kind) {
    case "all":
      return { ...(space.space ? { space: null } : {}), account: null };
    case "space":
      return { ...(space.space?.id !== choice.id ? { space: choice.id } : {}), account: null };
    case "account":
      return { ...(space.ids && !space.ids.includes(choice.id) ? { space: null } : {}), account: choice.id };
  }
}

// the account chosen, for the session (a notification's tap sets it too: plan 381's burst, its account's Inbox). The sample
// mail and yours number their accounts alike: a choice is the mailbox's it was made in
let chosen: { which: Which; id: number } | null = null;
let opens = 0;
const listeners = new Set<() => void>();
function notify() {
  for (const l of listeners) l();
}

export const mailAccount = {
  of: (which: Which) => (chosen?.which === which ? chosen.id : null),
  set(which: Which, id: number | null) {
    chosen = id === null ? null : { which, id };
    notify();
  },
  /** Show the Inbox pill for a notification's account, or the current one on Back from Ask. */
  open(which: Which, id?: number | null) {
    opens += 1;
    if (id === undefined) notify();
    else mailAccount.set(which, id);
  },
  /** how many times the Inbox was opened for you */
  opens: () => opens,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
};

/** The Mail tab's scope, and the way to change it */
export function useMailScope(): MailScope & { choose(choice: MailChoice): void } {
  const space = useSpace();
  const { which } = useMailbox();
  const account = useSyncExternalStore(mailAccount.subscribe, () => mailAccount.of(which));
  return useMemo(() => {
    const scope = mailScopeOf(space, account);
    return {
      ...scope,
      choose(choice: MailChoice) {
        const next = chooseIn(space, choice);
        if (next.space !== undefined) space.switchTo(next.space);
        mailAccount.set(which, next.account);
      },
    };
  }, [space, account, which]);
}
