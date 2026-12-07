import { FORWARD_CAP, FORWARD_DELAY_MS, FORWARD_ELIGIBLE_MS, FORWARD_FILTER_LAG_MS, FORWARD_HELD_MS, FORWARD_MAX_AGE_MS, FORWARD_TAKEOVER_MS, MAX_RECIPIENTS, type FilterRule } from "@terno/core";
import { forwardOfTarget } from "../forwards";
import { AWAITING_HOME } from "../types";
import { describe, expect, it } from "vitest";
import type { MailStore } from "../mail-store";
import { msg, threadOf, withAccounts } from "./fixtures";

const NOW = Date.UTC(2026, 10, 1, 12);
const ANA = { name: "Ana", email: "ana@books.test" };
const LUIS = { name: "Luis", email: "luis@books.test" };
const OWN = ["me0@example.com", "me1@example.com"];

/**
 * Plan 116: forwarding new mail. Eligibility is marked by a live ingest
 * only; a rule's forwards are made once per (message, rule) for the
 * memberships that count; claiming one is fenced (rule, category, Spam and
 * Trash, the cap) and owns its addresses; each send is queued once.
 */
export function defineForwardsConformance(fresh: () => Promise<MailStore>, reopen: (store: MailStore) => Promise<MailStore>): void {
  describe("forwards (plan 116)", () => {
    async function setup(o: { trigger?: boolean } = {}) {
      const store = await fresh();
      const [a] = await withAccounts(store, 1);
      const cat = await store.categories.create("Facturas", "amber");
      if (o.trigger !== false) await store.forwards.setCategory(cat.id, { addresses: [ANA], enabled: true }, NOW - 1000);
      /** a live message arriving at `at` (eligible), filed by a filter-less origin later by the test */
      const arrive = async (over: Partial<Parameters<typeof msg>[0]> = {}, at = NOW, live = true) => {
        const m = msg({ accountId: a!, date: at - 60_000, ...over });
        const r = await store.sync.ingest([m], { applyFilters: true, now: at, classifier: null, forwardEligible: live });
        return { id: r.inserted[0]!, thread: await threadOf(store, m.providerMsgId!) };
      };
      const file = (thread: number, addedBy: "user" | "filter" | "auto" | "bulk" | "agent" | "suggestion", at = NOW) => store.categories.add({ categoryId: cat.id, threadIds: [thread], addedBy, now: at });
      /** `filed`: conversations filed by hand into this category */
      const plan = ({ filed, ...p }: { messageIds?: number[]; threadIds?: number[]; filed?: number[]; agentFiles?: boolean }, at = NOW) =>
        store.forwards.plan({ agentFiles: false, ...p, ...(filed && { filed: filed.map((threadId) => ({ threadId, categoryIds: [cat.id] })) }), now: at });
      const claim = (id: number, at = NOW + FORWARD_DELAY_MS) => store.forwards.claim(id, at, { filesMissing: false, own: OWN });
      return { store, a: a!, cat, arrive, file, plan, claim };
    }

    it("lists a category's trigger; no addresses is none; any rule makes it active", async () => {
      const { store, cat } = await setup({ trigger: false });
      expect(await store.forwards.active()).toBe(false);
      expect(await store.forwards.setCategory(cat.id, { addresses: [ANA, { name: "", email: "ANA@books.test" }, { name: "", email: "not an address" }], enabled: true }, NOW)).toEqual({ changed: true });
      // plan 321: with when it was turned on, which travels with the category
      expect((await store.categories.list()).find((c) => c.id === cat.id)?.forward).toEqual({ addresses: [ANA], enabled: true, since: NOW });
      expect(await store.forwards.active()).toBe(true);
      await store.forwards.setCategory(cat.id, null, NOW);
      expect((await store.categories.list()).find((c) => c.id === cat.id)?.forward).toBeUndefined();
      expect(await store.forwards.active()).toBe(false);
      expect(await store.forwards.setCategory(999_999, { addresses: [ANA], enabled: true }, NOW)).toBeNull();
    });

    it("forwards live mail filed by a filter, once, due in 10 s; not mail that wasn't live, too old, or mine", async () => {
      const { store, a, arrive, file, plan } = await setup();
      const live = await arrive();
      await file(live.thread, "filter");
      const [row, ...more] = await plan({ messageIds: [live.id] });
      expect(more).toEqual([]);
      expect(row).toMatchObject({ messageId: live.id, threadId: live.thread, accountId: a, ruleKind: "category", state: "waiting", dueAt: NOW + FORWARD_DELAY_MS, to: [ANA], opIds: [] });
      expect(await plan({ messageIds: [live.id] })).toEqual([]);
      expect(await store.forwards.nextDue()).toBe(NOW + FORWARD_DELAY_MS);

      const backfill = await arrive({}, NOW, false);
      const old = await arrive({ date: NOW - FORWARD_MAX_AGE_MS - 1 });
      const mine = await arrive({ from: { name: "Me", email: "ME0@example.com" } });
      for (const m of [backfill, old, mine]) await file(m.thread, "filter");
      expect(await plan({ messageIds: [backfill.id, old.id, mine.id] })).toEqual([]);
    });

    it("counts what Terno filed, a reply in a filed conversation and one filed by hand; never a bulk filing", async () => {
      const { store, arrive, file, plan } = await setup();
      const auto = await arrive(), suggestion = await arrive(), bulk = await arrive(), user = await arrive(), byHand = await arrive(), agent = await arrive();
      await file(auto.thread, "auto");
      await file(suggestion.thread, "suggestion");
      await file(bulk.thread, "bulk");
      await file(user.thread, "user");
      await file(byHand.thread, "user");
      await file(agent.thread, "agent");
      const made = await plan({ threadIds: [auto.thread, suggestion.thread, bulk.thread, user.thread, byHand.thread, agent.thread], filed: [byHand.thread] });
      expect(made.map((r) => r.messageId).sort()).toEqual([auto.id, suggestion.id, byHand.id].sort());
      expect((await plan({ threadIds: [agent.thread], agentFiles: true })).map((r) => r.messageId)).toEqual([agent.id]);

      // filed by hand into another category: this one's bulk filing after arrival still doesn't count (A3)
      const other = await store.categories.create("Otra", "cyan");
      const late = await arrive();
      await file(late.thread, "bulk");
      await store.categories.add({ categoryId: other.id, threadIds: [late.thread], addedBy: "user", now: NOW });
      expect(await store.forwards.plan({ threadIds: [late.thread], filed: [{ threadId: late.thread, categoryIds: [other.id] }], agentFiles: false, now: NOW })).toEqual([]);
      expect((await plan({ threadIds: [late.thread], filed: [late.thread] })).map((r) => r.messageId)).toEqual([late.id]);

      // filed in bulk before: a reply that arrives later in that conversation is new mail in the category
      const accountId = (await store.accounts.list())[0]!.id;
      const first = msg({ accountId, date: NOW - 9000, providerThreadId: "t-old" });
      await store.sync.ingest([first], { applyFilters: true, now: NOW - 9000, classifier: null });
      await file(await threadOf(store, first.providerMsgId!), "bulk", NOW - 8000);
      const r = await store.sync.ingest([msg({ accountId, date: NOW - 1000, providerThreadId: "t-old" })], { applyFilters: true, now: NOW, classifier: null, forwardEligible: true });
      expect((await plan({ messageIds: r.inserted })).map((x) => x.messageId)).toEqual(r.inserted);
    });

    it("is the rule's from when it was turned on: earlier mail never; a new address list cancels what waited", async () => {
      const { store, cat, arrive, file, plan } = await setup({ trigger: false });
      const before = await arrive({}, NOW - 10);
      await store.forwards.setCategory(cat.id, { addresses: [ANA], enabled: true }, NOW);
      const after = await arrive({}, NOW + 10);
      await file(before.thread, "filter");
      await file(after.thread, "filter");
      const [row] = await plan({ messageIds: [before.id, after.id] }, NOW + 20);
      expect(row?.messageId).toBe(after.id);
      expect(await store.forwards.setCategory(cat.id, { addresses: [ANA], enabled: true }, NOW + 30)).toEqual({ changed: false });
      expect((await store.forwards.get(row!.id))?.state).toBe("waiting");
      expect(await store.forwards.setCategory(cat.id, { addresses: [LUIS], enabled: true }, NOW + 40)).toEqual({ changed: true });
      expect(await store.forwards.get(row!.id)).toMatchObject({ state: "cancelled", reason: "forward.reason.ruleChanged" });
    });

    it("claims a due forward: not before it's due; never to the sender or me; Spam, Trash and leaving the category cancel it", async () => {
      const { store, cat, arrive, file, plan, claim } = await setup();
      await store.forwards.setCategory(cat.id, { addresses: [ANA, LUIS, { name: "", email: "boss@books.test" }, { name: "", email: OWN[0]! }], enabled: true }, NOW - 500);
      const m = await arrive({ from: { name: "Boss", email: "Boss@books.test" } });
      await file(m.thread, "filter");
      const [row] = await plan({ messageIds: [m.id] });
      expect(await claim(row!.id, NOW + FORWARD_DELAY_MS - 1)).toEqual({ kind: "none" });
      const c = await claim(row!.id);
      expect(c).toMatchObject({ kind: "go", chunks: [[ANA, LUIS]], filesMissing: false, row: { state: "sending", to: [ANA, LUIS], opIds: [null] } });
      expect(await claim(row!.id)).toEqual({ kind: "none" });

      const spam = await arrive(), left = await arrive();
      await file(spam.thread, "filter");
      await file(left.thread, "filter");
      const rows = await plan({ messageIds: [spam.id, left.id] });
      await store.threads.act({ threadIds: [spam.thread], action: "spam", signal: null, now: NOW + 1 });
      await store.categories.remove({ categoryId: cat.id, threadIds: [left.thread], reason: "user", now: NOW + 1 });
      expect(await claim(rows.find((r) => r.messageId === spam.id)!.id)).toMatchObject({ kind: "cancelled", row: { state: "cancelled", reason: "forward.reason.trash" } });
      expect(await claim(rows.find((r) => r.messageId === left.id)!.id)).toMatchObject({ kind: "cancelled", row: { reason: "forward.reason.left" } });
      // filed back by hand: it goes again
      await file(left.thread, "user", NOW + 2);
      expect((await plan({ threadIds: [left.thread], filed: [left.thread] }, NOW + 2)).map((r) => r.messageId)).toEqual([left.id]);
    });

    it("sends a message to an address once, whatever rules name it", async () => {
      const { store, arrive, file, plan, claim } = await setup();
      const rule: FilterRule = { match: "all", conditions: [{ field: "subject", op: "contains", value: "factura" }], actions: [{ type: "forward", to: [ANA, LUIS] }] };
      const f = await store.filters.save({ name: "Facturas", enabled: true, source: "manual", rule }, NOW - 500);
      const m = await arrive({ subject: "Tu factura" });
      await file(m.thread, "filter");
      const rows = await plan({ messageIds: [m.id] });
      expect(rows.map((r) => r.ruleKind).sort()).toEqual(["category", "filter"]);
      const byCategory = rows.find((r) => r.ruleKind === "category")!, byFilter = rows.find((r) => r.ruleKind === "filter")!;
      expect(byFilter.ruleId).toBe(f.id);
      expect(await claim(byCategory.id)).toMatchObject({ kind: "go", chunks: [[ANA]] });
      expect(await claim(byFilter.id)).toMatchObject({ kind: "go", chunks: [[LUIS]] });
      // all of them owned already: nothing to send
      await store.filters.save({ id: f.id, name: "Facturas", enabled: true, source: "manual", rule: { ...rule, actions: [{ type: "forward", to: [ANA] }] } }, NOW);
      const again = await arrive({ subject: "Otra factura" }, NOW + 1);
      await file(again.thread, "filter", NOW + 1);
      const twice = await plan({ messageIds: [again.id] }, NOW + 1);
      expect(twice).toHaveLength(2);
      const first = twice.find((r) => r.ruleKind === "category")!, second = twice.find((r) => r.ruleKind === "filter")!;
      expect((await claim(first.id, NOW + 1 + FORWARD_DELAY_MS)).kind).toBe("go");
      expect(await claim(second.id, NOW + 1 + FORWARD_DELAY_MS)).toMatchObject({ kind: "cancelled", row: { reason: "forward.reason.alreadySent" } });
    });

    it("splits more than MAX_RECIPIENTS addresses into sends; each send is queued once", async () => {
      const { store, a, cat, arrive, file, plan, claim } = await setup();
      const many = Array.from({ length: MAX_RECIPIENTS + 2 }, (_, i) => ({ name: "", email: `p${i}@many.test` }));
      await store.forwards.setCategory(cat.id, { addresses: many, enabled: true }, NOW - 500);
      const m = await arrive();
      await file(m.thread, "filter");
      const [row] = await plan({ messageIds: [m.id] });
      const c = await claim(row!.id);
      if (c.kind !== "go") throw new Error("not claimed");
      expect(c.chunks.map((x) => x.length)).toEqual([MAX_RECIPIENTS, 2]);
      const send = (chunk: number) => store.compose.queueSend({ accountId: a, to: c.chunks[chunk]!, cc: [], bcc: [], subject: "Fwd: x", bodyText: "x", recordReply: false, forward: { id: row!.id, chunk }, now: NOW + FORWARD_DELAY_MS });
      const first = await send(0);
      await expect(send(0)).rejects.toMatchObject({ code: "STALE" });
      expect((await store.forwards.get(row!.id))?.state).toBe("sending");
      const second = await send(1);
      const store2 = await reopen(store);
      expect(await store2.forwards.get(row!.id)).toMatchObject({ state: "queued", opIds: [first.opId, second.opId] });
      await expect(store2.compose.queueSend({ accountId: a, to: [ANA], cc: [], bcc: [], subject: "x", bodyText: "x", recordReply: false, forward: { id: row!.id, chunk: 0 }, now: NOW })).rejects.toMatchObject({ code: "STALE" });
    });

    it("holds forwards past the cap until the user answers: Keep forwarding lets them wait their 10 s, Stop turns the rule off", async () => {
      const { store, cat, arrive, file, plan, claim } = await setup();
      const ids: number[] = [];
      for (let i = 0; i <= FORWARD_CAP; i++) {
        const m = await arrive();
        await file(m.thread, "filter");
        ids.push(...(await plan({ messageIds: [m.id] })).map((r) => r.id));
      }
      for (const id of ids.slice(0, FORWARD_CAP)) expect((await claim(id)).kind).toBe("go");
      expect(await claim(ids[FORWARD_CAP]!)).toMatchObject({ kind: "held", row: { state: "held" } });
      expect(await store.forwards.holds(NOW + FORWARD_DELAY_MS)).toEqual([{ rule: { kind: "category", id: cat.id }, count: FORWARD_CAP, held: 1 }]);
      const at = NOW + FORWARD_DELAY_MS + 5;
      expect(await store.forwards.approve({ kind: "category", id: cat.id }, at)).toBe(1);
      expect(await store.forwards.get(ids[FORWARD_CAP]!)).toMatchObject({ state: "waiting", dueAt: at + FORWARD_DELAY_MS });
      expect((await claim(ids[FORWARD_CAP]!, at + FORWARD_DELAY_MS)).kind).toBe("go");

      const next = await arrive({}, at);
      await file(next.thread, "filter", at);
      const [row] = await plan({ messageIds: [next.id] }, at);
      expect(await store.forwards.stop({ kind: "category", id: cat.id }, at + 1)).toBe(1);
      expect(await store.forwards.get(row!.id)).toMatchObject({ state: "cancelled", reason: "forward.reason.stopped" });
      expect((await store.categories.list()).find((c) => c.id === cat.id)?.forward).toMatchObject({ addresses: [ANA], enabled: false });
      expect(await store.forwards.active()).toBe(false);
    });

    it("cancels what still waits or is held; a held one nobody answered expires; old eligibility goes", async () => {
      const { store, arrive, file, plan, claim } = await setup();
      const m = await arrive();
      await file(m.thread, "filter");
      const [row] = await plan({ messageIds: [m.id] });
      expect((await store.forwards.cancel([row!.id], NOW + 1)).map((r) => r.state)).toEqual(["cancelled"]);
      expect(await claim(row!.id)).toEqual({ kind: "none" });
      expect(await store.forwards.cancel([row!.id], NOW + 2)).toEqual([]);
      expect(await store.forwards.eligiblePage(NOW, 0, 10)).toEqual([m.id]);
      await store.forwards.prune(NOW + FORWARD_ELIGIBLE_MS + 1);
      expect(await store.forwards.eligiblePage(NOW + FORWARD_ELIGIBLE_MS + 1, 0, 10)).toEqual([]);
      expect(await plan({ messageIds: [m.id] }, NOW + FORWARD_ELIGIBLE_MS + 2)).toEqual([]);
    });

    it("forwards what a filter matched as the mail arrived, never what it was applied to later; a paused filter shows it", async () => {
      const { store, cat, arrive, plan, claim } = await setup();
      await store.forwards.setCategory(cat.id, null, NOW - 900);
      const rule: FilterRule = { match: "all", conditions: [{ field: "subject", op: "contains", value: "recibo" }], actions: [{ type: "forward", to: [LUIS] }, { type: "markRead" }] };
      const f = await store.filters.save({ name: "Recibos", enabled: true, source: "manual", rule }, NOW - 800);
      const matched = await arrive({ subject: "Recibo 1" });
      const [row] = await plan({ messageIds: [matched.id] });
      expect(row).toMatchObject({ ruleKind: "filter", ruleId: f.id, to: [LUIS] });
      expect((await claim(row!.id)).kind).toBe("go");
      // applied later (the filter dialog's Apply): its application is too late to count
      const later = await arrive({ subject: "nada" });
      await store.filters.applyChunk(f.id, JSON.stringify(rule), [later.id], NOW + FORWARD_FILTER_LAG_MS + 1);
      expect(await plan({ messageIds: [later.id] }, NOW + FORWARD_FILTER_LAG_MS + 2)).toEqual([]);
      await store.forwards.stop({ kind: "filter", id: f.id }, NOW + 1);
      expect((await store.filters.get(f.id))?.forwardPaused).toBe(true);
      // saved again from the builder: on again
      await store.filters.save({ id: f.id, name: "Recibos", enabled: true, source: "manual", rule }, NOW + 2);
      expect((await store.filters.get(f.id))?.forwardPaused).toBeUndefined();
    });

    it("a failed forward (nothing queued) can be retried; it keeps its row across a reopen", async () => {
      const { store, arrive, file, plan, claim } = await setup();
      const m = await arrive();
      await file(m.thread, "filter");
      const [row] = await plan({ messageIds: [m.id] });
      await claim(row!.id);
      await store.forwards.fail(row!.id, "forward.reason.failed", NOW + FORWARD_DELAY_MS + 1);
      const s = await reopen(store);
      expect(await s.forwards.get(row!.id)).toMatchObject({ state: "failed", reason: "forward.reason.failed" });
      expect(await s.forwards.retry(row!.id, NOW + FORWARD_DELAY_MS + 2, [])).toMatchObject({ state: "waiting", dueAt: NOW + FORWARD_DELAY_MS + 2 });
      expect((await s.forwards.claim(row!.id, NOW + FORWARD_DELAY_MS + 2, { filesMissing: true, own: OWN })).kind).toBe("go");
      expect((await s.forwards.get(row!.id))?.filesMissing).toBe(true);
    });

    describe("after the Codex code review", () => {
      it("#1: a deleted filter's forwards never go, whatever id a later filter gets", async () => {
        const { store, arrive, plan, claim } = await setup({ trigger: false });
        const rule: FilterRule = { match: "all", conditions: [{ field: "subject", op: "contains", value: "x" }], actions: [{ type: "forward", to: [ANA] }] };
        const f = await store.filters.save({ name: "x", enabled: true, source: "manual", rule }, NOW - 500);
        const m = await arrive({ subject: "x" });
        const [row] = await plan({ messageIds: [m.id] });
        await store.filters.delete(f.id);
        expect(await store.forwards.get(row!.id)).toMatchObject({ state: "cancelled", reason: "forward.reason.ruleChanged" });
        await store.filters.save({ name: "y", enabled: true, source: "manual", rule: { ...rule, actions: [{ type: "forward", to: [LUIS] }] } }, NOW);
        expect(await claim(row!.id)).toEqual({ kind: "none" });
      });

      it("#2: a filter applied to mail later (a bulk filing) never forwards it, at once or in the start's sweep", async () => {
        const { store, cat, arrive, plan } = await setup();
        const m = await arrive({ subject: "Factura vieja" });
        const rule: FilterRule = { match: "all", conditions: [{ field: "subject", op: "contains", value: "Factura" }], actions: [{ type: "addCategory", categoryId: cat.id }] };
        const f = await store.filters.save({ name: "F", enabled: true, source: "manual", rule }, NOW + 1);
        await store.filters.applyChunk(f.id, JSON.stringify(rule), [m.id], NOW + FORWARD_FILTER_LAG_MS + 1);
        expect(await plan({ messageIds: await store.forwards.eligiblePage(NOW + FORWARD_FILTER_LAG_MS + 2, 0, 10) }, NOW + FORWARD_FILTER_LAG_MS + 2)).toEqual([]);
      });

      it("#4: an address's claim stays while another forward of that message may still go", async () => {
        const { store, arrive, file, plan, claim } = await setup();
        const rule: FilterRule = { match: "all", conditions: [{ field: "subject", op: "contains", value: "factura" }], actions: [{ type: "forward", to: [ANA] }] };
        await store.filters.save({ name: "F", enabled: true, source: "manual", rule }, NOW - 500);
        const m = await arrive({ subject: "factura" });
        await file(m.thread, "filter");
        const rows = await plan({ messageIds: [m.id] });
        const byCategory = rows.find((r) => r.ruleKind === "category")!, byFilter = rows.find((r) => r.ruleKind === "filter")!;
        expect((await claim(byCategory.id)).kind).toBe("go");
        // a day on: the message isn't eligible any more, the other forward still waits
        const later = NOW + FORWARD_ELIGIBLE_MS + 1;
        await store.forwards.prune(later);
        expect(await claim(byFilter.id, later)).toMatchObject({ kind: "cancelled", row: { reason: "forward.reason.alreadySent" } });
      });

      it("#5: a filter edited so its match was forgotten: what it made waiting never goes", async () => {
        const { store, cat, arrive, plan, claim } = await setup();
        await store.forwards.setCategory(cat.id, null, NOW - 900);
        const rule: FilterRule = { match: "all", conditions: [{ field: "subject", op: "contains", value: "recibo" }], actions: [{ type: "forward", to: [LUIS] }] };
        const f = await store.filters.save({ name: "R", enabled: true, source: "manual", rule }, NOW - 800);
        const m = await arrive({ subject: "recibo" });
        const [row] = await plan({ messageIds: [m.id] });
        await store.filters.save({ id: f.id, name: "R", enabled: true, source: "manual", rule: { ...rule, conditions: [{ field: "subject", op: "contains", value: "otra cosa" }] } }, NOW + 1);
        expect(await claim(row!.id)).toMatchObject({ kind: "cancelled", row: { reason: "forward.reason.ruleChanged" } });
      });

      it("#6: the work is what's due or half sent, soonest first; the next moment counts a held one's expiry", async () => {
        const { store, cat, arrive, file, plan, claim } = await setup();
        const made: number[] = [];
        for (let i = 0; i < 3; i++) {
          const m = await arrive({}, NOW + i);
          await file(m.thread, "filter", NOW + i);
          made.push((await plan({ messageIds: [m.id] }, NOW + i))[0]!.id);
        }
        expect((await store.forwards.work(NOW + FORWARD_DELAY_MS, 10)).map((r) => r.id)).toEqual([made[0]]);
        expect((await store.forwards.work(NOW + FORWARD_DELAY_MS + 2, 2)).map((r) => r.id)).toEqual(made.slice(0, 2));
        expect((await claim(made[0]!)).kind).toBe("go");
        expect((await store.forwards.work(NOW + FORWARD_DELAY_MS, 10)).map((r) => [r.id, r.state])).toEqual([[made[0], "sending"]]);
        await store.forwards.cancel(made.slice(1), NOW);
        // held: its expiry is the next moment
        const held = await arrive({}, NOW + 5);
        await file(held.thread, "filter", NOW + 5);
        const [h] = await plan({ messageIds: [held.id] }, NOW + 5);
        // the first one's claim counts: the cap's worth with these
        for (let i = 0; i < FORWARD_CAP - 1; i++) {
          const m = await arrive({}, NOW + 6);
          await file(m.thread, "filter", NOW + 6);
          const [r] = await plan({ messageIds: [m.id] }, NOW + 6);
          await claim(r!.id, NOW + 6 + FORWARD_DELAY_MS);
        }
        expect((await claim(h!.id, NOW + 7 + FORWARD_DELAY_MS)).kind).toBe("held");
        expect(await store.forwards.nextDue()).toBe(NOW + 7 + FORWARD_DELAY_MS + FORWARD_HELD_MS);
        void cat;
      });

      it("#7: a send that can never go after another went: partly sent, its unsent part kept as unsent", async () => {
        const { store, a, cat, arrive, file, plan, claim } = await setup();
        await store.forwards.setCategory(cat.id, { addresses: Array.from({ length: MAX_RECIPIENTS + 1 }, (_, i) => ({ name: "", email: `p${i}@many.test` })), enabled: true }, NOW - 500);
        const m = await arrive();
        await file(m.thread, "filter");
        const [row] = await plan({ messageIds: [m.id] });
        const c = await claim(row!.id);
        if (c.kind !== "go") throw new Error("not claimed");
        const first = await store.compose.queueSend({ accountId: a, to: c.chunks[0]!, cc: [], bcc: [], subject: "x", bodyText: "x", recordReply: false, forward: { id: row!.id, chunk: 0 }, now: NOW });
        await store.forwards.fail(row!.id, "forward.reason.failed", NOW + 1);
        expect(await store.forwards.get(row!.id)).toMatchObject({ state: "queued", opIds: [first.opId, null], reason: "forward.reason.failed" });
      });
    });

    describe("after the Codex code review, round 2", () => {
      it("#1: the notice's Cancel takes every waiting forward made by then, and only those", async () => {
        const { store, arrive, file, plan } = await setup();
        const ids: number[] = [];
        for (let i = 0; i < 3; i++) {
          const m = await arrive();
          await file(m.thread, "filter");
          ids.push((await plan({ messageIds: [m.id] }))[0]!.id);
        }
        expect(await store.forwards.waitingCount()).toBe(3);
        expect(await store.forwards.cancelWaiting(ids[1]!, NOW + 1)).toBe(2);
        expect((await store.forwards.get(ids[2]!))?.state).toBe("waiting");
        expect(await store.forwards.waitingCount()).toBe(1);
      });

      it("#4: work goes on past a page of forwards that stay", async () => {
        const { store, arrive, file, plan } = await setup();
        const ids: number[] = [];
        for (let i = 0; i < 3; i++) {
          const m = await arrive({}, NOW + i);
          await file(m.thread, "filter", NOW + i);
          ids.push((await plan({ messageIds: [m.id] }, NOW + i))[0]!.id);
        }
        const at = NOW + 2 + FORWARD_DELAY_MS;
        const first = await store.forwards.work(at, 2);
        expect(first.map((r) => r.id)).toEqual(ids.slice(0, 2));
        const last = first[first.length - 1]!;
        expect((await store.forwards.work(at, 2, { dueAt: last.dueAt, id: last.id })).map((r) => r.id)).toEqual([ids[2]]);
      });

      it("#6/#7: files that arrived wake a forward waiting for them, by its message or its thread", async () => {
        const { store, arrive, file, plan } = await setup();
        const a = await arrive(), b = await arrive(), c = await arrive();
        const rows = [];
        for (const m of [a, b, c]) {
          await file(m.thread, "filter");
          rows.push((await plan({ messageIds: [m.id] }))[0]!);
        }
        const at = NOW + FORWARD_DELAY_MS;
        for (const r of rows) expect(await store.forwards.waitForFiles(r.id, at + 300_000, at)).toBe(true);
        expect(await store.forwards.filesReady({ messageIds: [a.id] }, at + 5)).toBe(1);
        expect(await store.forwards.filesReady({ threadIds: [b.thread] }, at + 6)).toBe(1);
        expect((await store.forwards.get(rows[0]!.id))?.dueAt).toBe(at + 5);
        expect((await store.forwards.get(rows[1]!.id))?.dueAt).toBe(at + 6);
        expect((await store.forwards.get(rows[2]!.id))?.dueAt).toBe(at + 300_000);
      });
    });

    describe("plan 321 §5: a forward's home", () => {
      /** a forwarding category on two accounts (Gmail, IMAP), each with a message filed and its forward claimed */
      async function homed() {
        const store = await fresh();
        const [gmail, imap] = await withAccounts(store, 2);
        const cat = await store.categories.create("Facturas", "amber");
        await store.forwards.setCategory(cat.id, { addresses: [ANA], enabled: true }, NOW - 1000);
        const arrive = async (accountId: number, receivedAt: number | undefined, at = NOW, over: Partial<Parameters<typeof msg>[0]> = {}) => {
          const m = msg({ accountId, date: at - 60_000, ...(receivedAt !== undefined && { receivedAt }), ...over });
          const r = await store.sync.ingest([m], { applyFilters: true, now: at, classifier: null, forwardEligible: true });
          const thread = await threadOf(store, m.providerMsgId!);
          await store.categories.add({ categoryId: cat.id, threadIds: [thread], addedBy: "filter", now: at });
          return { id: r.inserted[0]!, thread };
        };
        /** claimed and its one send queued: the op, as the worker would run it */
        const queued = async (accountId: number, receivedAt?: number) => {
          const m = await arrive(accountId, receivedAt);
          const [row] = await store.forwards.plan({ messageIds: [m.id], agentFiles: false, now: NOW });
          const c = await store.forwards.claim(row!.id, NOW + FORWARD_DELAY_MS, { filesMissing: false, own: OWN });
          if (c.kind !== "go") throw new Error("not claimed");
          const sent = await store.compose.queueSend({ accountId, to: c.chunks[0]!, cc: [], bcc: [], subject: "Fwd: x", bodyText: "x", recordReply: false, forward: { id: row!.id, chunk: 0 }, now: NOW + FORWARD_DELAY_MS });
          return { ...m, forward: row!.id, opId: sent.opId, sent: sent.messageId, sentThread: sent.threadId };
        };
        return { store, gmail: gmail!, imap: imap!, cat, arrive, queued };
      }

      it("a forward's send names its forward; parked for the home, it waits without a timer while the account's other sends go", async () => {
        const { store, gmail, queued } = await homed();
        const f = await queued(gmail);
        expect(forwardOfTarget((await store.ops.get(f.opId))!.target_json)).toEqual({ id: f.forward, chunk: 0 });
        const plain = await store.compose.queueSend({ accountId: gmail, to: [LUIS], cc: [], bcc: [], subject: "hi", bodyText: "hi", recordReply: false, now: NOW });
        expect(forwardOfTarget((await store.ops.get(plain.opId))!.target_json)).toBeNull();
        const claimed = await store.ops.claimReady(NOW + FORWARD_DELAY_MS, 10);
        expect(claimed.map((o) => o.id).sort()).toEqual([f.opId, plain.opId].sort());
        await store.ops.awaitHome(f.opId, "waiting", NOW + FORWARD_DELAY_MS);
        await store.ops.release(plain.opId, NOW + FORWARD_DELAY_MS);
        expect(await store.ops.get(f.opId)).toMatchObject({ state: "queued", attempts: 0, next_attempt_at: AWAITING_HOME });
        // the other send is the only one due; the parked one never makes a timer
        expect(await store.ops.nextAttemptAt()).not.toBe(AWAITING_HOME);
        expect((await store.ops.claimReady(NOW + 86_400_000, 10)).map((o) => o.id)).toEqual([plain.opId]);
        expect(await store.ops.nextAttemptAt()).toBeNull();
        expect(await store.ops.resumeHome(gmail + 1000, NOW)).toEqual([]);
        expect(await store.ops.resumeHome(gmail, NOW)).toEqual([f.opId]);
        expect((await store.ops.claimReady(NOW, 10)).map((o) => o.id)).toEqual([f.opId]);
      });

      it("cancels a forward's undispatched send: the op, its Sent copy and its IMAP reservations go; the forward reads cancelled", async () => {
        const { store, imap, queued } = await homed();
        const f = await queued(imap);
        expect(await store.recipientReceipts.get(f.opId)).not.toBeNull();
        expect(await store.sendCopies.get(f.opId)).not.toBeNull();
        const r = await store.ops.cancelForwardOp(f.opId, "forward.reason.otherDevice", NOW + 20_000);
        expect(r.cancelled).toBe(true);
        expect(r.touched).toContain(f.sentThread);
        expect(await store.ops.get(f.opId)).toBeNull();
        expect(await store.recipientReceipts.get(f.opId)).toBeNull();
        expect(await store.sendCopies.get(f.opId)).toBeNull();
        expect((await store.threads.get(f.sentThread))?.messages.some((m) => m.id === f.sent) ?? false).toBe(false);
        expect(await store.forwards.get(f.forward)).toMatchObject({ state: "cancelled", reason: "forward.reason.otherDevice", opIds: [null] });
        expect(await store.ops.cancelForwardOp(f.opId, "x", NOW)).toEqual({ cancelled: false, touched: [] });
      });

      it("never cancels a send that's running, settled, or not a forward's", async () => {
        const { store, gmail, queued } = await homed();
        const f = await queued(gmail);
        const plain = await store.compose.queueSend({ accountId: gmail, to: [LUIS], cc: [], bcc: [], subject: "hi", bodyText: "hi", recordReply: false, now: NOW });
        expect((await store.ops.cancelForwardOp(plain.opId, "x", NOW)).cancelled).toBe(false);
        await store.ops.claimReady(NOW + FORWARD_DELAY_MS, 10);
        expect((await store.ops.cancelForwardOp(f.opId, "x", NOW)).cancelled).toBe(false);
        await store.ops.complete(f.opId, { providerMsgId: "g1" }, NOW + 1);
        expect((await store.ops.cancelForwardOp(f.opId, "x", NOW)).cancelled).toBe(false);
        expect((await store.ops.get(f.opId))?.state).toBe("succeeded");
      });

      it("leaving the home cancels what waits and hands back the sends not settled, of that account only", async () => {
        const { store, gmail, imap, arrive, queued } = await homed();
        const waiting = await arrive(gmail, NOW - 5);
        const [w] = await store.forwards.plan({ messageIds: [waiting.id], agentFiles: false, now: NOW });
        const sent = await queued(gmail);
        const other = await queued(imap);
        const left = await store.forwards.leaveHome(gmail, "forward.reason.otherDevice", NOW + 30_000);
        expect(left).toEqual({ cancelled: 1, opIds: [sent.opId] });
        expect(await store.forwards.get(w!.id)).toMatchObject({ state: "cancelled", reason: "forward.reason.otherDevice" });
        expect((await store.forwards.get(other.forward))?.state).toBe("queued");
        expect((await store.forwards.leaveHome(imap, "forward.reason.otherDevice", NOW + 30_000)).opIds).toEqual([other.opId]);
      });

      it("plans no forward, and arms no timer, for an account it may not send from now", async () => {
        const { store, gmail, imap, arrive } = await homed();
        const g = await arrive(gmail, NOW - 2), i = await arrive(imap, NOW - 1);
        const made = await store.forwards.plan({ messageIds: [g.id, i.id], agentFiles: false, now: NOW, skipAccounts: [gmail] });
        expect(made.map((r) => r.messageId)).toEqual([i.id]);
        expect(await store.forwards.nextDue({ skipAccounts: [imap] })).toBeNull();
        expect(await store.forwards.nextDue({ skipAccounts: [gmail] })).toBe(NOW + FORWARD_DELAY_MS);
        // once it may: the same marks plan it
        expect((await store.forwards.plan({ messageIds: [g.id], agentFiles: false, now: NOW + 1 })).map((r) => r.messageId)).toEqual([g.id]);
      });

      it("marks keep the server's receive time; the sent-through time stops before the earliest unfinished", async () => {
        const { store, gmail, arrive, queued } = await homed();
        const late = NOW - 3_600_000;
        expect(await store.forwards.unfinishedSince(gmail, { bodies: false })).toBeNull();
        const f = await queued(gmail, late);
        // queued and not settled: unfinished at its receive time
        expect(await store.forwards.unfinishedSince(gmail, { bodies: false })).toBe(late);
        await store.ops.claimReady(NOW + FORWARD_DELAY_MS, 10);
        await store.ops.complete(f.opId, { providerMsgId: "g1" }, NOW + FORWARD_DELAY_MS);
        expect(await store.forwards.unfinishedSince(gmail, { bodies: false })).toBeNull();
        // one waiting its 10 s, with no receive time: its mark's own
        const w = await arrive(gmail, undefined, NOW + 100);
        await store.forwards.plan({ messageIds: [w.id], agentFiles: false, now: NOW + 100 });
        expect(await store.forwards.unfinishedSince(gmail, { bodies: false })).toBe(NOW + 100);
        // a body that hasn't arrived counts only when a rule reads bodies
        const bare = await arrive(gmail, NOW - 7_200_000, NOW + 200, { bodyText: null, bodyState: "none" });
        expect(await store.forwards.unfinishedSince(gmail, { bodies: false })).toBe(NOW + 100);
        expect(await store.forwards.unfinishedSince(gmail, { bodies: true })).toBe(NOW - 7_200_000);
        void bare;
      });

      it("a take-over's backlog: by receive time, past plan 116's live-only gates, against the rule's since; counted, or planned once", async () => {
        const { store, gmail, imap, cat } = await homed();
        const H = 3_600_000;
        await store.forwards.setSince({ kind: "category", id: cat.id }, NOW - 10 * H);
        const mark = async (accountId: number, receivedAt: number) => {
          const m = msg({ accountId, date: NOW - 60_000, receivedAt });
          const r = await store.sync.ingest([m], { applyFilters: true, now: NOW, classifier: null, forwardEligible: true });
          return { id: r.inserted[0]!, thread: await threadOf(store, m.providerMsgId!) };
        };
        const early = await mark(gmail, NOW - 5 * H);
        const a = await mark(gmail, NOW - 3 * H);
        const b = await mark(gmail, NOW - 2 * H);
        await mark(gmail, NOW - 2 * H + 1);
        const other = await mark(imap, NOW - 2 * H);
        // filed by hand an hour after they arrived: plan 116's live-only gates refuse them
        for (const m of [early, a, b, other]) await store.categories.add({ categoryId: cat.id, threadIds: [m.thread], addedBy: "user", now: NOW + H });
        expect(await store.forwards.plan({ messageIds: [a.id, b.id], agentFiles: false, now: NOW + H })).toEqual([]);
        const range = { accountId: gmail, from: NOW - 4 * H, to: NOW, now: NOW + H };
        expect(await store.forwards.backlog({ ...range, plan: false })).toEqual({ messages: 2, first: NOW - 3 * H, last: NOW - 2 * H, made: [], next: null });
        // filed after a moment: only what a category took in after it
        expect((await store.forwards.backlog({ ...range, from: 0, filedAfter: NOW + H, plan: false })).messages).toBe(0);
        expect((await store.forwards.backlog({ ...range, from: 0, filedAfter: NOW, plan: false })).messages).toBe(3);
        // an approval missing for the account: none
        expect((await store.forwards.backlog({ ...range, skipRules: [{ kind: "category", id: cat.id, accountId: gmail }], plan: false })).messages).toBe(0);
        // never before the rule's since, never older than three days
        const late = { ...range, from: 0, filedAfter: NOW, plan: false as const };
        await store.forwards.setSince({ kind: "category", id: cat.id }, NOW - 2.5 * H);
        expect(await store.forwards.backlog(late)).toMatchObject({ messages: 1, first: NOW - 2 * H });
        await store.forwards.setSince({ kind: "category", id: cat.id }, NOW - 10 * H);
        expect(await store.forwards.backlog({ ...late, now: NOW - 4 * H + FORWARD_MAX_AGE_MS })).toMatchObject({ messages: 2, first: NOW - 3 * H });
        const planned = await store.forwards.backlog({ ...range, plan: true });
        expect(planned.made.map((r) => r.messageId)).toEqual([a.id, b.id]);
        expect(planned.made[0]).toMatchObject({ state: "waiting", accountId: gmail, dueAt: NOW + H + FORWARD_DELAY_MS });
        // once
        expect((await store.forwards.backlog({ ...range, plan: true })).messages).toBe(0);
      });

      it("a backlog comes a page of marks at a time: each page its own, the cursor to the next, the pages adding up to the whole", async () => {
        const { store, gmail, imap, cat } = await homed();
        const H = 3_600_000;
        await store.forwards.setSince({ kind: "category", id: cat.id }, NOW - 10 * H);
        const ids: number[] = [];
        for (let i = 0; i < 7; i++) {
          const accountId = i === 3 ? imap : gmail;
          const m = msg({ accountId, date: NOW - 60_000, receivedAt: NOW - (7 - i) * 60_000 });
          const r = await store.sync.ingest([m], { applyFilters: true, now: NOW, classifier: null, forwardEligible: true });
          await store.categories.add({ categoryId: cat.id, threadIds: [await threadOf(store, m.providerMsgId!)], addedBy: "user", now: NOW + H });
          ids.push(r.inserted[0]!);
        }
        const range = { accountId: gmail, from: 0, to: NOW, now: NOW + H };
        const whole = await store.forwards.backlog({ ...range, plan: false, limit: 100 });
        expect(whole).toMatchObject({ messages: 6, first: NOW - 7 * 60_000, last: NOW - 60_000, next: null });
        const pages: { messages: number; first: number | null; last: number | null; next: number | null }[] = [];
        for (let after: number | null = 0; after !== null; ) {
          const page = await store.forwards.backlog({ ...range, plan: false, after, limit: 3 });
          pages.push(page);
          after = page.next;
        }
        // three marks a page (the other account's passed over in its page), each page's own count and times
        expect(pages.map((p) => p.messages)).toEqual([3, 2, 1]);
        expect(pages[0]).toMatchObject({ first: NOW - 7 * 60_000, last: NOW - 5 * 60_000, next: ids[2] });
        expect(pages[1]).toMatchObject({ first: NOW - 3 * 60_000, last: NOW - 2 * 60_000, next: ids[5] });
        // planned a page at a time, once
        let made = 0;
        for (let after: number | null = 0; after !== null; ) {
          const page = await store.forwards.backlog({ ...range, plan: true, after, limit: 2 });
          made += page.made.length;
          after = page.next;
        }
        expect(made).toBe(6);
        expect((await store.forwards.backlog({ ...range, plan: true, limit: 100 })).messages).toBe(0);
      });

      it("the newest mark is a move's boundary; marks made after it are unfinished whatever their forwards", async () => {
        const { store, gmail, imap, arrive, queued } = await homed();
        expect(await store.forwards.lastMark()).toBe(0);
        const f = await queued(gmail, NOW - 5000);
        await store.ops.claimReady(NOW + FORWARD_DELAY_MS, 10);
        await store.ops.complete(f.opId, { providerMsgId: "g1" }, NOW + FORWARD_DELAY_MS);
        const boundary = await store.forwards.lastMark();
        expect(boundary).toBe(f.id);
        expect(await store.forwards.unfinishedSince(gmail, { bodies: false, unplannedAfter: boundary })).toBeNull();
        // mail marked after the boundary, never planned here: unfinished at its receive time (another account's never)
        const after = await arrive(gmail, NOW - 3000);
        await arrive(imap, NOW - 4000);
        expect(await store.forwards.lastMark()).toBeGreaterThan(after.id);
        expect(await store.forwards.unfinishedSince(gmail, { bodies: false })).toBeNull();
        expect(await store.forwards.unfinishedSince(gmail, { bodies: false, unplannedAfter: boundary })).toBe(NOW - 3000);
      });

      it("a move's hand-over point is whole only up to the latest forward that went or was decided (the final review's A2)", async () => {
        const { store, gmail, imap, arrive, queued } = await homed();
        expect(await store.forwards.settledThrough(gmail)).toBeNull();
        // queued, its send not settled: nothing went yet
        const f = await queued(gmail, NOW - 5000);
        expect(await store.forwards.settledThrough(gmail)).toBeNull();
        await store.ops.claimReady(NOW + FORWARD_DELAY_MS, 10);
        await store.ops.complete(f.opId, { providerMsgId: "g1" }, NOW + FORWARD_DELAY_MS);
        expect(await store.forwards.settledThrough(gmail)).toBe(NOW - 5000);
        // one waiting its 10 s doesn't count; cancelled by the person, it does (the new home must not send it either)
        const w = await arrive(gmail, NOW - 1000);
        const [row] = await store.forwards.plan({ messageIds: [w.id], agentFiles: false, now: NOW });
        expect(await store.forwards.settledThrough(gmail)).toBe(NOW - 5000);
        await store.forwards.cancel([row!.id], NOW);
        expect(await store.forwards.settledThrough(gmail)).toBe(NOW - 1000);
        expect(await store.forwards.settledThrough(imap)).toBeNull();
      });

      it("a filter saved with its forward paused (an import's) forwards nothing, and its forward turns on as any other", async () => {
        const { store, gmail, arrive } = await homed();
        const rule = { match: "all" as const, conditions: [{ field: "subject" as const, op: "contains" as const, value: "Subject" }], actions: [{ type: "forward" as const, to: [LUIS] }] };
        const paused = await store.filters.save({ name: "Importado", enabled: true, source: "manual", rule, forwardPaused: true }, NOW - 5000);
        const m = await arrive(gmail, NOW - 1000);
        const made = await store.forwards.plan({ messageIds: [m.id], agentFiles: false, now: NOW });
        expect(made.filter((r) => r.ruleKind === "filter")).toEqual([]);
        expect((await store.filters.get(paused.id))?.forwardPaused).toBe(true);
        // saved again by the person (turned on): it forwards new mail from then on
        await store.filters.save({ id: paused.id, name: "Importado", enabled: true, source: "manual", rule }, NOW + 1000);
        const next = await arrive(gmail, NOW + 1500, NOW + 2000);
        expect((await store.forwards.plan({ messageIds: [next.id], agentFiles: false, now: NOW + 2000 })).filter((r) => r.ruleKind === "filter").map((r) => r.messageId)).toEqual([next.id]);
      });

      it("planning leaves an account's marks up to its floor; the latest mark is a move's hand-over point", async () => {
        const { store, gmail, imap, cat, arrive } = await homed();
        // a filter that forwards, matching the mail as it comes in
        const filter = await store.filters.save({ name: "Todo", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "subject", op: "contains", value: "Subject" }], actions: [{ type: "forward", to: [LUIS] }] } }, NOW - 5000);
        const old = await arrive(gmail, NOW - 2000), late = await arrive(gmail, NOW - 500);
        const made = await store.forwards.plan({ messageIds: [old.id, late.id], agentFiles: false, now: NOW, floors: [{ accountId: gmail, after: NOW - 1000 }] });
        expect(made.map((r) => r.messageId)).toEqual([late.id, late.id]);
        const floors = [{ accountId: gmail, after: NOW - 1000 }];
        // a filter that forwards and matched it at arrival, and another forwarding category: below the floor, a person's
        // filing of the conversation into an unrelated category plans neither of them (A3: only that category's forward)
        const other = await store.categories.create("Otra", "cyan");
        await store.forwards.setCategory(other.id, { addresses: [LUIS], enabled: true }, NOW - 5000);
        const quiet = await store.categories.create("Sin reenvío", "lime");
        await store.categories.add({ categoryId: other.id, threadIds: [old.thread], addedBy: "filter", now: NOW - 2000 });
        await store.categories.add({ categoryId: quiet.id, threadIds: [old.thread], addedBy: "user", now: NOW });
        expect(await store.forwards.plan({ threadIds: [old.thread], filed: [{ threadId: old.thread, categoryIds: [quiet.id] }], agentFiles: false, now: NOW, floors })).toEqual([]);
        // the person filing that conversation by hand into the forwarding category: theirs, whenever (only that one)
        const filed = await store.forwards.plan({ threadIds: [old.thread], filed: [{ threadId: old.thread, categoryIds: [cat.id] }], agentFiles: false, now: NOW, floors });
        expect(filed.map((r) => [r.messageId, r.ruleKind, r.ruleId])).toEqual([[old.id, "category", cat.id]]);
        void filter;
        expect(await store.forwards.markedThrough(gmail)).toBe(NOW - 500);
        expect(await store.forwards.markedThrough(imap)).toBeNull();
      });

      it("an account with a synced forward keeps its marks three days, the others a day", async () => {
        const { store, gmail, imap, arrive } = await homed();
        const g = await arrive(gmail, NOW), i = await arrive(imap, NOW);
        await store.forwards.prune(NOW + FORWARD_ELIGIBLE_MS + 1, { keepAccounts: [gmail] });
        expect(await store.forwards.eligiblePage(NOW, 0, 10)).toEqual([g.id]);
        await store.forwards.prune(NOW + FORWARD_TAKEOVER_MS + 1, { keepAccounts: [gmail] });
        expect(await store.forwards.eligiblePage(NOW, 0, 10)).toEqual([]);
        void i;
      });
    });
  });
}
