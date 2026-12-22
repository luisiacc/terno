/** Plan 533: an account added with its calendar: one sign-in for both, and Calendar on here once the account is stored. */
import { signInMethod, type Account } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import type { BackendCore as Backend } from "./core";
import { calendarScopesGranted, consentRefusal } from "./identity";
import { readCalendarEnabled } from "./settings";

const PROVIDER = { google: "Google", microsoft: "Microsoft" } as const;

/** What the provider said no to was mail and the calendar together: mail alone may still be allowed, so it says that. */
export function refusedWithCalendar(method: "google" | "microsoft", error: unknown): unknown {
  // closed or declined by the person: nothing to work around
  if (consentRefusal(error) !== "blocked") return error;
  return new RpcError("BAD_REQUEST", L("errors.account.calendarBlocked", { provider: PROVIDER[method] }), undefined, { cause: error });
}

/** Its sign-in is an account's already here: one whose calendars can still be added is told where. */
export function alreadyConnected(b: Backend, existing: Account, method: "google" | "microsoft", calendar: boolean | undefined): RpcError {
  const canAdd = calendar && signInMethod(existing.kind) === method && b.calendar.remote.grantOf(existing.id) !== "granted";
  return new RpcError("BAD_REQUEST", L(canAdd ? "errors.alreadyConnectedCalendar" : "errors.alreadyConnected", { email: existing.email }));
}

/** Before anything hears of the account: its first token already asks for what was granted (Microsoft's refresh names its scopes). */
export async function keepCalendarGrant(b: Backend, accountId: number, method: "google" | "microsoft", scopes: readonly string[]): Promise<boolean> {
  const granted = calendarScopesGranted(method, scopes);
  try {
    await b.calendar.remote.setGrant(accountId, granted ? "granted" : "refused");
    return granted;
  } catch (error) {
    b.log("warn", "calendar: a new account's grant couldn't be kept", error instanceof Error ? error.name : error);
    return false;
  }
}

/**
 * Once the account is stored and started: Calendar on (its calendars are read then, and an IMAP account gets its Terno
 * calendar), or, on already, this account's read now. Whether its calendar is connected (its first read comes after, and
 * says its own trouble): the account is in either way.
 * `granted`: null for an account whose calendar is Terno's own.
 */
export async function bringCalendar(b: Backend, accountId: number, granted: boolean | null): Promise<boolean> {
  try {
    if (!(await readCalendarEnabled(b.store))) await b.settingsCommands.update({ calendarEnabled: true });
    else if (granted !== null) await b.calendar.connected(accountId, granted);
    else await b.calendar.accountsChanged();
    return granted !== false;
  } catch (error) {
    b.log("warn", "calendar: a new account's couldn't be brought in", error instanceof Error ? error.name : error);
    return false;
  }
}
