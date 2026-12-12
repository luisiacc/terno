import { HANDED, type HandoffItem } from "@terno/core";
import { describe, expect, it } from "vitest";
import type { DatedFinish, DatedWrite } from "../dated";
import type { MailStore } from "../mail-store";
import type { SyncChange } from "../sync-records";
import type { IncomingMessage } from "../types";
import { msg, threadOf, withAccounts } from "./fixtures";

const NOW = Date.UTC(2026, 10, 13, 12);
const DAY = 86_400_000;
const ACCT = "acct-a";
const me = { name: "Me", email: "me0@example.com" };
const elena = { name: "Elena Ruiz", email: "elena@school.test" };
const jess = { name: "Jess Okafor", email: "jess@home.test" };
const hlc = (n: number) => `${NOW.toString(36).padStart(10, "0")}.${n.toString(36).padStart(4, "0")}.i1`;
let n = 0;
const change = (key: string): SyncChange => {
  const at = hlc(++n);
  const v = JSON.stringify({ k: key });
  return { acct: ACCT, mirror: [{ kind: "act", key, hlc: at, deleted: false, value: v, holds: "h", anchors: ["a1"] }], outbox: [{ kind: "act", key, hlc: at, payload: JSON.stringify({ v, d: false, h: "h" }) }], now: NOW };
};

/**
 * Plan 320 §6: what the person's acts on AI rows rest on in both stores. An item's identity is frozen when it's read (its
 * words and due day as the reader wrote them, whatever a later mail's move or a Change… does to the row); every act command
 * writes its record with the change, in the same unit, and nothing when it changed nothing (a stale revision); another
 * device's Hand to… names whom it went to; a confirmed forward's hand-off records what it closed.
 */
export function defineAiActsConformance(fresh: () => Promise<MailStore>): void {
  describe("the person's acts on AI rows (plan 320 §6)", () => {
    const queued = async (s: MailStore) => (await s.syncRecords.outbox.next(ACCT, 100)).map((e) => e.key).sort();

    async function setup() {
      const store = await fresh();
      const [accountId] = await withAccounts(store, 1);
      const got = async (over: Partial<IncomingMessage> = {}) => {
        const m = msg({ accountId: accountId!, from: elena, to: [me], date: NOW - 60_000, ...over });
        const r = await store.sync.ingest([m], { applyFilters: false, now: NOW, classifier: null, datedMail: { since: null } });
        return { id: r.inserted[0]!, thread: await threadOf(store, m.providerMsgId!) };
      };
      const item = (over: Partial<DatedWrite> = {}): DatedWrite => ({ kind: "respond", item: 0, text: "Send Elena the signed slip", quote: "by Friday", dueDay: "2026-11-20", dueAt: NOW + 7 * DAY, timed: false, dated: true, actAt: NOW + 4 * DAY, ...over });
      const finish = (messageId: number, threadId: number, over: Partial<DatedFinish> = {}) =>
        store.dated.finish({ messageId, threadId, fromScan: false, rows: [], settled: [], now: NOW, model: "m", provider: "p", promptVersion: 1, clearGeneration: store.dated.clearGeneration(), ...over });
      const promise = async (key: string) => {
        const m = msg({ accountId: accountId!, from: me, to: [elena], isSent: true, inInbox: false, rfcMessageId: `${key}@x`, date: NOW - 9000, providerMsgId: `${key}-sent` });
        const r = await store.sync.ingest([m], { applyFilters: false, now: NOW, classifier: null, liveSent: { wanted: true } });
        const thread = await threadOf(store, `${key}-sent`);
        await store.followups.finish({ messageId: r.inserted[0]!, threadId: thread, fromScan: false, rows: [{ kind: "promise", item: 0, text: "send the script", quote: "I'll send the script", personName: elena.name, personEmail: elena.email, dueAt: Date.UTC(2026, 10, 14, 15), dated: true }], kept: [], now: NOW, model: "m", provider: "p", promptVersion: 1, clearGeneration: store.followups.clearGeneration() });
        return { messageId: r.inserted[0]!, thread, row: (await store.followups.ofThread(thread))[0]! };
      };
      return { store, accountId: accountId!, got, item, finish, promise };
    }

    it("an item's words and day as read are its identity: a later mail's move and a Change… leave them; by message and by row", async () => {
      const { store, got, item, finish, promise } = await setup();
      const slip = await got({ providerMsgId: "slip", rfcMessageId: "slip@x" });
      await finish(slip.id, slip.thread, { rows: [item(), item({ item: 1, kind: "pay", text: "Pay $12 for the bus", dueDay: "2026-11-21" })] });
      const [a, b] = await store.dated.ofThread(slip.thread);
      // a later mail moves the slip with new words; the person changes the bus's day
      const later = await got({ providerMsgId: "later", inReplyTo: "slip@x", references: ["slip@x"], date: NOW - 30_000 });
      await finish(later.id, later.thread, { moved: [{ id: a!.id, dueDay: "2026-11-24", dueAt: NOW + 11 * DAY, timed: false, actAt: NOW + 8 * DAY, text: "Send Elena the slip by Tuesday" }] });
      expect(await store.dated.get(a!.id)).toMatchObject({ dueDay: "2026-11-24", text: "Send Elena the slip by Tuesday" });
      expect(await store.today.schedule({ at: NOW, dated: [{ id: b!.id, revision: b!.revision, to: { dueDay: "2026-11-25", dueAt: NOW + 12 * DAY, timed: false, actAt: NOW + 9 * DAY } }], promises: [] })).not.toBeNull();
      const p = await promise("script");
      await store.today.schedule({ at: NOW, dated: [], promises: [{ id: p.row.id, revision: p.row.revision, to: { dueAt: NOW + 5 * DAY, timed: false, state: "open" } }] });
      const byMessage = await store.today.identities({ messageIds: [slip.id, p.messageId, later.id] });
      expect(byMessage.sort((x, y) => x.id - y.id || x.source.localeCompare(y.source))).toEqual(
        [
          { source: "dated", id: a!.id, threadId: slip.thread, messageId: slip.id, item: 0, kind: "respond", text: "Send Elena the signed slip", day: "2026-11-20" },
          { source: "dated", id: b!.id, threadId: slip.thread, messageId: slip.id, item: 1, kind: "pay", text: "Pay $12 for the bus", day: "2026-11-21" },
          { source: "promise", id: p.row.id, threadId: p.thread, messageId: p.messageId, item: 0, kind: "promise", text: "send the script", day: "2026-11-14" },
        ].sort((x, y) => x.id - y.id || x.source.localeCompare(y.source)),
      );
      expect(await store.today.identities({ refs: [{ source: "promise", id: p.row.id }, { source: "dated", id: b!.id }, { source: "dated", id: 999_999 }] })).toEqual(expect.arrayContaining([expect.objectContaining({ source: "promise", id: p.row.id, day: "2026-11-14" }), expect.objectContaining({ source: "dated", id: b!.id, day: "2026-11-21" })]));
      expect(await store.today.identities({ refs: [{ source: "dated", id: 999_999 }], messageIds: [999_999] })).toEqual([]);
    });

    it("a wanted item's identity is its words, kind, day and quote; its act and Undo write their records only when they apply", async () => {
      const { store, got } = await setup();
      const m = await got({ providerMsgId: "gym", rfcMessageId: "gym@x" });
      expect(await store.whatMatters.wanted.marks.add({ messageId: m.id, threadId: m.thread, arrivedAt: NOW - 60_000, source: "live" }, NOW)).toBe(true);
      expect(await store.whatMatters.wanted.finish({ messageId: m.id, threadId: m.thread, senderKey: "elena@school.test", arrivedAt: NOW - 60_000, rows: [{ kind: "event", text: "Spin class", quote: "Spin at 6", dueDay: "2026-11-15", dueAt: NOW + 2 * DAY, timed: true, dated: true, actAt: NOW + DAY, rules: ["r1"] }], now: NOW, model: "m", provider: "p", promptVersion: 1, fromLook: false, revision: 0 })).toBe("written");
      const [w] = await store.whatMatters.wanted.ofThread(m.thread);
      expect(await store.today.identities({ messageIds: [m.id] })).toEqual([{ source: "wanted", id: w!.id, threadId: m.thread, messageId: m.id, item: -1, kind: "event", text: "Spin class", day: "2026-11-15", quote: "Spin at 6" }]);
      expect(await store.whatMatters.wanted.act([{ id: w!.id, revision: w!.revision + 3, patch: { state: "done" } }], change("W-stale"))).toBeNull();
      const before = await store.whatMatters.wanted.act([{ id: w!.id, revision: w!.revision, patch: { state: "done", closedReason: "user", closedAt: NOW } }], change("W"));
      expect(before).not.toBeNull();
      expect(await store.whatMatters.wanted.restore(before!, change("W-undo"))).toBe(true);
      expect(await store.whatMatters.wanted.restore(before!, change("W-undo-again"))).toBe(false);
      expect(await queued(store)).toEqual(["W", "W-undo"]);
    });

    it("Done, Later, their Undo, Change… and its Undo write their records with the change, and nothing when stale", async () => {
      const { store, got, item, finish, promise } = await setup();
      const slip = await got({ providerMsgId: "slip", rfcMessageId: "slip@x" });
      await finish(slip.id, slip.thread, { rows: [item()] });
      const [row] = await store.dated.ofThread(slip.thread);
      const done = { state: "done" as const, closedReason: "user", closedAt: NOW };
      expect(await store.today.act({ dated: [{ id: row!.id, revision: row!.revision + 1, patch: done }], promises: [] }, change("stale"))).toBeNull();
      const acted = await store.today.act({ dated: [{ id: row!.id, revision: row!.revision, patch: done }], promises: [] }, change("done"));
      expect(acted).not.toBeNull();
      expect(await store.today.restore(acted!, change("reopen"))).toBe(true);
      expect(await store.today.restore(acted!, change("reopen-stale"))).toBe(false);
      const now = (await store.dated.get(row!.id))!;
      const changed = await store.today.schedule({ at: NOW, dated: [{ id: now.id, revision: now.revision, to: { dueDay: "2026-11-25", dueAt: NOW + 12 * DAY, timed: false, actAt: NOW + 9 * DAY } }], promises: [] }, change("change"));
      expect(await store.today.schedule({ at: NOW, dated: [{ id: now.id, revision: now.revision, to: { dueDay: "2026-11-26", dueAt: NOW + 13 * DAY, timed: false, actAt: NOW + 9 * DAY } }], promises: [] }, change("change-stale"))).toBeNull();
      expect(await store.today.unschedule(changed!, change("unchange"))).toBe(true);
      expect(await store.today.unschedule(changed!, change("unchange-stale"))).toBe(false);
      // a follow-up's own act (a wait, a promise of theirs) and its Undo
      const p = await promise("script");
      expect(await store.followups.update(p.row.id, p.row.revision + 1, { state: "done" }, change("f-stale"))).toBeNull();
      const f = await store.followups.update(p.row.id, p.row.revision, { state: "dismissed", inboxState: "none", closedReason: "user", closedAt: NOW }, change("f"));
      expect(await store.followups.restore([{ snapshot: f!, expectRevision: f!.revision + 1, sync: change("f-undo") }])).toBe(1);
      expect(await store.followups.restore([{ snapshot: f!, expectRevision: f!.revision + 1, sync: change("f-undo-stale") }])).toBe(0);
      // G10b: an Undo of two whose one row changed since writes the other's record only
      const q = await promise("brochure");
      const g = await store.followups.update(q.row.id, q.row.revision, { state: "done", inboxState: "none", closedReason: "user", closedAt: NOW }, change("g"));
      const h = await store.followups.update(p.row.id, f!.revision + 2, { state: "done", inboxState: "none", closedReason: "user", closedAt: NOW }, change("h"));
      expect(await store.followups.restore([{ snapshot: g!, expectRevision: g!.revision + 1, sync: change("g-undo") }, { snapshot: h!, expectRevision: h!.revision + 5, sync: change("h-undo-stale") }])).toBe(1);
      expect(await queued(store)).toEqual(["change", "done", "f", "f-undo", "g", "g-undo", "h", "reopen", "unchange"]);
    });

    it("plan 413: the rows the person closed (Done, Remove, Hand to…), one source at a time, newest closing first, paged without a skip; nothing a reader or mail closed", async () => {
      const { store, got, item, finish, promise } = await setup();
      const slip = await got({ providerMsgId: "slip", rfcMessageId: "slip@x" });
      await finish(slip.id, slip.thread, { rows: [0, 1, 2, 3, 4, 5].map((i) => item({ item: i, kind: i === 5 ? "pay" : "respond", text: `Item ${i}` })) });
      const rows = await store.dated.ofThread(slip.thread);
      const byItem = new Map(rows.map((r) => [r.item, r]));
      const close = (i: number, patch: Record<string, unknown>) => store.today.act({ dated: [{ id: byItem.get(i)!.id, revision: byItem.get(i)!.revision, patch }], promises: [] });
      // two at the same moment (a tie the cursor walks past by id), one removed, one handed, one the reader settled
      await close(0, { state: "done", closedReason: "user", closedAt: NOW - DAY });
      await close(1, { state: "done", closedReason: "user", closedAt: NOW - DAY });
      await close(2, { state: "dismissed", closedReason: "user", closedAt: NOW - 2 * DAY });
      await close(3, { state: "done", closedReason: HANDED, closedAt: NOW - 3 * DAY, handedTo: jess });
      await close(4, { state: "settled", closedReason: "answered", closedAt: NOW - 1000 });
      // and one long before the window
      await close(5, { state: "done", closedReason: "user", closedAt: NOW - 200 * DAY });
      const page = (after: { at: number; id: number } | null, limit: number, since = NOW - 120 * DAY) => store.today.decided({ source: "dated", since, after, limit });
      const [i0, i1] = [byItem.get(0)!.id, byItem.get(1)!.id].sort((a, b) => b - a);
      const first = await page(null, 2);
      expect(first.map((r) => r.id)).toEqual([i0, i1]);
      expect(first[0]).toMatchObject({ source: "dated", threadId: slip.thread, messageId: slip.id, kind: "respond", day: "2026-11-20", state: "done", closedReason: "user", closedAt: NOW - DAY, handedTo: null });
      const rest = await page({ at: first[1]!.closedAt, id: first[1]!.id }, 5);
      expect(rest.map((r) => [r.item, r.state, r.closedReason])).toEqual([[2, "dismissed", "user"], [3, "done", HANDED]]);
      expect(rest[1]).toMatchObject({ handedTo: jess, text: "Item 3" });
      expect(await page({ at: rest[1]!.closedAt, id: rest[1]!.id }, 5)).toEqual([]);
      // `since`: only what was closed from then on
      expect((await page(null, 10, NOW - DAY)).map((r) => r.item).sort()).toEqual([0, 1]);
      // the words and day as read, whatever a later move did
      await finish(slip.id, slip.thread, { moved: [{ id: byItem.get(2)!.id, dueDay: "2026-11-28", dueAt: NOW + 15 * DAY, timed: false, actAt: NOW + 12 * DAY, text: "Moved words" }] });
      expect((await page(null, 10)).find((r) => r.item === 2)).toMatchObject({ text: "Item 2", day: "2026-11-20" });
      // a reopened row leaves the list
      const reopened = (await store.dated.get(byItem.get(0)!.id))!;
      await store.today.act({ dated: [{ id: reopened.id, revision: reopened.revision, patch: { state: "open", closedReason: null, closedAt: null } }], promises: [] });
      expect((await page(null, 10)).map((r) => r.item).sort()).toEqual([1, 2, 3]);
      // a promise of yours and a wait the person closed; one closed by their reply isn't theirs
      const p = await promise("script");
      await store.followups.update(p.row.id, p.row.revision, { state: "done", inboxState: "none", closedReason: "user", closedAt: NOW - 5000 });
      const q = await promise("brochure");
      await store.followups.update(q.row.id, q.row.revision, { state: "done", inboxState: "none", closedReason: "replied", closedAt: NOW - 4000 });
      expect(await store.today.decided({ source: "promise", since: 0, after: null, limit: 10 })).toEqual([expect.objectContaining({ source: "promise", id: p.row.id, messageId: p.messageId, kind: "promise", day: "2026-11-14", state: "done", closedAt: NOW - 5000, revision: p.row.revision + 1 })]);
      // an item the words brought
      const m = await got({ providerMsgId: "gym", rfcMessageId: "gym@x" });
      await store.whatMatters.wanted.marks.add({ messageId: m.id, threadId: m.thread, arrivedAt: NOW - 60_000, source: "live" }, NOW);
      await store.whatMatters.wanted.finish({ messageId: m.id, threadId: m.thread, senderKey: "elena@school.test", arrivedAt: NOW - 60_000, rows: [{ kind: "event", text: "Spin class", quote: "Spin at 6", dueDay: "2026-11-15", dueAt: NOW + 2 * DAY, timed: true, dated: true, actAt: NOW + DAY, rules: ["r1"] }], now: NOW, model: "m", provider: "p", promptVersion: 1, fromLook: false, revision: 0 });
      const [w] = await store.whatMatters.wanted.ofThread(m.thread);
      expect(await store.today.decided({ source: "wanted", since: 0, after: null, limit: 10 })).toEqual([]);
      await store.whatMatters.wanted.act([{ id: w!.id, revision: w!.revision, patch: { state: "dismissed", closedReason: "user", closedAt: NOW - 100 } }]);
      expect(await store.today.decided({ source: "wanted", since: 0, after: null, limit: 10 })).toEqual([{ source: "wanted", id: w!.id, threadId: m.thread, messageId: m.id, item: -1, kind: "event", text: "Spin class", day: "2026-11-15", quote: "Spin at 6", state: "dismissed", closedReason: "user", closedAt: NOW - 100, handedTo: null, revision: w!.revision + 1 }]);
    });

    it("another device's Hand to… closes an item as handed to whom it went; its Reopen takes the name away", async () => {
      const { store, got, item, finish } = await setup();
      const slip = await got({ providerMsgId: "slip", rfcMessageId: "slip@x" });
      await finish(slip.id, slip.thread, { rows: [item()] });
      const [row] = await store.dated.ofThread(slip.thread);
      await store.today.act({ dated: [{ id: row!.id, revision: row!.revision, patch: { state: "done", closedReason: HANDED, closedAt: NOW, handedTo: jess } }], promises: [] });
      expect(await store.dated.get(row!.id)).toMatchObject({ state: "done", closedReason: HANDED, handedTo: jess, revision: row!.revision + 1 });
      await store.today.act({ dated: [{ id: row!.id, revision: row!.revision + 1, patch: { state: "open", closedReason: null, closedAt: null, handedTo: null } }], promises: [] });
      expect(await store.dated.get(row!.id)).toMatchObject({ state: "open", closedReason: null, handedTo: null });
    });

    it("Reply ready: used or dismissed writes its record with the transition, and nothing when refused", async () => {
      const { store, accountId } = await setup();
      await store.sync.ingest([msg({ accountId, date: NOW - 1000, providerMsgId: "r-1", providerThreadId: "t" })], { applyFilters: false, now: NOW, classifier: null });
      const thread = await threadOf(store, "r-1");
      const stamp = (await store.aiSummaries.sources(thread))!.stamp;
      await store.replies.finish({ rowId: "row-1", expect: null, threadId: thread, sourceStamp: stamp, generationKey: "k", answeringMessageId: 1, state: "ready", body: "Hello", used: null, checks: null, to: [], cc: [], model: "m", provider: "p", promptVersion: 1, generatedAt: NOW, clearGeneration: store.replies.clearGeneration(), answers: [] });
      expect(await store.replies.transition(thread, { rowId: "row-1", state: "ready", revision: 4 }, "dismissed", change("r-stale"))).toBeNull();
      expect(await store.replies.transition(thread, { rowId: "row-1", state: "ready", revision: 0 }, "dismissed", change("r"))).toMatchObject({ state: "dismissed" });
      expect(await queued(store)).toEqual(["r"]);
    });

    it("a confirmed forward's hand-off records what it closed, in the same commit; a request it answered isn't the person's act", async () => {
      const { store, accountId, got, item, finish } = await setup();
      const src = await got({ providerMsgId: "trip", rfcMessageId: "trip@x" });
      await finish(src.id, src.thread, { rows: [item(), item({ item: 1, kind: "pay", text: "Pay $12 for the bus" })] });
      const [form, bus] = await store.dated.ofThread(src.thread);
      const handoff = { items: [{ source: "dated" as const, id: form!.id, revision: form!.revision, named: true }, { source: "dated" as const, id: bus!.id, revision: bus!.revision, answered: true }] };
      const d = (await store.drafts.save({ accountId, mode: "forward", threadId: src.thread, forwardOfMessageId: src.id, to: [jess], cc: [], subject: "Fwd", bodyText: "x", handoff }, NOW))!;
      const q = await store.compose.queueSend({ accountId, to: [jess], cc: [], bcc: [], subject: "Fwd", bodyText: "x", draftId: d.id, draftGeneration: d.generation!, draftRevision: d.revision, recordReply: false, now: NOW });
      await store.ops.claimReady(NOW, 20);
      const asked: { closed: HandoffItem[]; to: unknown }[] = [];
      const done = await store.ops.complete(q.opId, { providerMsgId: "fwd-1" }, NOW, {
        handed: (closed, to) => {
          asked.push({ closed: [...closed], to });
          return change("handed");
        },
      });
      expect(done.handed).toBe(true);
      expect(asked).toEqual([{ closed: [expect.objectContaining({ id: form!.id, named: true })], to: { name: jess.name, email: jess.email } }]);
      expect(await queued(store)).toEqual(["handed"]);
    });
  });
}
