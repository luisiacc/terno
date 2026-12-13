import { afterEach, describe, expect, it } from "vitest";
import type { MailStore } from "../mail-store";
import type { IncomingMessage } from "../types";
import type { StoreHarness } from "./store";
import { ingest, msg, withAccounts } from "./fixtures";

/** Plan 434: `attachments.sentFiles`, the same answer on every store. */
export function defineSentFilesConformance(name: string, h: StoreHarness): void {
  let store: MailStore;
  afterEach(async () => store?.isOpen && store.close());
  const ana = { name: "Ana Pérez", email: "Ana@X.test" };
  const file = (filename: string, over: { mime?: string; contentId?: string } = {}) => ({ filename, mime: over.mime ?? "application/pdf", size: 3, bytes: new Uint8Array([1, 2, 3]), ...(over.contentId ? { contentId: over.contentId } : {}) });
  const idOf = async (providerMsgId: string) => (await store.debug.snapshot()).messages.find((m) => m.providerMsgId === providerMsgId)!;

  describe(`sent files conformance (plan 434): ${name}`, () => {
    it("finds what this account sent the asker, by To, Cc or Bcc, newest first, with each message's files and recipients", async () => {
      store = await h.open();
      const [a, b] = await withAccounts(store);
      const me = { name: "Me", email: "me0@example.com" };
      const sent = (providerMsgId: string, date: number, over: Partial<IncomingMessage>) => msg({ accountId: a!, providerMsgId, rfcMessageId: `${providerMsgId}@t`, from: me, to: [], isSent: true, inInbox: false, hasAttachments: true, date, ...over });
      await ingest(store, [
        sent("to", 1000, { to: [ana], attachments: [file("Proposal.pdf"), file("logo.png", { mime: "image/png", contentId: "logo@x" })] }),
        sent("cc", 2000, { to: [{ name: "Ben", email: "ben@x.test" }], cc: [{ name: "", email: "ana@x.test" }], attachments: [file("Budget.xlsx", { mime: "application/vnd.ms-excel" })] }),
        sent("bcc", 3000, { bcc: [ana], attachments: [file("W-9.pdf")] }),
        sent("lookalike", 4000, { to: [{ name: "", email: "x.ana@x.test" }], attachments: [file("Nope.pdf")] }),
        sent("spam", 5000, { to: [ana], isSpam: true, attachments: [file("Spam.pdf")] }),
        sent("trash", 5100, { to: [ana], isTrash: true, attachments: [file("Trash.pdf")] }),
        sent("draft", 5200, { to: [ana], isDraft: true, attachments: [file("Draft.pdf")] }),
        sent("plain", 5300, { to: [ana], hasAttachments: false }),
        msg({ accountId: b!, providerMsgId: "other-account", from: { name: "Me", email: "me1@example.com" }, to: [ana], isSent: true, inInbox: false, hasAttachments: true, date: 5400, attachments: [file("Elsewhere.pdf")] }),
        msg({ accountId: a!, providerMsgId: "ask", rfcMessageId: "ask@t", inReplyTo: "to@t", references: ["to@t"], from: ana, to: [me], bodyText: "Could you send me the proposal again?", date: 6000 }),
      ]);
      const ask = await idOf("ask");
      const files = await store.attachments.sentFiles({ accountId: a!, replyTo: ask.id, threadId: ask.threadId, limit: 50 });
      expect(files.map((m) => m.files.map((f) => f.filename))).toEqual([["W-9.pdf"], ["Budget.xlsx"], ["Proposal.pdf", "logo.png"]]);
      expect(files[2]!.threadId).toBe(ask.threadId);
      expect(files[2]!.files[1]!.contentId).toBe("logo@x");
      expect(files[2]!.files[0]!.assetId).toEqual(expect.any(String));
      expect(files[1]!.recipients.sort()).toEqual(["ana@x.test", "ben@x.test"]);
      expect(files[0]!.recipients).toEqual(["ana@x.test"]);
      // another account's mail to the same person is that account's
      const other = await idOf("other-account");
      expect(await store.attachments.sentFiles({ accountId: b!, replyTo: ask.id, threadId: ask.threadId, limit: 50 })).toEqual([]);
      expect(other).toBeDefined();
      // `only`: that one message, read again
      const cc = await idOf("cc");
      expect((await store.attachments.sentFiles({ accountId: a!, replyTo: ask.id, threadId: ask.threadId, only: cc.id, limit: 50 })).map((m) => m.messageId)).toEqual([cc.id]);
      const spam = await idOf("spam");
      expect(await store.attachments.sentFiles({ accountId: a!, replyTo: ask.id, threadId: ask.threadId, only: spam.id, limit: 50 })).toEqual([]);
    });

    it("keeps the replied-in conversation's messages past the limit; other conversations' stop at it", async () => {
      store = await h.open();
      const [a] = await withAccounts(store, 1);
      const me = { name: "Me", email: "me0@example.com" };
      await ingest(store, [
        msg({ accountId: a!, providerMsgId: "old", rfcMessageId: "old@t", from: me, to: [ana], isSent: true, inInbox: false, hasAttachments: true, date: 100, attachments: [file("Old.pdf")] }),
        ...Array.from({ length: 4 }, (_, i) => msg({ accountId: a!, providerMsgId: `new${i}`, from: me, to: [ana], isSent: true, inInbox: false, hasAttachments: true, date: 1000 + i, attachments: [file(`New ${i}.pdf`)] })),
        msg({ accountId: a!, providerMsgId: "ask", rfcMessageId: "ask@t", inReplyTo: "old@t", references: ["old@t"], from: ana, to: [me], date: 2000 }),
      ]);
      const ask = await idOf("ask");
      const files = await store.attachments.sentFiles({ accountId: a!, replyTo: ask.id, threadId: ask.threadId, limit: 2 });
      expect(files.map((m) => m.files[0]!.filename)).toEqual(["New 3.pdf", "New 2.pdf", "Old.pdf"]);
    });

    it("a message whose files aren't known yet takes no place under the limit (Codex code review)", async () => {
      store = await h.open();
      const [a] = await withAccounts(store, 1);
      const me = { name: "Me", email: "me0@example.com" };
      await ingest(store, [
        msg({ accountId: a!, providerMsgId: "known", from: me, to: [ana], isSent: true, inInbox: false, hasAttachments: true, date: 100, attachments: [file("Proposal.pdf")] }),
        // newer, flagged with files, none read yet
        ...Array.from({ length: 3 }, (_, i) => msg({ accountId: a!, providerMsgId: `unknown${i}`, from: me, to: [ana], isSent: true, inInbox: false, hasAttachments: true, date: 1000 + i })),
        msg({ accountId: a!, providerMsgId: "ask", from: ana, to: [me], date: 2000 }),
      ]);
      const ask = await idOf("ask");
      const files = await store.attachments.sentFiles({ accountId: a!, replyTo: ask.id, threadId: ask.threadId, limit: 2 });
      expect(files.map((m) => m.files[0]!.filename)).toEqual(["Proposal.pdf"]);
    });

    it("a picture Terno placed in a text or a signature is never offered, and a message carrying only those takes no place (Codex code review)", async () => {
      store = await h.open();
      const [a] = await withAccounts(store, 1);
      const me = { name: "Me", email: "me0@example.com" };
      const logo = (i: number) => file(`logo${i}.png`, { mime: "image/png", contentId: `terno-sig-${"0".repeat(31)}${i}@terno` });
      await ingest(store, [
        msg({ accountId: a!, providerMsgId: "proposal", from: me, to: [ana], isSent: true, inInbox: false, hasAttachments: true, date: 100, attachments: [file("Proposal.pdf"), file("chart.png", { mime: "image/png", contentId: "terno-img-0b7f2c1e-1111-4222-8333-444455556666@terno" })] }),
        ...Array.from({ length: 3 }, (_, i) => msg({ accountId: a!, providerMsgId: `signed${i}`, from: me, to: [ana], isSent: true, inInbox: false, hasAttachments: true, date: 1000 + i, attachments: [logo(i)] })),
        msg({ accountId: a!, providerMsgId: "ask", from: ana, to: [me], date: 2000 }),
      ]);
      const ask = await idOf("ask");
      const files = await store.attachments.sentFiles({ accountId: a!, replyTo: ask.id, threadId: ask.threadId, limit: 2 });
      expect(files.map((m) => m.files.map((f) => f.filename))).toEqual([["Proposal.pdf"]]);
    });

    it("answers nothing for a message that can't ask: mine, a list's, bulk, Spam", async () => {
      store = await h.open();
      const [a] = await withAccounts(store, 1);
      const me = { name: "Me", email: "me0@example.com" };
      await ingest(store, [
        msg({ accountId: a!, providerMsgId: "sent", from: me, to: [ana], isSent: true, inInbox: false, hasAttachments: true, date: 100, attachments: [file("Proposal.pdf")] }),
        msg({ accountId: a!, providerMsgId: "list", from: ana, to: [me], listId: "news.x.test", date: 200 }),
        msg({ accountId: a!, providerMsgId: "bulk", from: ana, to: [me], bulk: true, date: 300 }),
        msg({ accountId: a!, providerMsgId: "spam", from: ana, to: [me], isSpam: true, inInbox: false, date: 400 }),
        msg({ accountId: a!, providerMsgId: "fine", from: ana, to: [me], date: 500 }),
      ]);
      for (const id of ["sent", "list", "bulk", "spam"]) {
        const m = await idOf(id);
        expect(await store.attachments.sentFiles({ accountId: a!, replyTo: m.id, threadId: m.threadId, limit: 50 }), id).toEqual([]);
      }
      const fine = await idOf("fine");
      expect(await store.attachments.sentFiles({ accountId: a!, replyTo: fine.id, threadId: fine.threadId, limit: 50 })).toHaveLength(1);
      // another account's message is never this account's source
      expect(await store.attachments.sentFiles({ accountId: a! + 1, replyTo: fine.id, threadId: fine.threadId, limit: 50 })).toEqual([]);
    });
  });
}
