import type { Address } from "@terno/core";
import { describe, expect, it } from "vitest";
import type { MailStore } from "../mail-store";
import { ingest, msg, withAccounts } from "./fixtures";

const NOW = Date.UTC(2026, 11, 8, 12);
const own: Address = { name: "", email: "me0@example.com" };
const terno: Address = { name: "Terno", email: "signin@staging.terno.app" };

/**
 * Plan 320 §4.7 item 6: a message the provider marked `ternoJoin` (a hidden join message) is dropped at ingest in both
 * stores: no row, no thread, nothing to search, count or hand the code watch; the rest of its batch lands as ever.
 */
export function defineJoinDropConformance(fresh: () => Promise<MailStore>): void {
  describe("hidden join messages dropped at ingest (plan 320 §4.7)", () => {
    it("writes no row for a marked message and stores its batch's others", async () => {
      const store = await fresh();
      const [a] = await withAccounts(store, 1);
      const r = await ingest(store, [
        msg({ accountId: a!, providerMsgId: "join", from: own, to: [own], subject: "Terno: adding a device joinneedle", bodyText: "Your Terno code is 123456. joinneedle", isTrash: true, inInbox: false, date: NOW - 1_000, ternoJoin: true }),
        msg({ accountId: a!, providerMsgId: "kept", from: terno, subject: "Your Terno code", bodyText: "Your Terno code is 654321. keptneedle", isTrash: true, inInbox: false, date: NOW - 2_000 }),
        msg({ accountId: a!, providerMsgId: "unread", from: own, to: [own], subject: "Unread joinneedle", bodyText: "Hello", isRead: false, inInbox: true, date: NOW - 3_000, ternoJoin: true }),
      ], NOW);
      expect(r.inserted).toHaveLength(1);
      const snapshot = await store.debug.snapshot();
      expect(snapshot.messages.map((m) => m.providerMsgId)).toEqual(["kept"]);
      expect(snapshot.threads).toHaveLength(1);
      expect((await store.threads.searchText({ query: "joinneedle", limit: 10, now: NOW })).items).toEqual([]);
      expect((await store.threads.searchText({ query: "keptneedle", limit: 10, now: NOW })).items).toHaveLength(1);
      expect((await store.threads.counts(NOW)).inboxUnread).toBe(0);
      // the code watch's lookup sees only the stored message, Trash included
      expect(await store.sync.latestCode({ accountId: a!, fromEmail: terno.email, since: NOW - 60_000, includeTrash: true })).toMatchObject({ code: "654321" });
      expect(await store.sync.latestCode({ accountId: a!, fromEmail: own.email, since: NOW - 60_000, includeTrash: true })).toBeNull();
    });

    it("a batch of only marked messages writes nothing", async () => {
      const store = await fresh();
      const [a] = await withAccounts(store, 1);
      const r = await ingest(store, [msg({ accountId: a!, providerMsgId: "only", from: own, to: [own], ternoJoin: true })], NOW);
      expect(r.inserted).toEqual([]);
      const snapshot = await store.debug.snapshot();
      expect(snapshot.messages).toEqual([]);
      expect(snapshot.threads).toEqual([]);
    });
  });
}
