import { describe, expect, it } from "vitest";
import { askRecordOf, MAX_OFFERS, NO_ASK, onAList, shouldOffer } from "./notify-ask";

/** Plan 381 §5: the calm moment to offer notifications */
const moment = { record: NO_ASK, permission: "notDetermined" as const, synced: true, onList: true, offeredThisLaunch: false };

describe("plan 381 §5: asking for notifications", () => {
  it("offers once yours is synced and a list is in front, iOS not yet asked", () => {
    expect(shouldOffer(moment)).toBe(true);
  });

  it("never before the first download, away from the lists, twice a launch, after an answer, past the limit, or once iOS was asked", () => {
    expect(shouldOffer({ ...moment, synced: false })).toBe(false);
    expect(shouldOffer({ ...moment, onList: false })).toBe(false);
    expect(shouldOffer({ ...moment, offeredThisLaunch: true })).toBe(false);
    expect(shouldOffer({ ...moment, record: { offers: 1, answered: true } })).toBe(false);
    expect(shouldOffer({ ...moment, record: { offers: MAX_OFFERS, answered: false } })).toBe(false);
    for (const permission of ["granted", "denied", "provisional", null] as const) expect(shouldOffer({ ...moment, permission })).toBe(false);
  });

  it("reads the record it wrote; anything else is a phone never asked", () => {
    expect(askRecordOf(JSON.stringify({ offers: 2, answered: true }))).toEqual({ offers: 2, answered: true });
    for (const text of [null, "", "{", "null", '{"offers":-1}', '{"offers":"2"}']) expect(askRecordOf(text)).toEqual(NO_ASK);
  });

  it("the lists: What matters, Mailboxes and a mailbox's list; not a conversation or Settings", () => {
    expect(["/", "/mail", "/mail/list"].every(onAList)).toBe(true);
    expect(["/mail/7", "/settings", "/mail/people", "/mail/search", "/ask"].some(onAList)).toBe(false);
  });
});
