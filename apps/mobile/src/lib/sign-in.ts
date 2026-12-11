import { attemptError, type AttemptError } from "@terno/client/account-status";
import type { RpcLike } from "@terno/client/rpc";
import type { Account } from "@terno/core";
import { SIGN_IN_CLOSED } from "../host/sign-in-sheet";

/**
 * Plan 379 §2, §6: connecting an account from the phone, Welcome's and Add Account's buttons alike. Google and Microsoft
 * sign in through the system's sheet (the engine opens it); closing the sheet is the person's choice and says nothing.
 */
export type ConnectMethod = "google" | "microsoft";

export type Connected = { kind: "connected"; account: Account } | { kind: "closed" } | { kind: "failed"; error: AttemptError };

const closedByPerson = (error: unknown) => (error as { i18n?: { key?: string } } | null)?.i18n?.key === SIGN_IN_CLOSED;

/** Connects a new account; `again` signs an existing one in again (`accounts.reconnect`) */
export async function connectAccount(rpc: RpcLike, method: ConnectMethod, again?: number): Promise<Connected> {
  try {
    const account =
      again !== undefined
        ? await rpc.call("accounts.reconnect", { id: again })
        : method === "google"
          ? await rpc.call("accounts.connectGmail", {})
          : await rpc.call("accounts.connectMicrosoft", {});
    return { kind: "connected", account };
  } catch (error) {
    return closedByPerson(error) ? { kind: "closed" } : { kind: "failed", error: attemptError(error) };
  }
}

/** Welcome takes the tabs' place: your own mailbox is open, booted, and has no account yet */
export const welcomeShown = (which: "mail" | "demo", accounts: readonly unknown[] | null): boolean => which === "mail" && accounts !== null && accounts.length === 0;

/** After a sign-in on Welcome: Mail opens once the tabs are back with the account, in whichever order the two came */
export const landsOnMail = (pending: boolean, welcome: boolean, accounts: readonly unknown[] | null): boolean => pending && !welcome && !!accounts?.length;

export const GOOGLE_PERMISSIONS = "https://myaccount.google.com/permissions";

export type Removed = { kind: "removed"; googleFailed: boolean } | { kind: "failed"; error: AttemptError };

/**
 * Settings' Remove (plan 379 §6): the account is gone from the phone either way; when Google couldn't be told (plan 125),
 * the person is told to withdraw Terno's access there (Astra's plan 379 review).
 */
export async function removeAccount(rpc: RpcLike, id: number): Promise<Removed> {
  try {
    const removed = await rpc.call("accounts.remove", { id });
    return { kind: "removed", googleFailed: removed.google === "failed" };
  } catch (error) {
    return { kind: "failed", error: attemptError(error) };
  }
}
