import { describe, expect, it } from "vitest";
import { askRecordOf, cardAsks, fasterOffered, NO_ASK, stepAsks } from "./notify-ask";

/** Plan 540 stage 1: when the phone asks to notify */
const card = { record: NO_ASK, permission: "notDetermined" as const, notifications: true, faster: false };

describe("plan 540 stage 1: asking for notifications", () => {
  it("the step and the card ask only a phone iOS hasn't asked, until it's answered", () => {
    expect(stepAsks(card)).toBe(true);
    expect(cardAsks(card)).toBe("notify");
    const answered = { ...card, record: { ...NO_ASK, answered: true } };
    expect([stepAsks(answered), cardAsks(answered)]).toEqual([false, null]);
    for (const permission of ["granted", "denied", "provisional", null] as const) {
      expect(stepAsks({ ...card, permission })).toBe(false);
      expect(cardAsks({ ...card, permission })).toBeNull();
    }
  });

  it("offers faster checks once, only to a phone that notifies", () => {
    const pro = { ...card, permission: "granted" as const, faster: true };
    expect(cardAsks(pro)).toBe("faster");
    expect(cardAsks({ ...pro, record: { answered: true, fasterAnswered: true } })).toBeNull();
    expect(cardAsks({ ...pro, notifications: false })).toBeNull();
    expect(cardAsks({ ...pro, permission: "denied" })).toBeNull();
    // both waiting: iOS's question first, whose press turns on both
    expect(cardAsks({ ...pro, permission: "notDetermined" })).toBe("notify");
  });

  it("faster checks need push here, off so far, and a provider that can say mail changed", () => {
    const o = { push: true, on: false, accounts: [{ kind: "imap" as const }, { kind: "gmail" as const }] };
    expect(fasterOffered(o)).toBe(true);
    expect(fasterOffered({ ...o, accounts: [{ kind: "outlook" }] })).toBe(true);
    expect(fasterOffered({ ...o, push: false })).toBe(false);
    expect(fasterOffered({ ...o, on: true })).toBe(false);
    expect(fasterOffered({ ...o, accounts: [{ kind: "imap" }] })).toBe(false);
  });

  it("reads its record and plan 381's; anything else is a phone never asked", () => {
    expect(askRecordOf(JSON.stringify({ answered: true, fasterAnswered: true }))).toEqual({ answered: true, fasterAnswered: true });
    expect(askRecordOf(JSON.stringify({ offers: 3, answered: false }))).toEqual(NO_ASK);
    expect(askRecordOf(JSON.stringify({ offers: 1, answered: true }))).toEqual({ answered: true, fasterAnswered: false });
    for (const text of [null, "", "{", "null"]) expect(askRecordOf(text)).toEqual(NO_ASK);
  });
});
