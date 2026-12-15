/** Plan 372 revision 5: what each word of the App Store does to the row (the mapping alone). */
import { describe, expect, it } from "vitest";
import { GRACE_MS } from "../src/eligibility";
import { appleExtraOf, appleExtraText, appleGivesPro, appleTransaction, appleUntil, guardFor, nextApple, noticeEnv, SANDBOX_GUARD_MICROS, sandboxTaken, storeEnvOf, storeOf, type AppleFacts, type AppleWord } from "../src/apple/state";
import { choosePro } from "../src/eligibility";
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

describe("plan 372, Astra's review: the facts Apple's words leave", () => {
  const signed = (n: number) => NOW + n * 1000;
  const notice = (row: AppleFacts, type: string, o: { subtype?: string; grace?: number; at?: number; expires?: number; purchase?: number; tx?: string } = {}) =>
    nextApple(row, word({ otx: "1", tx: o.tx, purchase: o.purchase ?? row.periodStart, expires: o.expires ?? row.periodEnd }, { type, subtype: o.subtype, signedAt: signed(o.at ?? 1), ...(o.grace ? { renewal: renewal({ otx: "1", grace: o.grace }) as never } : {}) }), NOW);
  const phone = (row: AppleFacts, o: { at: number; tx?: string; purchase?: number; expires?: number }) => nextApple(row, word({ otx: "1", tx: o.tx, purchase: o.purchase ?? row.periodStart, expires: o.expires ?? row.periodEnd }, { signedAt: signed(o.at) }), NOW);

  it("6: Apple's billing grace survives a same-period transaction; a renewal or an expiry ends it", () => {
    const row = first(NOW - 29 * DAY);
    const grace = row.periodEnd + 16 * DAY;
    const failing = notice(row, "DID_FAIL_TO_RENEW", { subtype: "GRACE_PERIOD", grace });
    expect(failing).toMatchObject({ status: "past_due", grace, until: grace });
    // the phone sends the same period's transaction, signed later
    const resent = phone(failing, { at: 5 });
    expect(resent).toMatchObject({ status: "past_due", grace, until: grace });
    expect(appleGivesPro(resent, row.periodEnd + 10 * DAY)).toBe(true);
    // billing recovered: a new period, no grace
    const recovered = notice(resent, "DID_RENEW", { subtype: "BILLING_RECOVERY", tx: "2", at: 6, purchase: row.periodEnd, expires: row.periodEnd + 30 * DAY });
    expect(recovered).toMatchObject({ status: "active", grace: null, until: row.periodEnd + 30 * DAY + GRACE_MS });
    expect(notice(resent, "GRACE_PERIOD_EXPIRED", { at: 7 })).toMatchObject({ status: "expired", grace: null, until: 0 });
  });

  it("7: a phone transaction signed later never makes a delayed billing notification be dropped; each source keeps its own clock", () => {
    const row = notice(first(NOW - 29 * DAY), "SUBSCRIBED", { at: 1 });
    // the phone re-sends the current period at 9 (Apple signed it then); the failure was signed at 5 and arrives after
    const resent = phone(row, { at: 9 });
    expect(resent).toMatchObject({ signedAt: signed(1), txAt: signed(9), status: "active" });
    const grace = row.periodEnd + 16 * DAY;
    expect(notice(resent, "DID_FAIL_TO_RENEW", { at: 5, grace })).toMatchObject({ status: "past_due", until: grace, signedAt: signed(5) });
    // an older phone transaction than the phone's last changes nothing
    expect(phone(resent, { at: 8 })).toBe(resent);
    // a notification about an older period than the row's (the phone already sent the renewal) changes no status
    const renewed = phone(row, { at: 10, tx: "2", purchase: row.periodEnd, expires: row.periodEnd + 30 * DAY });
    const old = { purchase: row.periodStart, expires: row.periodEnd };
    expect(notice(renewed, "DID_FAIL_TO_RENEW", { at: 6, grace, ...old }).status).toBe("active");
    expect(notice(renewed, "EXPIRED", { at: 7, ...old }).status).toBe("active");
  });

  it("8: a refund and its reversal leave the latest decision, in either delivery order", () => {
    const row = first();
    // in order: refunded, then taken back
    const refunded = notice(row, "REFUND", { at: 2 });
    const reversed = notice(refunded, "REFUND_REVERSED", { at: 3 });
    expect(reversed).toMatchObject({ revoked: null, status: "active", refund: { tx: "1", at: signed(3) } });
    expect(appleGivesPro(reversed, NOW)).toBe(true);
    // out of order: the reversal first, the older refund after it changes nothing
    const early = notice(row, "REFUND_REVERSED", { at: 3 });
    expect(early).toMatchObject({ revoked: null, refund: { tx: "1", at: signed(3) } });
    expect(notice(early, "REFUND", { at: 2 })).toBe(early);
    // a refund signed after the reversal is a new decision
    expect(notice(early, "REFUND", { at: 4 })).toMatchObject({ revoked: "refund", until: 0 });
    // a phone transaction carrying the old revocation, signed before the reversal, changes nothing either
    expect(nextApple(reversed, word({ otx: "1", purchase: row.periodStart, expires: row.periodEnd, revoked: NOW }, { signedAt: signed(2) }), NOW)).toBe(reversed);
  });

  it("the stored facts read back as written, and a row from before them reads as none", () => {
    const f = { grace: 5, txAt: 7, refund: { tx: "9", at: 11 } };
    expect(appleExtraOf(appleExtraText(f))).toEqual(f);
    expect(appleExtraOf(null)).toEqual({ grace: null, txAt: 0, refund: null });
    expect(appleExtraOf("not json")).toEqual({ grace: null, txAt: 0, refund: null });
  });

  it("13: Undo End Pro's window keeps Apple's grace", () => {
    expect(appleUntil("past_due", NOW, NOW + 16 * DAY)).toBe(NOW + 16 * DAY);
    expect(appleUntil("past_due", NOW, null)).toBe(NOW);
    expect(appleUntil("expired", NOW, NOW + 16 * DAY)).toBe(0);
  });
});

describe("plan 372, Astra's review 9: Sandbox, read under the environment's policy now", () => {
  it("a Sandbox App Store row is chosen only while Sandbox is taken", () => {
    const sandbox = { id: "apl_1", status: "active", period_end: NOW + DAY, revoked: null, source: "apple", suspended_at: null, eligible_until: NOW + 15 * DAY, store_env: "sandbox" };
    expect(choosePro([sandbox], NOW, { sandbox: true })?.row.id).toBe("apl_1");
    expect(choosePro([sandbox], NOW, { sandbox: false })).toBeNull();
    expect(choosePro([{ ...sandbox, store_env: "production" }], NOW, { sandbox: false })?.row.id).toBe("apl_1");
    expect(sandboxTaken({ ENVIRONMENT: "production" })).toBe(false);
    expect(sandboxTaken({ ENVIRONMENT: "production", APPLE_ALLOW_SANDBOX: "1" })).toBe(true);
  });

  it("with the flag off, only a word that ends a subscription reaches a Sandbox row, and only to close it", () => {
    const off = { ENVIRONMENT: "production" };
    for (const type of ["EXPIRED", "GRACE_PERIOD_EXPIRED", "REFUND", "REVOKE"]) expect(noticeEnv(off, "Sandbox", type)).toEqual({ env: "sandbox", closeOnly: true });
    for (const type of ["SUBSCRIBED", "DID_RENEW", "REFUND_REVERSED", "DID_CHANGE_RENEWAL_STATUS"]) expect(noticeEnv(off, "Sandbox", type)).toBeNull();
    expect(noticeEnv(off, "Production", "DID_RENEW")).toEqual({ env: "production", closeOnly: false });
    expect(noticeEnv({ ENVIRONMENT: "production", APPLE_ALLOW_SANDBOX: "1" }, "Sandbox", "DID_RENEW")).toEqual({ env: "sandbox", closeOnly: false });
    expect(noticeEnv({ ENVIRONMENT: "staging" }, "Production", "EXPIRED")).toBeNull();
  });
});

describe("plan 461: monthly and yearly, one subscription group", () => {
  const YEARLY = "app.terno.pro.yearly";
  const signed = (n: number) => NOW + n * 1000;
  const yearly = (purchase = NOW - DAY) => nextApple(null, word({ otx: "1", purchase, expires: purchase + 365 * DAY, product: YEARLY }), NOW);

  it("the row is billed as its product: monthly or yearly", () => {
    expect(first().interval).toBe("month");
    expect(yearly()).toMatchObject({ interval: "year", periodEnd: NOW + 364 * DAY, status: "active" });
  });

  it("a crossgrade to yearly takes effect at the renewal: the preference alone changes nothing, a late word about the monthly period doesn't move it back", () => {
    const row = first();
    // DID_CHANGE_RENEWAL_PREF carries the current (monthly) transaction: the period paid for stays monthly
    const pref = nextApple(row, word({ otx: "1", purchase: row.periodStart, expires: row.periodEnd }, { type: "DID_CHANGE_RENEWAL_PREF", subtype: "UPGRADE", signedAt: signed(1), renewal: renewal({ otx: "1", next: YEARLY }) as never }), NOW);
    expect(pref).toMatchObject({ interval: "month", periodEnd: row.periodEnd, until: row.until });
    // the renewal is the yearly product
    const renewed = nextApple(pref, word({ otx: "1", tx: "2", purchase: row.periodEnd, expires: row.periodEnd + 365 * DAY, product: YEARLY }, { type: "DID_RENEW", signedAt: signed(2) }), NOW);
    expect(renewed).toMatchObject({ interval: "year", periodStart: row.periodEnd, periodEnd: row.periodEnd + 365 * DAY });
    // the phone sends the old monthly transaction late, and a late notification about it arrives: still yearly
    const stalePhone = nextApple(renewed, { ...word({ otx: "1", purchase: row.periodStart, expires: row.periodEnd }), signedAt: signed(3) }, NOW);
    expect(stalePhone).toMatchObject({ interval: "year", periodEnd: row.periodEnd + 365 * DAY });
    const staleNotice = nextApple(renewed, word({ otx: "1", purchase: row.periodStart, expires: row.periodEnd }, { type: "DID_RENEW", signedAt: signed(4) }), NOW);
    expect(staleNotice).toMatchObject({ interval: "year", periodEnd: row.periodEnd + 365 * DAY });
  });

  it("back to monthly: the year runs out first, then the monthly renewal is monthly", () => {
    const row = yearly();
    const pref = nextApple(row, word({ otx: "1", purchase: row.periodStart, expires: row.periodEnd, product: YEARLY }, { type: "DID_CHANGE_RENEWAL_PREF", subtype: "DOWNGRADE", signedAt: signed(1), renewal: renewal({ otx: "1", product: YEARLY, next: "app.terno.pro.monthly" }) as never }), NOW);
    expect(pref).toMatchObject({ interval: "year", periodEnd: row.periodEnd, until: row.until });
    const renewed = nextApple(pref, word({ otx: "1", tx: "2", purchase: row.periodEnd, expires: row.periodEnd + 30 * DAY }, { type: "DID_RENEW", signedAt: signed(2) }), NOW);
    expect(renewed).toMatchObject({ interval: "month", periodEnd: row.periodEnd + 30 * DAY });
  });

  it("Codex critique #4: a monthly purchase after a refunded yearly is the period paid for, never the rest of the year", () => {
    const row = yearly(NOW - 10 * DAY);
    const refunded = nextApple(row, word({ otx: "1", purchase: row.periodStart, expires: row.periodEnd, product: YEARLY }, { type: "REFUND", signedAt: signed(1) }), NOW);
    expect(refunded).toMatchObject({ revoked: "refund", until: 0, interval: "year" });
    const back = nextApple(refunded, word({ otx: "1", tx: "2", purchase: NOW - DAY, expires: NOW + 29 * DAY }, { type: "SUBSCRIBED", subtype: "RESUBSCRIBE", signedAt: signed(2) }), NOW);
    expect(back).toMatchObject({ revoked: null, status: "active", interval: "month", periodStart: NOW - DAY, periodEnd: NOW + 29 * DAY, until: NOW + 29 * DAY + GRACE_MS });
    // Codex review #2: the refunded year sent again by the phone (its clock is its own) never comes back over the month
    const replay = nextApple(back, { ...word({ otx: "1", purchase: row.periodStart, expires: row.periodEnd, product: YEARLY }), signedAt: signed(9) }, NOW);
    expect(replay).toMatchObject({ interval: "month", periodEnd: NOW + 29 * DAY, until: NOW + 29 * DAY + GRACE_MS });
  });

  it("Codex review #1: the monthly purchase arriving before the yearly refund is kept, and the late refund leaves it paid", () => {
    const row = yearly(NOW - 10 * DAY);
    const month = nextApple(row, { ...word({ otx: "1", tx: "2", purchase: NOW - DAY, expires: NOW + 29 * DAY }), signedAt: signed(1) }, NOW);
    expect(month).toMatchObject({ interval: "month", periodStart: NOW - DAY, periodEnd: NOW + 29 * DAY });
    const refunded = nextApple(month, word({ otx: "1", purchase: row.periodStart, expires: row.periodEnd, product: YEARLY }, { type: "REFUND", signedAt: signed(2) }), NOW);
    expect(refunded).toMatchObject({ revoked: null, interval: "month", periodEnd: NOW + 29 * DAY });
    expect(appleGivesPro(refunded, NOW)).toBe(true);
    // the same purchase ending later (Apple extending it) still moves the period
    const extended = nextApple(month, { ...word({ otx: "1", tx: "2", purchase: NOW - DAY, expires: NOW + 40 * DAY }), signedAt: signed(3) }, NOW);
    expect(extended.periodEnd).toBe(NOW + 40 * DAY);
  });
});
