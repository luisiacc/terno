/** Plan 372 revision 5: what each word of the App Store does to the row (the mapping alone). */
import { describe, expect, it } from "vitest";
import { GRACE_MS } from "../src/eligibility";
import { appleGivesPro, appleTransaction, guardFor, nextApple, SANDBOX_GUARD_MICROS, storeEnvOf, storeOf, type AppleFacts, type AppleWord } from "../src/apple/state";
import { renewal, transaction } from "./apple-kit";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 11);
const tx = (o: Parameters<typeof transaction>[0]) => appleTransaction.parse(transaction({ signed: NOW, ...o }));
const word = (o: Parameters<typeof transaction>[0], more: Partial<AppleWord> = {}): AppleWord => {
  const t = tx(o);
  return { tx: t, signedAt: t.signedDate, ...more };
};
const first = (purchase = NOW - DAY) => nextApple(null, word({ otx: "1", purchase, expires: purchase + 30 * DAY }), NOW);

describe("plan 372: a purchase's first word", () => {
  it("a current transaction is active until its end plus Creem's grace", () => {
    const f = first();
    expect(f).toMatchObject({ status: "active", periodStart: NOW - DAY, periodEnd: NOW + 29 * DAY, revoked: null, until: NOW + 29 * DAY + GRACE_MS });
    expect(appleGivesPro(f, NOW)).toBe(true);
  });

  it("one long over (a restore of a lapsed subscription) is expired", () => {
    const f = first(NOW - 90 * DAY);
    expect(f.status).toBe("expired");
    expect(appleGivesPro(f, NOW)).toBe(false);
  });
});

describe("plan 372 revision 5: notifications", () => {
  const signed = (n: number) => NOW + n * 1000;
  const notice = (row: AppleFacts, type: string, o: { subtype?: string; autoRenew?: boolean; grace?: number; at?: number; expires?: number; purchase?: number; tx?: string } = {}) =>
    nextApple(row, word({ otx: "1", tx: o.tx, purchase: o.purchase ?? row.periodStart, expires: o.expires ?? row.periodEnd }, { type, subtype: o.subtype, signedAt: signed(o.at ?? 1), ...(o.autoRenew !== undefined || o.grace ? { renewal: renewal({ otx: "1", autoRenew: o.autoRenew, grace: o.grace }) as never } : {}) }), NOW);

  it("SUBSCRIBED and DID_RENEW: active; with auto-renew off, scheduled_cancel until the period's end", () => {
    const row = first();
    expect(notice(row, "SUBSCRIBED").status).toBe("active");
    const renewed = notice(row, "DID_RENEW", { purchase: row.periodEnd, expires: row.periodEnd + 30 * DAY, tx: "2" });
    expect(renewed).toMatchObject({ status: "active", periodEnd: row.periodEnd + 30 * DAY, until: row.periodEnd + 30 * DAY + GRACE_MS });
    const off = notice(row, "DID_RENEW", { autoRenew: false });
    expect(off).toMatchObject({ status: "scheduled_cancel", until: row.periodEnd });
  });

  it("revision 12: auto-renew turned off and on again (DID_CHANGE_RENEWAL_STATUS)", () => {
    const off = notice(first(), "DID_CHANGE_RENEWAL_STATUS", { subtype: "AUTO_RENEW_DISABLED" });
    expect(off.status).toBe("scheduled_cancel");
    expect(appleGivesPro(off, NOW)).toBe(true);
    expect(notice(off, "DID_CHANGE_RENEWAL_STATUS", { subtype: "AUTO_RENEW_ENABLED", at: 2 }).status).toBe("active");
  });

  it("DID_FAIL_TO_RENEW: past_due until Apple's grace end, or the period's end without one", () => {
    const row = first();
    const grace = row.periodEnd + 16 * DAY;
    expect(notice(row, "DID_FAIL_TO_RENEW", { subtype: "GRACE_PERIOD", grace })).toMatchObject({ status: "past_due", until: grace });
    expect(notice(row, "DID_FAIL_TO_RENEW")).toMatchObject({ status: "past_due", until: row.periodEnd });
  });

  it("GRACE_PERIOD_EXPIRED and EXPIRED: no Pro", () => {
    for (const type of ["GRACE_PERIOD_EXPIRED", "EXPIRED"]) {
      const f = notice(first(), type, { subtype: "VOLUNTARY" });
      expect(f).toMatchObject({ status: "expired", until: 0 });
      expect(appleGivesPro(f, NOW)).toBe(false);
    }
  });

  it("REFUND and REVOKE: revoked with the transaction's id, in any order", () => {
    const row = first();
    const refunded = notice(row, "REFUND", { at: -50 });
    expect(refunded).toMatchObject({ revoked: "refund", revokedTx: "1", until: 0 });
    expect(appleGivesPro(refunded, NOW)).toBe(false);
    expect(notice(row, "REVOKE")).toMatchObject({ revoked: "revoke" });
  });

  it("revision 12: out of order, an older word changes nothing", () => {
    const expired = notice(first(), "EXPIRED", { at: 10 });
    expect(notice(expired, "DID_RENEW", { at: 5 })).toBe(expired);
    // the same signedDate twice is the same word: applied again, no change
    expect(notice(expired, "EXPIRED", { at: 10 })).toEqual(expired);
  });

  it("revision 12: a replay after a refund stays refunded; a resubscription (a newer transaction) clears it", () => {
    const refunded = notice(first(), "REFUND");
    expect(nextApple(refunded, word({ otx: "1", purchase: refunded.periodStart, expires: refunded.periodEnd }, { signedAt: signed(9) }), NOW)).toBe(refunded);
    const again = nextApple(refunded, word({ otx: "1", tx: "7", purchase: NOW, expires: NOW + 30 * DAY }, { type: "SUBSCRIBED", subtype: "RESUBSCRIBE", signedAt: signed(9) }), NOW);
    expect(again).toMatchObject({ status: "active", revoked: null, revokedTx: null, periodStart: NOW });
    expect(appleGivesPro(again, NOW)).toBe(true);
  });

  it("a refund of an earlier period leaves the period paid for now; REFUND_REVERSED gives the refunded one back", () => {
    const renewed = notice(first(NOW - 40 * DAY), "DID_RENEW", { tx: "2", purchase: NOW - 10 * DAY, expires: NOW + 20 * DAY });
    expect(nextApple(renewed, word({ otx: "1", tx: "1", purchase: NOW - 40 * DAY, expires: NOW - 10 * DAY, revoked: NOW }, { type: "REFUND", signedAt: signed(3) }), NOW)).toBe(renewed);
    const refunded = notice(renewed, "REFUND", { tx: "2", at: 4 });
    expect(refunded.revoked).toBe("refund");
    expect(notice(refunded, "REFUND_REVERSED", { tx: "2", at: 5 })).toMatchObject({ revoked: null, status: "active" });
  });

  it("the phone's own transaction for a newer period means it renewed; for the same, what Apple said of auto-renew stands", () => {
    const off = notice(first(), "DID_CHANGE_RENEWAL_STATUS", { subtype: "AUTO_RENEW_DISABLED" });
    expect(nextApple(off, word({ otx: "1", purchase: off.periodStart, expires: off.periodEnd }, { signedAt: signed(5) }), NOW).status).toBe("scheduled_cancel");
    const later = nextApple(off, word({ otx: "1", tx: "3", purchase: off.periodEnd, expires: off.periodEnd + 30 * DAY }, { signedAt: signed(6) }), NOW);
    expect(later).toMatchObject({ status: "active", periodEnd: off.periodEnd + 30 * DAY });
  });
});

describe("plan 372 revision 1: which App Store each environment takes", () => {
  it("production: Production, and Sandbox only with APPLE_ALLOW_SANDBOX=1; staging and dev: Sandbox alone; Xcode's never", () => {
    expect(storeEnvOf({ ENVIRONMENT: "production" }, "Production")).toBe("production");
    expect(storeEnvOf({ ENVIRONMENT: "production" }, "Sandbox")).toBeNull();
    expect(storeEnvOf({ ENVIRONMENT: "production", APPLE_ALLOW_SANDBOX: "0" }, "Sandbox")).toBeNull();
    expect(storeEnvOf({ ENVIRONMENT: "production", APPLE_ALLOW_SANDBOX: "1" }, "Sandbox")).toBe("sandbox");
    for (const ENVIRONMENT of ["staging", "dev"]) {
      expect(storeEnvOf({ ENVIRONMENT }, "Sandbox")).toBe("sandbox");
      expect(storeEnvOf({ ENVIRONMENT, APPLE_ALLOW_SANDBOX: "1" }, "Production")).toBeNull();
    }
    expect(storeEnvOf({ ENVIRONMENT: "production", APPLE_ALLOW_SANDBOX: "1" }, "Xcode")).toBeNull();
  });
});

describe("plan 372 revision 1: a Sandbox purchase's AI guard; the token's store", () => {
  it("is $1 for a Sandbox row (never above its tier's), the tier's otherwise; Apple rows say apple, every other source web", () => {
    expect(guardFor({ store_env: "sandbox" }, 50_000_000)).toBe(SANDBOX_GUARD_MICROS);
    expect(guardFor({ store_env: "sandbox" }, 500_000)).toBe(500_000);
    expect(guardFor({ store_env: "production" }, 50_000_000)).toBe(50_000_000);
    expect(guardFor({ store_env: null }, 50_000_000)).toBe(50_000_000);
    expect(storeOf({ source: "apple" })).toBe("apple");
    expect(storeOf({ source: "creem" })).toBe("web");
  });
});
