/** Plan 381: plan 20's connection words, moved from the web's pill so the phone says the same. */
import type { Account, AccountSyncState } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { describe, expect, it } from "vitest";
import { retryIn } from "./account-status";
import { connectionLine } from "./connection";

setLocale("en", en);

const NOW = 1_800_000_000_000;
const account = (id: number, sync: Partial<AccountSyncState> = {}): Account =>
  ({ id, kind: "gmail", email: `a${id}@x.test`, displayName: `Work ${id}`, syncState: { status: "idle", syncedSince: null, bodiesPending: 0, lastError: null, ...sync } }) as Account;
const offline = (retryAt: number | null) => ({ status: "offline" as const, connection: { state: "offline" as const, retryAt } });

describe("connectionLine", () => {
  it("nothing while every account reaches its server", () => {
    expect(connectionLine([account(1), account(2)], NOW)).toBeNull();
  });

  it("the device, or the only account: Offline, and when it tries again", () => {
    expect(connectionLine([account(1, offline(NOW + 25_000))], NOW)).toEqual({ title: "Offline", when: `Retrying in ${retryIn(25_000)}`, reconnecting: false, retryAt: NOW + 25_000 });
    expect(connectionLine([account(1, offline(NOW + 9_000)), account(2, offline(NOW + 25_000))], NOW)).toMatchObject({ title: "Offline", when: `Retrying in ${retryIn(9_000)}` });
  });

  it("one account of several is that account's server", () => {
    expect(connectionLine([account(1, offline(null)), account(2)], NOW)).toEqual({ title: "Work 1 is offline", when: null, reconnecting: false, retryAt: null });
  });

  it("reconnecting, said or overdue, says so with no countdown", () => {
    expect(connectionLine([account(1, { status: "offline", connection: { state: "reconnecting", retryAt: null } })], NOW)).toMatchObject({ title: "Reconnecting…", when: null, reconnecting: true });
    expect(connectionLine([account(1, offline(NOW - 1))], NOW)).toMatchObject({ title: "Reconnecting…", when: null, reconnecting: true });
  });
});
