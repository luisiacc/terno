import { describe, expect, it } from "vitest";
import { askerOf, rankSentFiles, sentFilesOf, type SentFilesRow } from "./sent-files";
import { RECIPIENTS_JSON_MAX } from "./writing";

const row = (over: Partial<SentFilesRow> = {}): SentFilesRow => ({ id: 1, thread_id: 1, account_id: 1, date: 1, is_sent: 1, is_draft: 0, is_spam: 0, is_trash: 0, has_attachments: 1, sent_confirmed: 0, provider_msg_id: "p1", to_json: JSON.stringify([{ name: "Ana", email: "Ana@x.test" }]), cc_json: "[]", bcc_json: "[]", ...over });

describe("sent files (plan 434)", () => {
  it("a local copy counts only once its send is confirmed: a queued or failed one was never sent", () => {
    expect(sentFilesOf(row({ provider_msg_id: "local:abc" }), 1, "ana@x.test")).toBeNull();
    expect(sentFilesOf(row({ provider_msg_id: null }), 1, "ana@x.test")).toBeNull();
    expect(sentFilesOf(row({ provider_msg_id: "local:abc", sent_confirmed: 1 }), 1, "ana@x.test")).not.toBeNull();
    // mail sent from another client (IMAP, no Gmail label) is still the user's
    expect(sentFilesOf(row(), 1, "ana@x.test")).toEqual({ messageId: 1, threadId: 1, date: 1, recipients: ["ana@x.test"] });
  });
  it("a list of recipients too long to read reaches nobody", () => {
    const long = JSON.stringify(Array.from({ length: 2000 }, (_, i) => ({ name: "", email: `p${i}@x.test` })));
    expect(long.length).toBeGreaterThan(RECIPIENTS_JSON_MAX);
    expect(sentFilesOf(row({ cc_json: long }), 1, "ana@x.test")).toBeNull();
  });
  it("the asker: someone else's message in this account, not a list's, bulk, Spam or Trash", () => {
    const source = { account_id: 1, is_sent: 0, is_draft: 0, is_spam: 0, is_trash: 0, list_id: null, is_bulk: 0, from_email: " Ana@X.test " };
    expect(askerOf(source, 1)).toBe("ana@x.test");
    for (const over of [{ account_id: 2 }, { is_sent: 1 }, { is_draft: 1 }, { is_spam: 1 }, { is_trash: 1 }, { list_id: "l" }, { is_bulk: 1 }, { from_email: "nobody" }]) expect(askerOf({ ...source, ...over }, 1), JSON.stringify(over)).toBeNull();
  });
  it("ranks newest first, keeps the replied-in conversation whole and others up to the limit", () => {
    const m = (messageId: number, threadId: number, date: number) => ({ messageId, threadId, date });
    expect(rankSentFiles([m(1, 9, 1), m(2, 5, 3), m(3, 5, 2), m(4, 5, 4), m(1, 9, 1)], 9, 2).map((x) => x.messageId)).toEqual([4, 2, 1]);
  });
});
