import { firstMail } from "@terno/client/account-status";
import type { AppState } from "~/state/app";
import { peopleAllAccounts, windowAccountList } from "~/state/space-scope";

/**
 * Plan 498: why the mailbox in view may be empty without being read to the end: no account yet, or its mail not here yet
 * (`firstMail`, over the account in view, else the accounts its list reads: a space's, or all of them, less those kept out
 * of the all-accounts Inbox where that's so, the Inbox and Sent, plan 356).
 */
export function mailAwaited(s: Pick<AppState, "accounts" | "accountId" | "view" | "settings" | "spaces" | "spaceId">): "noAccount" | "arriving" | "stuck" | null {
  if (s.accounts.length === 0) return "noAccount";
  if (s.accountId !== null) return firstMail(s.accounts.filter((a) => a.id === s.accountId));
  return firstMail(s.view === "inbox" || s.view === "sent" ? peopleAllAccounts(s) : windowAccountList(s));
}
