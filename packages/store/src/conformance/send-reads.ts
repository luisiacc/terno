import { describe, expect, it } from "vitest";
import type { MailStore } from "../mail-store";
import { msg, threadOf, withAccounts } from "./fixtures";

const NOW = Date.UTC(2026, 11, 11, 12);
const ana = { name: "Ana", email: "ana@x.test" };

/** Plan 392: a reply reads what it answers, and a send's own copy is seen by Message-ID. */
export function defineSendReadsConformance(fresh: () => Promise<MailStore>): void {
  describe("A reply reads what it answers (plan 392)", () => {
    async function setup() {
      const store = await fresh();
      const [accountId] = await withAccounts(store, 1);
      const at = (n: number, read = false) => msg({ accountId: accountId!, date: NOW - 10_000 + n * 1000, providerMsgId: `a-${n}`, providerThreadId: "t", isRead: read, rfcMessageId: `a-${n}@x.test` });
      // one, two and four unread; three read; four came after the message answered
      await store.sync.ingest([at(1), at(2), at(3, true), at(4)], { applyFilters: false, now: NOW, classifier: null });
      const thread = await threadOf(store, "a-1");
      const ids = async () => new Map((await store.debug.snapshot()).messages.filter((m) => m.threadId === thread).map((m) => [m.providerMsgId, m] as const));
      const answered = (await ids()).get("a-3")!.id;
      const send = (over: Partial<Parameters<MailStore["compose"]["queueSend"]>[0]> = {}) => store.compose.queueSend({ accountId: accountId!, to: [ana], cc: [], bcc: [], subject: "Re: hello", bodyText: "Thanks", inReplyToMessageId: answered, recordReply: false, now: NOW, ...over });
      return { store, accountId: accountId!, thread, ids, send };
    }

    it("reads the unread messages up to the answered one, with their ops, and leaves a later one unread", async () => {
      const { store, thread, ids, send } = await setup();
      const q = await send({ readAnswered: true });
      const after = await ids();
      expect(after.get("a-1")!.isRead).toBe(true);
      expect(after.get("a-2")!.isRead).toBe(true);
      expect(after.get("a-4")!.isRead).toBe(false);
      expect(q.read?.threadIds).toEqual([thread]);
      expect(q.read?.opIds.length).toBe(1);
      const op = (await store.ops.get(q.read!.opIds[0]!))!;
      expect(op.kind).toBe("markRead");
      // the op names only the messages read, never the later one
      expect((JSON.parse(op.target_json) as { messageIds: number[] }).messageIds.sort()).toEqual([after.get("a-1")!.id, after.get("a-2")!.id].sort());
    });

    it("reads nothing without the option, for a new message, or when all is read", async () => {
      const { ids, send } = await setup();
      expect((await send()).read).toBeUndefined();
      expect([...(await ids()).values()].filter((m) => !m.isRead).length).toBe(3);
      expect((await send({ inReplyToMessageId: undefined, subject: "New", readAnswered: true })).read).toBeUndefined();
      expect([...(await ids()).values()].filter((m) => !m.isRead).length).toBe(3);
      await send({ readAnswered: true });
      // a second reply finds nothing left to read
      const again = await send({ readAnswered: true });
      expect(again.read?.opIds ?? []).toEqual([]);
      expect(again.read?.threadIds ?? []).toEqual([]);
    });
  });

  describe("A send's copy seen by Message-ID (plan 392)", () => {
    it("counts a provider's copy of the send, never its own local row or a draft", async () => {
      const store = await fresh();
      const [accountId] = await withAccounts(store, 1);
      const q = await store.compose.queueSend({ accountId: accountId!, to: [ana], cc: [], bcc: [], subject: "Hello", bodyText: "Hi", recordReply: false, now: NOW });
      const messageId = (JSON.parse((await store.ops.get(q.opId))!.payload_json) as { messageId: string }).messageId;
      // only the local row so far
      expect(await store.ops.sentSeen(q.opId)).toBe(false);
      // a draft with the same Message-ID isn't a sent copy
      await store.sync.ingest([msg({ accountId: accountId!, providerMsgId: "d-1", providerThreadId: "d", rfcMessageId: messageId, isDraft: true, date: NOW })], { applyFilters: false, now: NOW, classifier: null });
      expect(await store.ops.sentSeen(q.opId)).toBe(false);
      // the server's copy (its own row, or the local one adopted) is
      await store.sync.ingest([msg({ accountId: accountId!, providerMsgId: "s-1", providerThreadId: "s", rfcMessageId: messageId, isSent: true, isRead: true, date: NOW })], { applyFilters: false, now: NOW, classifier: null });
      expect(await store.ops.sentSeen(q.opId)).toBe(true);
      expect(await store.ops.sentSeen("no-such-op")).toBe(false);
    });

    it("a send completes when a copy synced meanwhile already holds its server key (Codex critique #5)", async () => {
      const store = await fresh();
      const [accountId] = await withAccounts(store, 1);
      const q = await store.compose.queueSend({ accountId: accountId!, to: [ana], cc: [], bcc: [], subject: "Hello", bodyText: "Hi", recordReply: false, now: NOW });
      await store.ops.claimReady(NOW, 20);
      await store.sync.ingest([msg({ accountId: accountId!, providerMsgId: "srv-1", providerThreadId: "s", rfcMessageId: "other@x.test", isSent: true, isRead: true, date: NOW })], { applyFilters: false, now: NOW, classifier: null });
      await store.ops.complete(q.opId, { providerMsgId: "srv-1" }, NOW);
      expect((await store.ops.get(q.opId))?.state).toBe("succeeded");
      const rows = (await store.debug.snapshot()).messages;
      expect(rows.filter((m) => m.providerMsgId === "srv-1")).toHaveLength(1);
      expect(rows.find((m) => m.id === q.messageId)?.providerMsgId).toMatch(/^local:/);
    });
  });
}
