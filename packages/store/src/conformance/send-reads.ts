import { describe, expect, it } from "vitest";
import type { MailStore } from "../mail-store";
import { msg, withAccounts } from "./fixtures";

const NOW = Date.UTC(2026, 11, 11, 12);
const ana = { name: "Ana", email: "ana@x.test" };

/** Plan 392: a send's own copy is seen by Message-ID. */
export function defineSendReadsConformance(fresh: () => Promise<MailStore>): void {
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
  });
}
