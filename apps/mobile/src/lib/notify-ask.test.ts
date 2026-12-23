import { describe, expect, it } from "vitest";
import { askRecordOf, asksInSetup, asksOf, asksOver, fasterOffered, NO_ASK } from "./notify-ask";

/** Plan 540 stage 1: when the phone asks to notify */
const fresh = { record: NO_ASK, permission: "notDetermined" as const, notifications: true, faster: false };

describe("plan 540 stage 1: asking for notifications", () => {
  it("asks only a phone iOS hasn't asked, until it's answered", () => {
    expect(asksOf(fresh)).toBe("notify");
    expect(asksOf({ ...fresh, record: { ...NO_ASK, answered: true } })).toBeNull();
    for (const permission of ["granted", "denied", "provisional", null] as const) expect(asksOf({ ...fresh, permission })).toBeNull();
  });

  it("offers faster checks once, only to a phone that notifies", () => {
    const pro = { ...fresh, permission: "granted" as const, faster: true };
    expect(asksOf(pro)).toBe("faster");
    expect(asksOf({ ...pro, record: { answered: true, fasterAnswered: true } })).toBeNull();
    expect(asksOf({ ...pro, notifications: false })).toBeNull();
    expect(asksOf({ ...pro, permission: "denied" })).toBeNull();
    // both waiting: iOS's question first, whose press turns on both
    expect(asksOf({ ...pro, permission: "notDetermined" })).toBe("notify");
  });

  it("comes up over What matters or the Inbox, never over a mail, another tab, Settings or setup", () => {
    expect([["(tabs)", "(matters)"], ["(tabs)", "mail"]].map(asksOver)).toEqual([true, true]);
    for (const at of [[], ["(tabs)"], ["(tabs)", "mail", "[id]"], ["(tabs)", "(matters)", "newsletters"], ["(tabs)", "ask"], ["settings", "general"], ["setup", "mail"]]) expect(asksOver(at)).toBe(false);
  });

  it("faster checks need push here, off so far, and a provider that can say mail changed", () => {
    const o = { push: true, on: false, accounts: [{ kind: "imap" as const }, { kind: "gmail" as const }] };
    expect(fasterOffered(o)).toBe(true);
    expect(fasterOffered({ ...o, accounts: [{ kind: "outlook" }] })).toBe(true);
    expect(fasterOffered({ ...o, push: false })).toBe(false);
    expect(fasterOffered({ ...o, on: true })).toBe(false);
    expect(fasterOffered({ ...o, accounts: [{ kind: "imap" }] })).toBe(false);
  });

  it("setup asks a phone nobody answered on; Show Setup Again shows the step again, never where iOS refused; the sample mail neither", () => {
    const setup = { preview: false, sample: false, permission: "notDetermined" as const, record: NO_ASK };
    expect(asksInSetup(setup)).toBe(true);
    expect(asksInSetup({ ...setup, record: { ...NO_ASK, answered: true } })).toBe(false);
    for (const permission of ["granted", "denied", "provisional", null] as const) expect(asksInSetup({ ...setup, permission })).toBe(false);
    const preview = { ...setup, preview: true, permission: "granted" as const, record: { ...NO_ASK, answered: true } };
    expect(asksInSetup(preview)).toBe(true);
    expect([asksInSetup({ ...preview, permission: "denied" }), asksInSetup({ ...preview, sample: true })]).toEqual([false, false]);
  });

  it("reads its record and plan 381's; anything else is a phone never asked", () => {
    expect(askRecordOf(JSON.stringify({ answered: true, fasterAnswered: true }))).toEqual({ answered: true, fasterAnswered: true });
    expect(askRecordOf(JSON.stringify({ offers: 3, answered: false }))).toEqual(NO_ASK);
    expect(askRecordOf(JSON.stringify({ offers: 1, answered: true }))).toEqual({ answered: true, fasterAnswered: false });
    for (const text of [null, "", "{", "null"]) expect(askRecordOf(text)).toEqual(NO_ASK);
  });
});
