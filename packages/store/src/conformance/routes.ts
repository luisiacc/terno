import { describe, expect, it } from "vitest";
import type { DatedFinish, DatedWrite } from "../dated";
import type { WantedWrite } from "../what-matters";
import type { MailStore } from "../mail-store";
import { ROUTE_WINDOW_MS, ROUTES_MAX } from "../routes";
import type { IncomingMessage } from "../types";
import { msg, threadOf, withAccounts } from "./fixtures";

const NOW = Date.UTC(2026, 11, 16, 12);
const DAY = 86_400_000;
const me = { name: "Me", email: "me0@example.com" };
const route = { name: "Support", email: "support@terno.test" };
const marta = { name: "Marta", email: "marta@gmail.com" };

/**
 * Plan 484: an address that reaches an account (a forward, an alias) is learned from received mail to it alone from three
 * outside domains; it addresses the reader in the dated reading, is removable for good (and restorable, the Undo), and
 * queues a bounded repair of the mail read before it was known.
 */
export function defineRoutesConformance(fresh: () => Promise<MailStore>): void {
  describe("Addresses that reach you (plan 484)", () => {
    async function setup() {
      const store = await fresh();
      const [accountId, other] = await withAccounts(store, 2);
      const got = async (over: Partial<IncomingMessage> = {}, at = NOW, datedMail: { since: number | null } | null = null) => {
        const m = msg({ accountId: accountId!, to: [route], date: at - 60_000, ...over });
        const r = await store.sync.ingest([m], { applyFilters: false, now: at, classifier: null, ...(datedMail ? { datedMail } : {}) });
        return { id: r.inserted[0]!, thread: await threadOf(store, m.providerMsgId!), m };
      };
      /** mail to `to` from three outside domains: what learns it */
      const learn = async (to = route) => { for (const d of ["alpha.com", "beta.org", "gamma.co.uk"]) await got({ from: { name: "X", email: `x@mail.${d}` }, to: [to] }); };
      return { store, accountId: accountId!, other: other!, got, learn };
    }

    it("learns an address at its third outside domain, and only from mail to it alone", async () => {
      const { store, accountId, other, got } = await setup();
      await got({ from: { name: "A", email: "a@one.com" } });
      // the same domain again, a list, a group, your Cc, a colleague of its own domain, old mail, Spam: none counts
      await got({ from: { name: "A2", email: "a2@mail.one.com" } });
      await got({ from: { name: "L", email: "l@list.com" }, listId: "news.list.com" });
      await got({ from: { name: "G", email: "g@group.com" }, to: [route, { name: "Ops", email: "ops@terno.test" }] });
      await got({ from: { name: "C", email: "c@cc.com" }, cc: [me] });
      await got({ from: { name: "T", email: "t@terno.test" } });
      await got({ from: { name: "S", email: "s@spam.com" }, isSpam: true });
      await store.sync.ingest([msg({ accountId, from: { name: "Q", email: "q@ancient.com" }, to: [route], date: NOW - ROUTE_WINDOW_MS - DAY })], { applyFilters: false, now: NOW, classifier: null });
      await got({ from: { name: "B", email: "b@two.org" } });
      expect(await store.routes.of(accountId)).toEqual(new Set());
      await got({ from: { name: "Z", email: "z@three.co.uk" } });
      expect(await store.routes.of(accountId)).toEqual(new Set(["support@terno.test"]));
      // per account
      expect(await store.routes.of(other)).toEqual(new Set());
      expect(await store.routes.list()).toEqual([{ accountId, address: "support@terno.test", learnedAt: NOW, removedAt: null }]);
      expect(await store.routes.repairs.pending()).toEqual([{ accountId, address: "support@terno.test" }]);
      await store.routes.repairs.done(accountId, "support@terno.test");
      expect(await store.routes.repairs.pending()).toEqual([]);
    });

    it("the dated reading takes a route (and its plus tags) as the reader addressed", async () => {
      const { store, got, learn } = await setup();
      const before = await got({ from: { name: "Marta", email: "marta@gmail.com" } });
      expect((await store.dated.source(before.id))!.readerIn).toBe("none");
      await learn();
      expect(await store.dated.source(before.id)).toMatchObject({ readerIn: "to", readerKeys: ["support@terno.test"] });
      // their promises to you read the same addressing (the Codex review, point 2)
      expect((await store.followups.owed.source(before.id))!.readerIn).toBe("to");
      const tagged = await got({ from: { name: "Marta", email: "marta@gmail.com" }, to: [{ name: "", email: "Support+billing@terno.test" }] });
      expect((await store.dated.source(tagged.id))!.readerIn).toBe("to");
      const copied = await got({ from: { name: "Ana", email: "ana@acme.com" }, to: [{ name: "Bo", email: "bo@acme.com" }], cc: [route] });
      expect(await store.dated.source(copied.id)).toMatchObject({ readerIn: "cc", readerKeys: ["support@terno.test"] });
    });

    it("a removed route stops counting and is never learned again; its Undo puts it back with its repair", async () => {
      const { store, accountId, got, learn } = await setup();
      await learn();
      const m = await got({ from: { name: "Marta", email: "marta@gmail.com" } });
      expect(await store.routes.remove(accountId, "Support@Terno.test", NOW + 1)).toBe(true);
      expect(await store.routes.remove(accountId, "support@terno.test", NOW + 2)).toBe(false);
      expect(await store.routes.of(accountId)).toEqual(new Set());
      expect(await store.routes.repairs.pending()).toEqual([]);
      expect((await store.dated.source(m.id))!.readerIn).toBe("none");
      expect((await store.routes.list())[0]).toMatchObject({ removedAt: NOW + 1 });
      for (const d of ["delta.com", "epsilon.com", "zeta.com"]) await got({ from: { name: "X", email: `x@${d}` } });
      expect(await store.routes.of(accountId)).toEqual(new Set());
      expect(await store.routes.restore(accountId, "support@terno.test")).toBe(true);
      expect(await store.routes.restore(accountId, "support@terno.test")).toBe(false);
      expect(await store.routes.of(accountId)).toEqual(new Set(["support@terno.test"]));
      expect(await store.routes.repairs.pending()).toEqual([{ accountId, address: "support@terno.test" }]);
    });

    it(`learns at most ${ROUTES_MAX} an account, removed ones counted`, async () => {
      const { store, accountId, learn } = await setup();
      for (let i = 0; i < ROUTES_MAX + 1; i++) await learn({ name: "", email: `alias${i}@terno.test` });
      expect((await store.routes.of(accountId)).size).toBe(ROUTES_MAX);
      expect(await store.routes.of(accountId)).not.toContain(`alias${ROUTES_MAX}@terno.test`);
    });

    it("a live route that became yours goes with its repair; a removed one stays removed (the Codex code review, 9)", async () => {
      const { store, accountId, got, learn } = await setup();
      const gone = { name: "", email: "gone@terno.test" };
      const mine = { name: "", email: "mine@terno.test" };
      await learn(gone);
      expect(await store.routes.remove(accountId, gone.email, NOW)).toBe(true);
      await learn(mine);
      // you send from both: they're yours now
      for (const from of [gone, mine]) await got({ from, to: [{ name: "Ana", email: "ana@acme.com" }], isSent: true, inInbox: false });
      await learn({ name: "", email: "next@terno.test" });
      const list = await store.routes.list();
      expect(list.find((r) => r.address === "gone@terno.test")).toMatchObject({ removedAt: NOW });
      expect(list.find((r) => r.address === "mine@terno.test")).toBeUndefined();
      expect((await store.routes.repairs.pending()).map((r) => r.address)).toEqual(["next@terno.test"]);
    });

    it("an account's removal takes its routes", async () => {
      const { store, accountId, learn } = await setup();
      await learn();
      await store.accounts.remove(accountId);
      expect(await store.routes.list()).toEqual([]);
      expect(await store.routes.repairs.pending()).toEqual([]);
    });

    describe("the repair", () => {
      const finish = (store: MailStore, messageId: number, threadId: number, over: Partial<DatedFinish> = {}) =>
        store.dated.finish({ messageId, threadId, fromScan: false, rows: [], settled: [], now: NOW, model: "m", provider: "p", promptVersion: 17, clearGeneration: store.dated.clearGeneration(), ...over });
      const respond = (over: Partial<DatedWrite> = {}): DatedWrite => ({ kind: "respond", item: 0, text: "Answer Marta about the plan", quote: "can you change my plan by Friday?", dueDay: "2026-12-18", dueAt: NOW + 2 * DAY, timed: false, dated: true, actAt: NOW + DAY, ...over });

      it("finds the mail to the route read \"nothing asked\" with no item, and its open requests not shown early", async () => {
        const { store, accountId, got, learn } = await setup();
        const asked = await got({ from: marta }, NOW, { since: null });
        const withItem = await got({ from: marta }, NOW, { since: null });
        const early = await got({ from: marta }, NOW, { since: null });
        const old = await got({ from: marta, date: NOW - 20 * DAY }, NOW, { since: null });
        const toMe = await got({ from: marta, to: [me] }, NOW, { since: null });
        // older than the live marker reads: the 14-day check's
        await store.dated.marks.queueScan([old.id], NOW);
        for (const m of [asked, toMe]) expect(await finish(store, m.id, m.thread, { nothingAsked: true })).toBe("written");
        expect(await finish(store, old.id, old.thread, { nothingAsked: true, fromScan: true })).toBe("written");
        expect(await finish(store, withItem.id, withItem.thread, { rows: [respond()] })).toBe("written");
        expect(await finish(store, early.id, early.thread, { rows: [respond({ early: true })] })).toBe("written");
        await learn();
        const found = await store.routes.repairs.candidates({ accountId, addresses: ["support@terno.test"], since: NOW - 14 * DAY, walk: 500, limit: 50 });
        expect(found.reread).toEqual([asked.id]);
        const open = (await store.dated.ofThread(withItem.thread))[0]!;
        expect(found.early).toEqual([open.id]);
        expect(await store.dated.markEarly(found.early)).toBe(1);
        expect((await store.dated.ofThread(withItem.thread))[0]).toMatchObject({ early: true, revision: open.revision });
        expect(await store.dated.markEarly(found.early)).toBe(0);
        expect((await store.routes.repairs.candidates({ accountId, addresses: ["support@terno.test"], since: NOW - 14 * DAY, walk: 500, limit: 50 })).early).toEqual([]);
      });

      it("queues a re-read as a scan mark noted as the repair's, the verdict kept until it's read", async () => {
        const { store, accountId, got, learn } = await setup();
        const asked = await got({ from: marta }, NOW, { since: null });
        expect(await finish(store, asked.id, asked.thread, { nothingAsked: true })).toBe("written");
        await learn();
        expect(await store.routes.repairs.queue([asked.id], NOW)).toBe(1);
        expect(await store.routes.repairs.queue([asked.id], NOW)).toBe(0);
        expect((await store.dated.marks.page(null, 50)).filter((m) => m.messageId === asked.id)).toMatchObject([{ source: "scan" }]);
        expect(await store.routes.repairs.rereading(asked.id)).toBe(true);
        // marked now: not a candidate again
        expect((await store.routes.repairs.candidates({ accountId, addresses: ["support@terno.test"], since: NOW - 14 * DAY, walk: 500, limit: 50 })).reread).toEqual([]);
        await store.routes.repairs.reread(asked.id);
        expect(await store.routes.repairs.rereading(asked.id)).toBe(false);
      });

      it("a repair's note counts only while its own mark is there (the Codex code review, 7)", async () => {
        const { store, got, learn } = await setup();
        const asked = await got({ from: marta }, NOW, { since: null });
        expect(await finish(store, asked.id, asked.thread, { nothingAsked: true })).toBe("written");
        await learn();
        expect(await store.routes.repairs.queue([asked.id], NOW)).toBe(1);
        // consumed some other way (a provider's refusal, Clear): the note is left behind
        await store.dated.marks.consume(asked.id);
        expect(await store.routes.repairs.rereading(asked.id)).toBe(false);
        // a later ordinary scan of it is no repair
        expect(await store.dated.marks.queueScan([asked.id], NOW + 60_000)).toBe(1);
        expect(await store.routes.repairs.rereading(asked.id)).toBe(false);
      });

      it("a message still wants its repair only while read \"nothing asked\" with nothing made from it (the Codex code review, 5)", async () => {
        const { store, got } = await setup();
        const asked = await got({ from: marta }, NOW, { since: null });
        expect(await store.routes.repairs.eligible(asked.id)).toBe(false);
        expect(await finish(store, asked.id, asked.thread, { nothingAsked: true })).toBe("written");
        expect(await store.routes.repairs.eligible(asked.id)).toBe(true);
        // your words made an item from it meanwhile
        const row: WantedWrite = { kind: "renew", text: "Renew the plan", quote: "renews", dueDay: "2026-12-20", dueAt: NOW + 4 * DAY, timed: false, dated: true, actAt: NOW + DAY, rules: ["s1"] };
        expect(await store.whatMatters.wanted.marks.add({ messageId: asked.id, threadId: asked.thread, arrivedAt: asked.m.date, source: "live" }, NOW)).toBe(true);
        expect(await store.whatMatters.wanted.finish({ messageId: asked.id, threadId: asked.thread, senderKey: "marta@gmail.com", arrivedAt: asked.m.date, rows: [row], now: NOW, model: "m", provider: "p", promptVersion: 1, fromLook: false, revision: 0 })).toBe("written");
        expect(await store.routes.repairs.eligible(asked.id)).toBe(false);
      });
    });
  });
}
