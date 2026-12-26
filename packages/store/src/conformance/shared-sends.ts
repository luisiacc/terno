import { describe, expect, it } from "vitest";
import type { MailStore } from "../mail-store";
import { msg, withAccounts } from "./fixtures";

const NOW = Date.UTC(2026, 11, 11, 9, 0);
const HOUR = 3_600_000;
const CAP = { count: 10, bytes: 1e6 };
const SEND = "AAAAAAAAAAAAAAAAAAAAAA";
const ANA = { name: "Ana", email: "ana@friends.com" };
const ACCT = "terno-acct-1";
const shareAs = (syncRev: number, messageId: string) => ({ syncId: SEND, syncRev, messageId, acct: ACCT, mintedAt: NOW });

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
    const remote = (a: number, revision = 1, sendAt = NOW + HOUR) => ({ sendId: SEND, acct: ACCT, accountId: a, revision, sendAt, recordJson: `{"rev":${revision}}` });
    const send = (store: MailStore, a: number, over: Partial<Parameters<MailStore["compose"]["queueSend"]>[0]> = {}) =>
      store.compose.queueSend({ accountId: a, to: [ANA], cc: [], bcc: [], subject: "Lunch", bodyText: "Friday?", recordReply: false, now: NOW, ...over });

    it("keeps a shared send's sync id and Message-ID when scheduled again, and raises its revision with each new moment", async () => {
      const { store: s, a } = await setup();
      const d = (await s.drafts.save({ accountId: a, to: [ANA], cc: [], subject: "Lunch", bodyText: "Friday?" }, NOW))!;
      const row = { draftId: d.id, generation: d.generation ?? "", revision: d.revision, sendAt: NOW + HOUR, setAt: NOW, paramsJson: "{}" };
      expect(await s.scheduled.put(row, CAP)).toBe("ok");
      expect(await s.scheduled.share(d.id, shareAs(1, "abc@friends.com"))).toBe(true);
      expect(await s.scheduled.share(999_999, null)).toBe(false);
      expect(await s.scheduled.reschedule(d.id, NOW + 2 * HOUR)).toBe(true);
      expect(await s.scheduled.get(d.id)).toMatchObject({ syncId: SEND, syncRev: 2, messageId: "abc@friends.com" });
      expect(await s.scheduled.put({ ...row, sendAt: NOW + 3 * HOUR }, CAP)).toBe("ok");
      const store = await reopen(s);
      expect(await store.scheduled.get(d.id)).toMatchObject({ sendAt: NOW + 3 * HOUR, syncId: SEND, syncRev: 3, messageId: "abc@friends.com", syncAcct: ACCT, mintedAt: NOW });
      expect((await store.scheduled.list())[0]).toMatchObject({ draftId: d.id, syncId: SEND });
      // local again: a reschedule leaves no revision behind
      await store.scheduled.share(d.id, null);
      await store.scheduled.reschedule(d.id, NOW + 4 * HOUR);
      expect(await store.scheduled.get(d.id)).toMatchObject({ syncId: null, syncRev: null, messageId: null, syncAcct: null, mintedAt: null, pubRev: null });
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
      const claim = { sendId: SEND, acct: ACCT, accountId: a, revision: 1, attempt: "first", at: NOW };
      expect(await s.sharedSends.reports.begin(claim)).toEqual({ ...claim, opId: null, outcome: null, detail: null });
      // not queued yet: a new claim replaces it
      expect(await s.sharedSends.reports.begin({ ...claim, attempt: "second" })).toMatchObject({ attempt: "second", opId: null });
      await s.sharedSends.put(remote(a), NOW);
      const q = await send(s, a, { shared: { sendId: SEND, revision: 1 }, messageId: "x1@friends.com" });
      expect(await s.sharedSends.reports.begin({ ...claim, attempt: "third" })).toMatchObject({ attempt: "second", opId: q.opId });
      const store = await reopen(s);
      expect(await store.sharedSends.reports.byOp(q.opId)).toMatchObject({ sendId: SEND, attempt: "second" });
      expect(await store.sharedSends.reports.byOp("nope")).toBeNull();
      // queued: only its op settles it (plan 575)
      expect(await store.sharedSends.reports.settle(SEND, "givenBack", "attachments.tooLarge")).toBe(false);
      expect(await store.sharedSends.reports.get(SEND)).toMatchObject({ opId: q.opId, outcome: null });
      expect(await store.sharedSends.reports.delete(SEND)).toBe(true);
      // never queued: given back once, its attempt kept until it's reported, and nothing goes under it from then
      await store.sharedSends.reports.begin({ ...claim, attempt: "fourth" });
      await store.sharedSends.put(remote(a), NOW);
      expect(await store.sharedSends.reports.settle(SEND, "givenBack", "attachments.tooLarge")).toBe(true);
      expect(await store.sharedSends.reports.settle(SEND, "sent", null)).toBe(false);
      expect(await store.sharedSends.reports.begin({ ...claim, attempt: "fifth" })).toMatchObject({ attempt: "fourth", outcome: "givenBack" });
      await expect(send(store, a, { shared: { sendId: SEND, revision: 1 }, messageId: "x1@friends.com" })).rejects.toMatchObject({ code: "STALE", details: { reason: "unscheduled" } });
      expect(await store.sharedSends.reports.list()).toEqual([{ sendId: SEND, acct: ACCT, accountId: a, revision: 1, attempt: "fourth", opId: null, outcome: "givenBack", detail: "attachments.tooLarge", at: NOW }]);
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
      await store.sharedSends.reports.begin({ sendId: SEND, acct: ACCT, accountId: a, revision: 2, attempt: "x", at: NOW });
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
      await store.scheduled.share(d.id, shareAs(1, "own@friends.com"));
      const scheduled = (await store.scheduled.get(d.id))!;
      const go = () => send(store, a, { draftId: d.id, draftGeneration: d.generation, draftRevision: d.revision, scheduled, shared: { sendId: SEND }, messageId: "own@friends.com" });
      await expect(go()).rejects.toMatchObject({ code: "STALE", details: { reason: "unscheduled" } });
      await store.sharedSends.reports.begin({ sendId: SEND, acct: ACCT, accountId: a, revision: 1, attempt: "x", at: NOW });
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
  
    // ───────────────────────────── Astra's review ─────────────────────────────

    async function scheduledShared(store: MailStore, a: number, sendAt = NOW + HOUR) {
      const d = (await store.drafts.save({ accountId: a, to: [ANA], cc: [], subject: "Lunch", bodyText: "Friday?" }, NOW))!;
      const params = JSON.stringify({ draftGeneration: d.generation ?? "", draftRevision: d.revision });
      expect(await store.scheduled.put({ draftId: d.id, generation: d.generation ?? "", revision: d.revision, sendAt, setAt: NOW, paramsJson: params }, CAP)).toBe("ok");
      expect(await store.scheduled.share(d.id, shareAs(1, "own@friends.com"))).toBe(true);
      return d;
    }

    it("7: knows the revision the server took; a new moment or scheduling again needs it published again", async () => {
      const { store: s, a } = await setup();
      const d = await scheduledShared(s, a);
      expect(await s.scheduled.get(d.id)).toMatchObject({ syncRev: 1, pubRev: null });
      expect(await s.scheduled.published(d.id, "BBBBBBBBBBBBBBBBBBBBBB", 1)).toBe(false);
      expect(await s.scheduled.published(d.id, SEND, 2)).toBe(false);
      expect(await s.scheduled.published(d.id, SEND, 1)).toBe(true);
      const store = await reopen(s);
      expect(await store.scheduled.get(d.id)).toMatchObject({ syncRev: 1, pubRev: 1 });
      await store.scheduled.reschedule(d.id, NOW + 2 * HOUR);
      expect(await store.scheduled.get(d.id)).toMatchObject({ syncRev: 2, pubRev: 1, syncAcct: ACCT, mintedAt: NOW });
      // plan 449 (Codex review 11): the list says both, without the send's whole message
      expect((await store.scheduled.list()).find((x) => x.draftId === d.id)).toMatchObject({ syncRev: 2, pubRev: 1 });
    });

    it("2: a plain send of a shared scheduled draft is refused, whatever asks; only its own claim sends it, and never while its cancel waits", async () => {
      const { store, a } = await setup();
      const d = await scheduledShared(store, a);
      const plain = { draftId: d.id, draftGeneration: d.generation, draftRevision: d.revision };
      await expect(send(store, a, plain)).rejects.toMatchObject({ code: "STALE", details: { reason: "shared" } });
      await expect(send(store, a, { ...plain, scheduled: (await store.scheduled.get(d.id))! })).rejects.toMatchObject({ code: "STALE", details: { reason: "shared" } });
      await store.sharedSends.reports.begin({ sendId: "BBBBBBBBBBBBBBBBBBBBBB", acct: ACCT, accountId: a, revision: 1, attempt: "y", at: NOW });
      await expect(send(store, a, { ...plain, shared: { sendId: "BBBBBBBBBBBBBBBBBBBBBB" } })).rejects.toMatchObject({ code: "STALE", details: { reason: "shared" } });
      await store.sharedSends.reports.begin({ sendId: SEND, acct: ACCT, accountId: a, revision: 1, attempt: "x", at: NOW });
      expect(await store.scheduled.cancelLater(d.id, SEND, NOW + 5)).toBe(true);
      await expect(send(store, a, { ...plain, shared: { sendId: SEND } })).rejects.toMatchObject({ code: "STALE", details: { reason: "shared" } });
      expect(await store.ops.recent(10)).toEqual([]);
      expect(await store.scheduled.get(d.id)).toMatchObject({ cancelAt: NOW + 5 });
    });

    it("3: a cancel kept for the server is listed, survives a reopen, and the first one stays", async () => {
      const { store: s, a } = await setup();
      const d = await scheduledShared(s, a);
      expect(await s.scheduled.cancelLater(d.id, "BBBBBBBBBBBBBBBBBBBBBB", NOW + 5)).toBe(false);
      expect(await s.scheduled.cancelLater(d.id, SEND, NOW + 5)).toBe(true);
      expect(await s.scheduled.cancelLater(d.id, SEND, NOW + 9)).toBe(true);
      const store = await reopen(s);
      expect(await store.scheduled.get(d.id)).toMatchObject({ cancelAt: NOW + 5 });
      expect((await store.scheduled.list())[0]).toMatchObject({ draftId: d.id, cancelAt: NOW + 5 });
      // local again: nothing to cancel
      await store.scheduled.share(d.id, null);
      expect(await store.scheduled.get(d.id)).toMatchObject({ cancelAt: null });
    });

    it("11: the server's word settles only the send it was about: a replacement stays, and a sent one takes its draft only as scheduled", async () => {
      const { store, a } = await setup();
      const d = await scheduledShared(store, a);
      expect(await store.scheduled.settle(d.id, "BBBBBBBBBBBBBBBBBBBBBB", "sent")).toBe(false);
      expect(await store.scheduled.get(d.id)).not.toBeNull();
      expect(await store.scheduled.settle(d.id, SEND, "back")).toBe(true);
      expect(await store.scheduled.get(d.id)).toBeNull();
      expect((await store.drafts.list()).map((x) => x.id)).toContain(d.id);
      expect(await store.sharedSends.cancels.list()).toEqual([]);
      // scheduled, then edited (a draft again) and scheduled again as another send: the old one's sent word leaves both alone
      const e = await scheduledShared(store, a);
      const edited = (await store.drafts.save({ id: e.id, generation: e.generation, baseRevision: e.revision, accountId: a, to: [ANA], cc: [], subject: "Lunch!", bodyText: "Saturday?" }, NOW + 1))!;
      expect(await store.scheduled.settle(e.id, SEND, "sent")).toBe(false);
      expect((await store.drafts.list()).find((x) => x.id === e.id)).toMatchObject({ revision: edited.revision });
      // the draft changed under a row that's still that send (never by Terno, but never taken either)
      const f = await scheduledShared(store, a);
      expect(await store.scheduled.settle(f.id, SEND, "sent")).toBe(true);
      expect((await store.drafts.list()).map((x) => x.id)).not.toContain(f.id);
    });

    it("6: a shared scheduled send that goes with its draft's edit, its deletion or its schedule leaves its cancel for the server; sent or settled, none", async () => {
      const { store: s, a } = await setup();
      const edited = await scheduledShared(s, a);
      await s.drafts.save({ id: edited.id, generation: edited.generation, baseRevision: edited.revision, accountId: a, to: [ANA], cc: [], subject: "Lunch!", bodyText: "Saturday?" }, NOW + 1);
      // an edit unschedules it in the same transaction
      expect(await s.scheduled.get(edited.id)).toBeNull();
      expect(await s.sharedSends.cancels.list()).toEqual([{ sendId: SEND, acct: ACCT }]);
      expect(await s.sharedSends.cancels.delete(SEND)).toBe(true);
      const deleted = await scheduledShared(s, a);
      await s.drafts.delete(deleted.id, deleted.generation ?? "", deleted.revision);
      expect(await s.sharedSends.cancels.list()).toEqual([{ sendId: SEND, acct: ACCT }]);
      await s.sharedSends.cancels.delete(SEND);
      const dropped = await scheduledShared(s, a);
      expect(await s.scheduled.delete(dropped.id)).toBe(true);
      const store = await reopen(s);
      expect(await store.sharedSends.cancels.list()).toEqual([{ sendId: SEND, acct: ACCT }]);
      await store.sharedSends.cancels.delete(SEND);
      // a stale delete of the draft takes nothing and keeps nothing
      const kept = await scheduledShared(store, a);
      await expect(store.drafts.delete(kept.id, kept.generation ?? "", kept.revision + 1)).rejects.toMatchObject({ code: "STALE" });
      expect(await store.sharedSends.cancels.list()).toEqual([]);
      // sent under its claim: no cancel
      await store.sharedSends.reports.begin({ sendId: SEND, acct: ACCT, accountId: a, revision: 1, attempt: "x", at: NOW });
      await send(store, a, { draftId: kept.id, draftGeneration: kept.generation, draftRevision: kept.revision, scheduled: (await store.scheduled.get(kept.id))!, shared: { sendId: SEND }, messageId: "own@friends.com" });
      expect(await store.scheduled.get(kept.id)).toBeNull();
      expect(await store.sharedSends.cancels.list()).toEqual([]);
      // taken back to send alone: none
      const local = await scheduledShared(store, a);
      await store.scheduled.share(local.id, null);
      await store.scheduled.delete(local.id);
      expect(await store.sharedSends.cancels.list()).toEqual([]);
    });

    it("9: a send queued under a claim settles its claim in the transaction that ends its op: sent, or given back for good (a retry leaves it)", async () => {
      const { store, a } = await setup();
      const queue = async (sendId: string) => {
        await store.sharedSends.put({ ...remote(a), sendId }, NOW);
        await store.sharedSends.reports.begin({ sendId, acct: ACCT, accountId: a, revision: 1, attempt: "x", at: NOW });
        return send(store, a, { shared: { sendId, revision: 1 }, messageId: `${sendId}@friends.com` });
      };
      const went = await queue(SEND);
      const failed = await queue("BBBBBBBBBBBBBBBBBBBBBB");
      await store.ops.claimReady(NOW, 20);
      await store.ops.complete(went.opId, { providerMsgId: "g-1" }, NOW);
      expect(await store.sharedSends.reports.get(SEND)).toMatchObject({ outcome: "sent", detail: null });
      await store.ops.fail(failed.opId, "Mailbox busy", true, NOW);
      expect(await store.sharedSends.reports.get("BBBBBBBBBBBBBBBBBBBBBB")).toMatchObject({ outcome: null });
      await store.ops.claimReady(NOW + HOUR, 20);
      await store.ops.fail(failed.opId, "The recipient's server refused it.", false, NOW + HOUR);
      expect(await store.sharedSends.reports.get("BBBBBBBBBBBBBBBBBBBBBB")).toMatchObject({ outcome: "givenBack", detail: "The recipient's server refused it." });
    });
  });
}
