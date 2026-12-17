import { describe, expect, it } from "vitest";
import type { MailStore } from "../mail-store";
import { msg, threadOf, withAccounts } from "./fixtures";

const NOW = Date.UTC(2026, 9, 31, 15, 30);
const HOUR = 3_600_000;
const CAP = { count: 10, bytes: 1e6 };

/**
 * Plan 94: a draft's scheduled send. Put only on the draft as prepared
 * (generation and revision), under a cap; listed with its draft's
 * recipients and subject, soonest first; rescheduled, deleted, gone with its
 * draft (and its account), and durable.
 */
export function defineScheduledConformance(fresh: () => Promise<MailStore>, reopen: (store: MailStore) => Promise<MailStore>): void {
  describe("scheduled sends (plan 94)", () => {
    async function setup() {
      const store = await fresh();
      const [a] = await withAccounts(store, 1);
      const draft = async (subject: string) => (await store.drafts.save({ accountId: a!, to: [{ name: "Ana", email: "ana@friends.com" }], cc: [], subject, bodyText: "hola" }, NOW))!;
      return { store, a: a!, draft };
    }
    const row = (d: { id: number; generation?: string; revision: number }, sendAt: number, paramsJson = `{"subject":"x"}`) => ({ draftId: d.id, generation: d.generation ?? "", revision: d.revision, sendAt, setAt: NOW, paramsJson });

    it("puts, lists soonest first with the draft's fields, reads its params, and survives a reopen", async () => {
      const { store: s, a, draft } = await setup();
      expect(await s.scheduled.list()).toEqual([]);
      const one = await draft("One"), two = await draft("Two");
      expect(await s.scheduled.put(row(one, NOW + 2 * HOUR, `{"subject":"One"}`), CAP)).toBe("ok");
      expect(await s.scheduled.put(row(two, NOW + HOUR), CAP)).toBe("ok");
      const store = await reopen(s);
      expect(await store.scheduled.list()).toEqual([
        { draftId: two.id, sendAt: NOW + HOUR, setAt: NOW, accountId: a, threadId: null, mode: "new", to: [{ name: "Ana", email: "ana@friends.com" }], subject: "Two", error: null, retryAt: null, syncId: null, cancelAt: null, unlessAfter: null, syncRev: null, pubRev: null },
        { draftId: one.id, sendAt: NOW + 2 * HOUR, setAt: NOW, accountId: a, threadId: null, mode: "new", to: [{ name: "Ana", email: "ana@friends.com" }], subject: "One", error: null, retryAt: null, syncId: null, cancelAt: null, unlessAfter: null, syncRev: null, pubRev: null },
      ]);
      expect(await store.scheduled.get(one.id)).toEqual({ draftId: one.id, sendAt: NOW + 2 * HOUR, setAt: NOW, paramsJson: `{"subject":"One"}`, error: null, retryAt: null, syncId: null, syncRev: null, messageId: null, syncAcct: null, mintedAt: null, pubRev: null, cancelAt: null, unlessAfter: null, unlessId: null });
      expect(await store.scheduled.get(999_999)).toBeNull();
    });

    it("is stale for a missing draft or another revision or generation", async () => {
      const { store, a, draft } = await setup();
      const d = await draft("One");
      expect(await store.scheduled.put({ ...row(d, NOW), draftId: 999_999 }, CAP)).toBe("stale");
      expect(await store.scheduled.put({ ...row(d, NOW), revision: d.revision + 1 }, CAP)).toBe("stale");
      expect(await store.scheduled.put({ ...row(d, NOW), generation: "other" }, CAP)).toBe("stale");
      // edited after it was prepared: the prepared revision no longer matches
      const edited = (await store.drafts.save({ id: d.id, generation: d.generation, baseRevision: d.revision, accountId: a, to: [], cc: [], subject: "One!", bodyText: "x" }, NOW + 1))!;
      expect(edited.revision).not.toBe(d.revision);
      expect(await store.scheduled.put(row(d, NOW), CAP)).toBe("stale");
      expect(await store.scheduled.list()).toEqual([]);
    });

    it("refuses past the cap; replacing a draft's own doesn't count twice", async () => {
      const { store, draft } = await setup();
      const one = await draft("One"), two = await draft("Two");
      expect(await store.scheduled.put(row(one, NOW + HOUR), { count: 1, bytes: 1e6 })).toBe("ok");
      expect(await store.scheduled.put(row(two, NOW + HOUR), { count: 1, bytes: 1e6 })).toBe("full");
      expect(await store.scheduled.put(row(one, NOW + 3 * HOUR), { count: 1, bytes: 1e6 })).toBe("ok");
      expect((await store.scheduled.list()).map((s) => [s.draftId, s.sendAt])).toEqual([[one.id, NOW + 3 * HOUR]]);
    });

    it("counts the params' size against the byte cap", async () => {
      const { store, draft } = await setup();
      const one = await draft("One"), two = await draft("Two");
      expect(await store.scheduled.put(row(one, NOW, "x".repeat(60)), { count: 10, bytes: 100 })).toBe("ok");
      expect(await store.scheduled.put(row(two, NOW, "x".repeat(60)), { count: 10, bytes: 100 })).toBe("full");
      expect(await store.scheduled.put(row(one, NOW, "x".repeat(90)), { count: 10, bytes: 100 })).toBe("ok");
    });

    it("counts the budget in UTF-16 units in both stores (an emoji is two)", async () => {
      const { store, draft } = await setup();
      const one = await draft("One"), two = await draft("Two");
      // 30 emoji: 60 units, 30 SQLite characters
      expect(await store.scheduled.put(row(one, NOW, "😀".repeat(30)), { count: 10, bytes: 100 })).toBe("ok");
      expect(await store.scheduled.put(row(two, NOW, "😀".repeat(30)), { count: 10, bytes: 100 })).toBe("full");
    });

    it("notes a failure only on the moment it was for; a reschedule forgets it", async () => {
      const { store, draft } = await setup();
      const d = await draft("One");
      await store.scheduled.put(row(d, NOW), CAP);
      const tried = (await store.scheduled.get(d.id))!;
      expect(await store.scheduled.fail({ ...tried, sendAt: NOW + 1 }, "nope", NOW + HOUR)).toBe(false);
      expect(await store.scheduled.fail(tried, "Sent folder full", NOW + HOUR)).toBe(true);
      expect(await store.scheduled.list()).toMatchObject([{ draftId: d.id, sendAt: NOW, error: "Sent folder full", retryAt: NOW + HOUR }]);
      await store.scheduled.reschedule(d.id, NOW + 2 * HOUR);
      expect(await store.scheduled.list()).toMatchObject([{ draftId: d.id, sendAt: NOW + 2 * HOUR, error: null, retryAt: null }]);
    });

    it("queueSend sends only the schedule it prepared, and takes its row with the draft", async () => {
      const { store, a, draft } = await setup();
      const d = await draft("One");
      await store.scheduled.put(row(d, NOW), CAP);
      const old = (await store.scheduled.get(d.id))!;
      await store.scheduled.delete(d.id);
      const send = (scheduled: typeof old) => store.compose.queueSend({ accountId: a, to: [{ name: "Ana", email: "ana@friends.com" }], cc: [], bcc: [], subject: "One", bodyText: "hola", draftId: d.id, draftGeneration: d.generation, draftRevision: d.revision, recordReply: true, scheduled, now: NOW });
      await expect(send(old)).rejects.toMatchObject({ code: "STALE", details: { reason: "unscheduled" } });
      await store.scheduled.put(row(d, NOW + HOUR), CAP);
      await expect(send(old)).rejects.toMatchObject({ code: "STALE", details: { reason: "unscheduled" } });
      expect((await store.drafts.list()).map((x) => x.id)).toEqual([d.id]);
      const current = (await store.scheduled.get(d.id))!;
      const replaced = { ...old, sendAt: current.sendAt, paramsJson: JSON.stringify({ sendAs: "old@example.test" }) };
      await expect(send(replaced)).rejects.toMatchObject({ code: "STALE", details: { reason: "unscheduled" } });
      expect(await store.scheduled.fail(replaced, "Old failure", NOW + HOUR)).toBe(false);
      expect(await store.scheduled.delete(d.id, replaced)).toBe(false);
      expect(await store.scheduled.get(d.id)).toEqual(current);
      await expect(send(current)).resolves.toMatchObject({ opId: expect.any(String) });
      expect(await store.drafts.list()).toEqual([]);
      expect(await store.scheduled.list()).toEqual([]);
      expect(await store.scheduled.get(d.id)).toBeNull();
    });

    it("reschedules and deletes; both say whether there was one", async () => {
      const { store, draft } = await setup();
      const d = await draft("One");
      expect(await store.scheduled.reschedule(d.id, NOW)).toBe(false);
      await store.scheduled.put(row(d, NOW + HOUR), CAP);
      expect(await store.scheduled.reschedule(d.id, NOW + 5 * HOUR)).toBe(true);
      expect((await store.scheduled.get(d.id))?.sendAt).toBe(NOW + 5 * HOUR);
      expect(await store.scheduled.delete(d.id)).toBe(true);
      expect(await store.scheduled.delete(d.id)).toBe(false);
      // the draft itself stays
      expect((await store.drafts.list()).map((x) => x.id)).toEqual([d.id]);
    });

    describe("only if they haven't replied (plan 435)", () => {
      const ANA = { name: "Ana", email: "ana@friends.com" };
      async function conversation() {
        const { store, a } = await setup();
        const me = (await store.accounts.list()).find((x) => x.id === a)!.email;
        const ingest = async (over: Parameters<typeof msg>[0]) => (await store.sync.ingest([msg(over)], { applyFilters: false, now: NOW, classifier: null })).inserted[0]!;
        const q = await ingest({ accountId: a, rfcMessageId: "q@friends.com", providerMsgId: "q", providerThreadId: "t1", from: ANA, to: [{ name: "Me", email: me }], subject: "Contract", date: NOW - 10 * HOUR });
        // a Spam one, newer: never the line
        await ingest({ accountId: a, rfcMessageId: "s@friends.com", providerThreadId: "t1", inReplyTo: "q@friends.com", from: ANA, subject: "Re: Contract", date: NOW - HOUR, isSpam: true, inInbox: false });
        const threadId = await threadOf(store, "q");
        const d = (await store.drafts.save({ accountId: a, threadId, mode: "reply", inReplyToMessageId: q, to: [ANA], cc: [], subject: "Re: Contract", bodyText: "Any news?" }, NOW))!;
        return { store, a, me, ingest, q, threadId, d };
      }

      it("keeps its conversation's newest date (Spam aside) and its newest message as its lines; a reschedule keeps them", async () => {
        const { store, q, d } = await conversation();
        expect(await store.scheduled.put({ ...row(d, NOW + HOUR), unlessReply: true }, CAP)).toBe("ok");
        expect(await store.scheduled.get(d.id)).toMatchObject({ unlessAfter: NOW - 10 * HOUR, unlessId: expect.any(Number) });
        expect((await store.scheduled.get(d.id))!.unlessId!).toBeGreaterThanOrEqual(q);
        expect((await store.scheduled.list())[0]).toMatchObject({ draftId: d.id, unlessAfter: NOW - 10 * HOUR });
        expect(await store.scheduled.reschedule(d.id, NOW + 2 * HOUR)).toBe(true);
        expect(await store.scheduled.get(d.id)).toMatchObject({ unlessAfter: NOW - 10 * HOUR });
        // scheduled again without it: unconditional
        expect(await store.scheduled.put(row(d, NOW + HOUR), CAP)).toBe("ok");
        expect(await store.scheduled.get(d.id)).toMatchObject({ unlessAfter: null, unlessId: null });
      });

      it("finds someone else's later mail in the conversation, never Spam, Trash, sent mail, a draft or your own", async () => {
        const { store, a, me, ingest, threadId, d } = await conversation();
        await store.scheduled.put({ ...row(d, NOW + HOUR), unlessReply: true }, CAP);
        const lines = (await store.scheduled.get(d.id))!;
        const ask = { accountId: a, threadId, refs: [], after: lines.unlessAfter!, afterId: lines.unlessId! };
        expect(await store.scheduled.replies(ask)).toEqual([]);
        const thread = { accountId: a, providerThreadId: "t1", inReplyTo: "q@friends.com", references: ["q@friends.com"], subject: "Re: Contract", date: NOW };
        await ingest({ ...thread, rfcMessageId: "spam2@friends.com", from: ANA, isSpam: true, inInbox: false });
        await ingest({ ...thread, rfcMessageId: "trash@friends.com", from: ANA, isTrash: true, inInbox: false });
        await ingest({ ...thread, rfcMessageId: "sent@example.com", from: { name: "Me", email: me }, to: [ANA], isSent: true });
        const alias = { name: "Studio", email: "studio@brand.test", isDefault: false };
        await store.accounts.update(a, { sendAs: [alias] });
        await ingest({ ...thread, rfcMessageId: "alias@brand.test", from: alias, to: [ANA] });
        await ingest({ ...thread, rfcMessageId: "own@example.com", from: { name: "Me", email: me }, to: [ANA] });
        expect(await store.scheduled.replies(ask)).toEqual([]);
        await ingest({ ...thread, rfcMessageId: "a@friends.com", from: ANA, date: NOW + 1 });
        // dated before the line, but in after it was scheduled: by its row here
        await ingest({ ...thread, rfcMessageId: "old@friends.com", from: { name: "Bea", email: "bea@friends.com" }, date: NOW - 20 * HOUR, bulk: true });
        expect(await store.scheduled.replies(ask)).toEqual([
          { name: "Bea", email: "bea@friends.com", subject: "Re: Contract", bulk: true, date: NOW - 20 * HOUR },
          { name: "Ana", email: "ana@friends.com", subject: "Re: Contract", bulk: false, date: NOW + 1 },
        ]);
        // by date alone (another device's), the old one isn't seen
        expect((await store.scheduled.replies({ ...ask, afterId: undefined }))!.map((r) => r.email)).toEqual(["ana@friends.com"]);
        // by Message-ID, from another device: the conversation holding it; one that isn't here at all: null
        expect((await store.scheduled.replies({ accountId: a, threadId: null, refs: ["q@friends.com"], after: lines.unlessAfter! }))!.map((r) => r.email)).toEqual(["ana@friends.com"]);
        expect(await store.scheduled.replies({ accountId: a, threadId: null, refs: ["nowhere@friends.com"], after: 0 })).toBeNull();
      });
    });

    it("goes with its draft, and with its account", async () => {
      const { store: s, a, draft } = await setup();
      const one = await draft("One"), two = await draft("Two");
      await s.scheduled.put(row(one, NOW + HOUR), CAP);
      await s.scheduled.put(row(two, NOW + HOUR), CAP);
      await s.drafts.delete(one.id, one.generation);
      expect((await s.scheduled.list()).map((x) => x.draftId)).toEqual([two.id]);
      await s.accounts.remove(a);
      expect(await s.scheduled.list()).toEqual([]);
      const store = await reopen(s);
      expect(await store.scheduled.list()).toEqual([]);
      expect(await store.scheduled.get(two.id)).toBeNull();
    });
  });
}
