import { describe, expect, it } from "vitest";
import type { MailStore } from "../mail-store";
import { msg, withAccounts } from "./fixtures";

const NOW = Date.UTC(2026, 11, 11, 9, 0);
const HOUR = 3_600_000;
const CAP = { count: 10, bytes: 1e6 };
const SEND = "AAAAAAAAAAAAAAAAAAAAAA";
const ANA = { name: "Ana", email: "ana@friends.com" };

/**
 * Plan 371: a scheduled send kept by every device. The scheduling device's row keeps its sync id, revision and
 * Message-ID; another device's send is a row of its own (newer revisions only); each claim is kept before it's asked and
 * linked to the send it queued in that send's transaction; queueSend sends a shared send only under a claim kept here,
 * with the Message-ID and threading it was given.
 */
export function defineSharedSendsConformance(fresh: () => Promise<MailStore>, reopen: (store: MailStore) => Promise<MailStore>): void {
  describe("shared scheduled sends (plan 371)", () => {
    async function setup() {
      const store = await fresh();
      const [a] = await withAccounts(store, 1);
      return { store, a: a! };
    }
    const remote = (a: number, revision = 1, sendAt = NOW + HOUR) => ({ sendId: SEND, accountId: a, revision, sendAt, recordJson: `{"rev":${revision}}` });
    const send = (store: MailStore, a: number, over: Partial<Parameters<MailStore["compose"]["queueSend"]>[0]> = {}) =>
      store.compose.queueSend({ accountId: a, to: [ANA], cc: [], bcc: [], subject: "Lunch", bodyText: "Friday?", recordReply: false, now: NOW, ...over });

    it("keeps a shared send's sync id and Message-ID when scheduled again, and raises its revision with each new moment", async () => {
      const { store: s, a } = await setup();
      const d = (await s.drafts.save({ accountId: a, to: [ANA], cc: [], subject: "Lunch", bodyText: "Friday?" }, NOW))!;
      const row = { draftId: d.id, generation: d.generation ?? "", revision: d.revision, sendAt: NOW + HOUR, setAt: NOW, paramsJson: "{}" };
      expect(await s.scheduled.put(row, CAP)).toBe("ok");
      expect(await s.scheduled.share(d.id, { syncId: SEND, syncRev: 1, messageId: "abc@friends.com" })).toBe(true);
      expect(await s.scheduled.share(999_999, null)).toBe(false);
      expect(await s.scheduled.reschedule(d.id, NOW + 2 * HOUR)).toBe(true);
      expect(await s.scheduled.get(d.id)).toMatchObject({ syncId: SEND, syncRev: 2, messageId: "abc@friends.com" });
      expect(await s.scheduled.put({ ...row, sendAt: NOW + 3 * HOUR }, CAP)).toBe("ok");
      const store = await reopen(s);
      expect(await store.scheduled.get(d.id)).toMatchObject({ sendAt: NOW + 3 * HOUR, syncId: SEND, syncRev: 3, messageId: "abc@friends.com" });
      expect((await store.scheduled.list())[0]).toMatchObject({ draftId: d.id, syncId: SEND });
      // local again: a reschedule leaves no revision behind
      await store.scheduled.share(d.id, null);
      await store.scheduled.reschedule(d.id, NOW + 4 * HOUR);
      expect(await store.scheduled.get(d.id)).toMatchObject({ syncId: null, syncRev: null, messageId: null });
    });

    it("holds another device's send at its newest revision only, for an account held here, and drops it with the account", async () => {
      const { store: s, a } = await setup();
      expect(await s.sharedSends.put(remote(999_999), NOW)).toBe(false);
      expect(await s.sharedSends.put(remote(a, 2), NOW)).toBe(true);
      expect(await s.sharedSends.put(remote(a, 2, NOW), NOW + 1)).toBe(false);
      expect(await s.sharedSends.put(remote(a, 1), NOW + 1)).toBe(false);
      const store = await reopen(s);
      expect(await store.sharedSends.list()).toEqual([{ ...remote(a, 2), updatedAt: NOW }]);
      expect(await store.sharedSends.put(remote(a, 3, NOW + 2 * HOUR), NOW + 5)).toBe(true);
      expect(await store.sharedSends.get(SEND)).toEqual({ ...remote(a, 3, NOW + 2 * HOUR), updatedAt: NOW + 5 });
      expect(await store.sharedSends.get("BBBBBBBBBBBBBBBBBBBBBB")).toBeNull();
      await store.accounts.remove(a);
      expect(await store.sharedSends.list()).toEqual([]);
    });

    it("keeps a claim before it's asked; one already queued keeps its own attempt; settles once", async () => {
      const { store: s, a } = await setup();
      const claim = { sendId: SEND, accountId: a, revision: 1, attempt: "first", at: NOW };
      expect(await s.sharedSends.reports.begin(claim)).toEqual({ ...claim, opId: null, outcome: null, detail: null });
      // not queued yet: a new claim replaces it
      expect(await s.sharedSends.reports.begin({ ...claim, attempt: "second" })).toMatchObject({ attempt: "second", opId: null });
      await s.sharedSends.put(remote(a), NOW);
      const q = await send(s, a, { shared: { sendId: SEND, revision: 1 }, messageId: "x1@friends.com" });
      expect(await s.sharedSends.reports.begin({ ...claim, attempt: "third" })).toMatchObject({ attempt: "second", opId: q.opId });
      const store = await reopen(s);
      expect(await store.sharedSends.reports.byOp(q.opId)).toMatchObject({ sendId: SEND, attempt: "second" });
      expect(await store.sharedSends.reports.byOp("nope")).toBeNull();
      expect(await store.sharedSends.reports.settle(SEND, "givenBack", "attachments.tooLarge")).toBe(true);
      expect(await store.sharedSends.reports.settle(SEND, "sent", null)).toBe(false);
      expect(await store.sharedSends.reports.list()).toEqual([{ sendId: SEND, accountId: a, revision: 1, attempt: "second", opId: q.opId, outcome: "givenBack", detail: "attachments.tooLarge", at: NOW }]);
      expect(await store.sharedSends.reports.settle("BBBBBBBBBBBBBBBBBBBBBB", "sent", null)).toBe(false);
      expect(await store.sharedSends.reports.delete(SEND)).toBe(true);
      expect(await store.sharedSends.reports.get(SEND)).toBeNull();
    });

    it("sends another device's send without a draft only under a claim kept here, at the revision held, once, with its Message-ID and threading", async () => {
      const { store, a } = await setup();
      const shared = { sendId: SEND, revision: 2 };
      const threading = { inReplyTo: "root@friends.com", references: ["a@friends.com", "root@friends.com"], providerThreadId: "gmail-thread" };
      const go = () => send(store, a, { shared, messageId: "abc.123@friends.com", threading });
      await store.sharedSends.put(remote(a, 2), NOW);
      // no claim kept
      await expect(go()).rejects.toMatchObject({ code: "STALE", details: { reason: "unscheduled" } });
      await store.sharedSends.reports.begin({ sendId: SEND, accountId: a, revision: 2, attempt: "x", at: NOW });
      // a newer revision came in since the claim
      await store.sharedSends.put(remote(a, 3), NOW);
      await expect(go()).rejects.toMatchObject({ code: "STALE", details: { reason: "unscheduled" } });
      await expect(send(store, a, { shared: { sendId: SEND, revision: 3 }, messageId: "<not one>" })).rejects.toThrow();
      const q = await send(store, a, { shared: { sendId: SEND, revision: 3 }, messageId: "abc.123@friends.com", threading });
      const op = (await store.ops.get(q.opId))!;
      expect(JSON.parse(op.payload_json)).toMatchObject({ messageId: "abc.123@friends.com", ...threading });
      expect((await store.threads.get(q.threadId))?.messages.find((m) => m.id === q.messageId)).toBeTruthy();
      // the send is no longer one to send here; the claim names it
      expect(await store.sharedSends.get(SEND)).toBeNull();
      expect(await store.sharedSends.reports.get(SEND)).toMatchObject({ opId: q.opId });
      await expect(send(store, a, { shared: { sendId: SEND, revision: 3 }, messageId: "abc.124@friends.com", threading })).rejects.toMatchObject({ code: "STALE", details: { reason: "unscheduled" } });
    });

    it("sends this device's own shared send from its draft under its claim, once", async () => {
      const { store, a } = await setup();
      const d = (await store.drafts.save({ accountId: a, to: [ANA], cc: [], subject: "Lunch", bodyText: "Friday?" }, NOW))!;
      await store.scheduled.put({ draftId: d.id, generation: d.generation ?? "", revision: d.revision, sendAt: NOW, setAt: NOW, paramsJson: "{}" }, CAP);
      await store.scheduled.share(d.id, { syncId: SEND, syncRev: 1, messageId: "own@friends.com" });
      const go = () => send(store, a, { draftId: d.id, draftGeneration: d.generation, draftRevision: d.revision, scheduledAt: NOW, shared: { sendId: SEND }, messageId: "own@friends.com" });
      await expect(go()).rejects.toMatchObject({ code: "STALE", details: { reason: "unscheduled" } });
      await store.sharedSends.reports.begin({ sendId: SEND, accountId: a, revision: 1, attempt: "x", at: NOW });
      const q = await go();
      expect(JSON.parse((await store.ops.get(q.opId))!.payload_json)).toMatchObject({ messageId: "own@friends.com" });
      expect(await store.scheduled.get(d.id)).toBeNull();
      expect(await store.sharedSends.reports.byOp(q.opId)).toMatchObject({ sendId: SEND });
    });

    it("works out a reply's threading as queueSend would, for the send's record", async () => {
      const { store, a } = await setup();
      const m = msg({ accountId: a, providerThreadId: "gmail-thread", rfcMessageId: "root@friends.com", references: ["a@friends.com"] });
      const id = (await store.sync.ingest([m], { applyFilters: false, now: NOW, classifier: null })).inserted[0]!;
      expect(await store.compose.threading({ accountId: a, subject: "Re: x", inReplyToMessageId: id })).toEqual({ inReplyTo: "root@friends.com", references: ["a@friends.com", "root@friends.com"], providerThreadId: "gmail-thread" });
      expect(await store.compose.threading({ accountId: a, subject: "New" })).toEqual({ inReplyTo: null, references: [], providerThreadId: null });
      await expect(store.compose.threading({ accountId: a, subject: "Re: x", inReplyToMessageId: 999_999 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });
  });
}
