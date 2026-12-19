/** Plan 397 §6: an account's line, shared by the desktop's Settings → Accounts and the phone's. */
import type { Account, AccountSyncState } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { describe, expect, it } from "vitest";
import { RpcError } from "@terno/core/rpc";
import { accountStatus, accountTroubled, attemptError, firstMail, inboxArriving, localized, retryIn, serviceLabel } from "./account-status";

setLocale("en", en);

const NOW = 1_800_000_000_000;
const account = (sync: Partial<AccountSyncState>): Account =>
  ({ id: 1, kind: "gmail", email: "me@x.test", displayName: "Me", syncState: { status: "idle", syncedSince: null, bodiesPending: 0, lastError: null, ...sync } }) as Account;

describe("accountStatus", () => {
  it("a sign-in it needs comes first, calmly, and isn't a problem shown in red", () => {
    const a = account({ authRequired: true, status: "error", lastError: "401" });
    expect(accountStatus(a, NOW)).toBe("Needs you to sign in again");
    expect(accountTroubled(a)).toBe(false);
  });
  it("an error in the user's language when the backend named one, else as sent", () => {
    expect(accountStatus(account({ status: "error", lastError: "boom" }), NOW)).toBe("Error: boom");
    expect(accountStatus(account({ status: "error" }), NOW)).toBe("Error: unknown");
    expect(accountTroubled(account({ status: "error" }))).toBe(true);
  });
  it("offline says when it tries again; reconnecting, syncing and up to date say so", () => {
    expect(accountStatus(account({ status: "offline", connection: { state: "offline", retryAt: NOW + 25_000 } }), NOW)).toBe(`Offline, retrying in ${retryIn(25_000)}`);
    expect(accountStatus(account({ status: "offline", connection: { state: "reconnecting", retryAt: null } }), NOW)).toBe("Reconnecting…");
    expect(accountStatus(account({ status: "offline" }), NOW)).toBe("Offline");
    expect(accountStatus(account({ status: "syncing" }), NOW)).toBe("Syncing…");
    expect(accountStatus(account({}), NOW)).toBe("Up to date");
  });
});

describe("the parts", () => {
  it("retryIn rounds 62 s to a minute and never says zero", () => {
    expect(retryIn(62_000)).toBe(retryIn(60_000));
    expect(retryIn(0)).toBe(retryIn(1000));
  });
  it("localized keeps the text when the reference isn't one this build knows", () => {
    expect(localized("as sent", { key: "no.such.key" })).toBe("as sent");
    expect(localized("as sent", null)).toBe("as sent");
  });
  it("services by their names", () => {
    expect([serviceLabel("gmail"), serviceLabel("outlook"), serviceLabel("imap")]).toEqual(["Gmail", "Outlook", "IMAP/SMTP"]);
  });
});

describe("attemptError", () => {
  it("says a refused password plainly, with the server's words below", () => {
    setLocale("en", en);
    const refused = new RpcError("BAD_REQUEST", "535 Authentication failed", undefined, { i18n: { key: "errors.imap.loginFailed" } });
    expect(attemptError(refused)).toEqual({ message: en["signIn.passwordRefused"], detail: "535 Authentication failed" });
  });

  it("gives anything else as it came", () => {
    expect(attemptError(new Error("Google said no"))).toEqual({ message: "Google said no" });
    expect(attemptError("offline")).toEqual({ message: "offline" });
  });
});

describe("inboxArriving", () => {
  it("All Inboxes waits only on the accounts it shows; an account's Inbox on its own", () => {
    const downloading = { ...account({ status: "syncing", lastSyncAt: null }), id: 2 };
    const hidden = { ...downloading, unified: false } as Account;
    expect(inboxArriving([account({ lastSyncAt: 1 }), downloading], null)).toBe(true);
    expect(inboxArriving([account({ lastSyncAt: 1 }), hidden], null)).toBe(false);
    expect(inboxArriving([hidden], 2)).toBe(true);
    expect(inboxArriving([hidden], 1)).toBe(false);
  });
});

describe("plan 498: firstMail", () => {
  const here = account({ lastSyncAt: 1 });
  const coming = account({ status: "syncing", lastSyncAt: null });
  const offline = account({ status: "offline", lastSyncAt: null, connection: { state: "offline", retryAt: NOW } });
  it("mail still on its way, from the moment an account connects until its first download ends", () => {
    expect(firstMail([account({ lastSyncAt: null })])).toBe("arriving");
    expect(firstMail([coming])).toBe("arriving");
    expect(firstMail([here, coming])).toBe("arriving");
    expect(firstMail([offline, coming])).toBe("arriving");
    expect(firstMail([here])).toBeNull();
    // a later sync isn't a first one
    expect(firstMail([account({ status: "syncing", lastSyncAt: 1 })])).toBeNull();
  });
  it("stuck only when nothing has ever come and nothing is coming: no connection, a sign-in, an error", () => {
    for (const a of [offline, account({ lastSyncAt: null, authRequired: true }), account({ lastSyncAt: null, status: "error" })]) {
      expect(firstMail([a])).toBe("stuck");
      expect(firstMail([a, here])).toBeNull();
    }
  });
  it("no accounts in view (all kept out of the Inbox): nothing to wait for", () => {
    expect(firstMail([])).toBeNull();
  });
});
