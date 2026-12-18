import "fake-indexeddb/auto";
/**
 * Plan 17 on IndexedDB, what only this adapter has to bound (Codex review 2):
 * the queue's first slice before anything listed, a sender job's walk, and
 * one very long conversation, each a bounded amount of work a slice.
 */
import type { IncomingMessage, Platform } from "@terno/store";
import { describe, expect, it, vi } from "vitest";
import { backfillSlice, BIG_THREAD, FactsQueue, type RecencyOrder } from "./facts";
import type { MemDb } from "./mem";
import { createMemDb } from "./schema";
import { IdbMailStore } from "./store";

const NOW = Date.UTC(2026, 9, 22, 15, 30);
const platform: Pick<Platform, "uuid" | "yield"> = { uuid: () => crypto.randomUUID(), yield: () => new Promise((r) => setTimeout(r, 0)) };

function message(accountId: number, i: number, over: Partial<IncomingMessage> = {}): IncomingMessage {
  return {
    accountId,
    providerMsgId: `m${i}`,
    providerThreadId: null,
    rfcMessageId: `m${i}@x`,
    inReplyTo: null,
    references: [],
    from: { name: "", email: "carlos@acme.com" },
    to: [{ name: "", email: "me@example.com" }],
    cc: [],
    bcc: [],
    subject: `S ${i}`,
    date: NOW - i * 1000,
    snippet: "",
    bodyText: "x",
    bodyHtml: null,
    bodyState: "full",
    listId: null,
    isRead: false,
    isStarred: false,
    inInbox: true,
    isSent: false,
    isDraft: false,
    isTrash: false,
    isSpam: false,
    hasAttachments: false,
    size: 10,
    ...over,
  };
}

describe("the facts backfill's bounds on IndexedDB (Codex review 2)", () => {
  it("before anything listed, the queue walks ids: it never asks for the recency order (a sort of every thread) (#1)", () => {
    const db = createMemDb();
    db.tx(() => {
      db.table("accounts").insert({ id: 1 });
      for (let id = 1; id <= 6000; id++) db.table("threads").insert({ id, account_id: 1, last_date: id, person: null, waiting_since: null });
    });
    const queue = new FactsQueue(db);
    const current = vi.fn(() => {
      throw new Error("sorted every thread");
    });
    const recency: RecencyOrder = { ready: false, current, after: () => 0 };
    const first = queue.next(50, recency);
    expect(first).toEqual(Array.from({ length: 50 }, (_, i) => 6000 - i));
    expect(queue.next(50, recency)[0]).toBe(5950);
    expect(current).not.toHaveBeenCalled();
  });

  it("a sender job reads its next messages through the index, never the sender's whole history a slice (#2)", async () => {
    const store = await IdbMailStore.open({ name: `facts-sender-${Date.now()}`, factory: indexedDB, platform, instantSearch: false });
    const { account } = await store.accounts.create({ kind: "imap", email: "me@example.com", displayName: "Me", color: "brown", now: 0 });
    await store.sync.ingest(Array.from({ length: 600 }, (_, i) => message(account.id, i, { from: { name: "", email: "support@shop.com" } })), { applyFilters: false, now: NOW, classifier: null });
    await store.sync.ingest([message(account.id, 9999, { from: { name: "", email: "me@example.com" }, to: [{ name: "", email: "support@shop.com" }], isSent: true, inInbox: false })], { applyFilters: false, now: NOW, classifier: null });
    expect(await store.facts.idle()).toBe(false);
    const messages = (store as unknown as { db: { table(n: string): { by(...a: unknown[]): unknown[] } } }).db.table("messages");
    const by = vi.spyOn(messages, "by");
    let slices = 0;
    for (;;) {
      const r = await store.facts.backfill({ limit: 50 });
      slices++;
      expect(r.processed).toBeLessThanOrEqual(50);
      if (!r.more) break;
    }
    expect(slices).toBeGreaterThanOrEqual(12);
    expect(by.mock.calls.filter(([index]) => index === "from")).toEqual([]);
    expect((await store.debug.snapshot()).threads.filter((t) => t.person === true).length).toBe(600);
    await store.close();
  });

  it("a sender job's walk follows what committed: a reverted slice, and a reverted command that took all the sender's mail, are walked again (Codex review 3, #1)", async () => {
    for (const scenario of ["reverted slice", "reverted deletion"] as const) {
      const store = await IdbMailStore.open({ name: `facts-revert-${scenario.length}-${Date.now()}`, factory: indexedDB, platform, instantSearch: false });
      const { account } = await store.accounts.create({ kind: "imap", email: "me@example.com", displayName: "Me", color: "brown", now: 0 });
      await store.sync.ingest(Array.from({ length: 600 }, (_, i) => message(account.id, i, { from: { name: "", email: "support@shop.com" } })), { applyFilters: false, now: NOW, classifier: null });
      await store.sync.ingest([message(account.id, 9999, { from: { name: "", email: "me@example.com" }, to: [{ name: "", email: "support@shop.com" }], isSent: true, inInbox: false })], { applyFilters: false, now: NOW, classifier: null });
      const inner = store as unknown as { db: MemDb; c: { facts: FactsQueue; order: RecencyOrder } };
      const { db } = inner;
      // a unit that commits in memory, then IndexedDB refuses it: what IdbMailStore.command does on a failed write
      const reverted = (fn: () => void) => {
        db.tx(fn);
        db.takeCommit();
        db.revert();
      };
      if (scenario === "reverted slice") reverted(() => backfillSlice(db, inner.c.facts, inner.c.order, 50));
      else {
        await store.facts.backfill({ limit: 50 });
        reverted(() => {
          const messages = db.table("messages");
          for (const m of messages.by("from", "support@shop.com")) messages.delete(m.id);
        });
      }
      for (;;) if (!(await store.facts.backfill({ limit: 50 })).more) break;
      expect((await store.debug.snapshot()).threads.filter((t) => t.person === true).length, scenario).toBe(600);
      await store.close();
    }
  });

  it("after a reverted slice the address is walked again from its start, in bounded slices: an update that moved a key loses nothing (Codex review 4)", async () => {
    const store = await IdbMailStore.open({ name: `facts-replay-${Date.now()}`, factory: indexedDB, platform, instantSearch: false });
    const { account } = await store.accounts.create({ kind: "imap", email: "me@example.com", displayName: "Me", color: "brown", now: 0 });
    await store.sync.ingest(Array.from({ length: 600 }, (_, i) => message(account.id, i, { from: { name: "", email: "support@shop.com" } })), { applyFilters: false, now: NOW, classifier: null });
    await store.sync.ingest([message(account.id, 9999, { from: { name: "", email: "me@example.com" }, to: [{ name: "", email: "support@shop.com" }], isSent: true, inInbox: false })], { applyFilters: false, now: NOW, classifier: null });
    for (let i = 0; i < 4; i++) await store.facts.backfill({ limit: 50 });
    // an update moves the first message's key to the end of the sender's set; then a slice is reverted
    const first = (await store.debug.snapshot()).messages.find((m) => m.providerMsgId === "m0")!;
    await store.threads.act({ threadIds: [first.threadId], action: "markRead", signal: null, now: NOW });
    const inner = store as unknown as { db: MemDb; c: { facts: FactsQueue; order: RecencyOrder } };
    inner.db.tx(() => backfillSlice(inner.db, inner.c.facts, inner.c.order, 50));
    inner.db.takeCommit();
    inner.db.revert();
    // the next slice replays from the start, reading `limit` keys, never skipping hundreds
    const messages = inner.db.table("messages");
    const keysBy = messages.keysBy.bind(messages);
    let steps = 0;
    const spy = vi.spyOn(messages, "keysBy").mockImplementation((...args) => {
      const keys = keysBy(...args);
      return { next: () => (steps++, keys.next()), [Symbol.iterator]() { return this; } } as IterableIterator<unknown> as never;
    });
    const r = await store.facts.backfill({ limit: 5 });
    expect(r.processed).toBeLessThanOrEqual(5);
    expect(steps).toBeLessThanOrEqual(6);
    spy.mockRestore();
    for (;;) if (!(await store.facts.backfill({ limit: 50 })).more) break;
    expect((await store.debug.snapshot()).threads.filter((t) => t.person === true).length).toBe(600);
    await store.close();
  });

  it("a replay that is itself reverted is walked again too: the slice count only moves forward (Codex review 5)", async () => {
    const store = await IdbMailStore.open({ name: `facts-replay2-${Date.now()}`, factory: indexedDB, platform, instantSearch: false });
    const { account } = await store.accounts.create({ kind: "imap", email: "me@example.com", displayName: "Me", color: "brown", now: 0 });
    await store.sync.ingest(Array.from({ length: 600 }, (_, i) => message(account.id, i, { from: { name: "", email: "support@shop.com" } })), { applyFilters: false, now: NOW, classifier: null });
    await store.sync.ingest([message(account.id, 9999, { from: { name: "", email: "me@example.com" }, to: [{ name: "", email: "support@shop.com" }], isSent: true, inInbox: false })], { applyFilters: false, now: NOW, classifier: null });
    await store.facts.backfill({ limit: 200 });
    const first = (await store.debug.snapshot()).messages.find((m) => m.providerMsgId === "m0")!;
    await store.threads.act({ threadIds: [first.threadId], action: "markRead", signal: null, now: NOW });
    const inner = store as unknown as { db: MemDb; c: { facts: FactsQueue; order: RecencyOrder } };
    const reverted = (limit: number) => {
      inner.db.tx(() => backfillSlice(inner.db, inner.c.facts, inner.c.order, limit));
      inner.db.takeCommit();
      inner.db.revert();
    };
    reverted(50);
    // the replay from the start reads 200 again, and is reverted as well
    reverted(200);
    for (;;) if (!(await store.facts.backfill({ limit: 50 })).more) break;
    expect((await store.debug.snapshot()).threads.filter((t) => t.person === true).length).toBe(600);
    await store.close();
  });

  it(`a conversation longer than ${BIG_THREAD} messages is read in chunks, one a slice, to the facts of its newest 200 (#3)`, async () => {
    const store = await IdbMailStore.open({ name: `facts-big-${Date.now()}`, factory: indexedDB, platform, instantSearch: false });
    const { account } = await store.accounts.create({ kind: "imap", email: "me@example.com", displayName: "Me", color: "brown", now: 0 });
    const n = 3 * BIG_THREAD;
    // Carlos once, then you, n times: the window holds only your mail (no one else lately)
    const thread = Array.from({ length: n + 1 }, (_, i) =>
      message(account.id, i, { providerThreadId: null, rfcMessageId: `big${i}@x`, inReplyTo: i ? `big${i - 1}@x` : null, references: i ? [`big${i - 1}@x`] : [], date: NOW - (n + 1 - i) * 1000, ...(i ? { from: { name: "", email: "me@example.com" }, to: [{ name: "", email: "carlos@acme.com" }], isSent: true, inInbox: false } : {}) }),
    );
    for (let i = 0; i < thread.length; i += 2000) await store.sync.ingest(thread.slice(i, i + 2000), { applyFilters: false, now: NOW, classifier: null });
    expect((await store.debug.snapshot()).threads.map((t) => t.person)).toEqual([false]);
    await store.debug.resetFacts();
    let slices = 0;
    for (;;) {
      const r = await store.facts.backfill({ limit: 100_000 });
      if (r.phase !== "senders") slices++;
      if (!r.more) break;
    }
    // after the senders phase: at least three chunks of the long one (it isn't read whole in one slice), and the end
    expect(slices).toBeGreaterThanOrEqual(4);
    expect((await store.debug.snapshot()).threads.map((t) => [t.person, t.waitingSince])).toEqual([[false, null]]);
    await store.close();
  });
});

describe("plan 419: the newsletter fact's own backfill on IndexedDB (revision 7)", () => {
  it("after the logical schema's v97 (no fact yet): Waiting known meanwhile, filled in slices, nothing put in search's outbox", async () => {
    const store = await IdbMailStore.open({ name: `facts-news-${Date.now()}`, factory: indexedDB, platform, instantSearch: false });
    const { account } = await store.accounts.create({ kind: "imap", email: "me@example.com", displayName: "Me", color: "brown", now: 0 });
    await store.sync.ingest(
      Array.from({ length: 9 }, (_, i) => message(account.id, i, i % 3 ? { from: { name: "", email: `news${i}@shop.com` }, listId: "<weekly.shop.com>" } : {})),
      { applyFilters: false, now: NOW, classifier: null },
    );
    for (;;) if (!(await store.facts.backfill({ limit: 50 })).more) break;
    const { db } = store as unknown as { db: MemDb };
    const threads = db.table("threads");
    const facts = () => [...threads.rows.values()].map((t) => [t.id, t.newsletter ?? null, t.newsletter_from ?? null]).sort((a, b) => (a[0] as number) - (b[0] as number));
    const computed = facts();
    expect(computed.filter((t) => t[1] === 1)).toHaveLength(6);
    const waiting = (await store.threads.counts(NOW)).inboxWaiting;
    expect(waiting).not.toBeNull();
    // a mailbox from before: the fields absent
    // a copy: the loop writes the rows it walks
    const rows = [...threads.rows.values()];
    db.tx(() => {
      for (const t of rows) {
        const { newsletter: _n, newsletter_from: _f, ...rest } = t;
        threads.put(rest);
      }
    });
    db.takeCommit();
    db.confirm();
    const seq = () => db.table("search_state").get(1)!.seq as number;
    const before = seq();
    expect(await store.facts.idle()).toBe(false);
    expect((await store.threads.counts(NOW)).inboxWaiting).toBe(waiting);
    let slices = 0;
    for (;;) {
      const r = await store.facts.backfill({ limit: 2 });
      slices++;
      expect((await store.threads.counts(NOW)).inboxWaiting).toBe(waiting);
      if (!r.more) break;
    }
    expect(slices).toBeGreaterThanOrEqual(5);
    expect(await store.facts.idle()).toBe(true);
    expect(facts()).toEqual(computed);
    expect(seq()).toBe(before);
    await store.close();
  });

  it(`Astra's code review 11: a conversation longer than ${BIG_THREAD} messages is read in chunks, one a slice, its newsletter fact alone written`, async () => {
    const store = await IdbMailStore.open({ name: `facts-news-big-${Date.now()}`, factory: indexedDB, platform, instantSearch: false });
    const { account } = await store.accounts.create({ kind: "imap", email: "me@example.com", displayName: "Me", color: "brown", now: 0 });
    const n = 3 * BIG_THREAD;
    // one list's issues, n + 1 of them in one conversation: a newsletter
    const thread = Array.from({ length: n + 1 }, (_, i) =>
      message(account.id, i, { rfcMessageId: `issue${i}@x`, inReplyTo: i ? `issue${i - 1}@x` : null, references: i ? [`issue${i - 1}@x`] : [], date: NOW - (n + 1 - i) * 1000, from: { name: "", email: "news@shop.com" }, listId: "<weekly.shop.com>", isRead: true }),
    );
    for (let i = 0; i < thread.length; i += 2000) await store.sync.ingest(thread.slice(i, i + 2000), { applyFilters: false, now: NOW, classifier: null });
    for (;;) if (!(await store.facts.backfill({ limit: 50 })).more) break;
    const { db } = store as unknown as { db: MemDb };
    const threads = db.table("threads");
    const fact = () => [...threads.rows.values()].map((t) => [t.person, t.newsletter ?? null, t.newsletter_from ?? null]);
    expect(fact()).toEqual([[0, 1, "news@shop.com"]]);
    // a mailbox from before: the fact absent, the other facts current
    const rows = [...threads.rows.values()];
    db.tx(() => {
      for (const t of rows) {
        const { newsletter: _n, newsletter_from: _f, ...rest } = t;
        threads.put(rest);
      }
    });
    db.takeCommit();
    db.confirm();
    const seq = () => db.table("search_state").get(1)!.seq as number;
    const before = seq();
    let slices = 0;
    for (;;) {
      const r = await store.facts.backfill({ limit: 100_000 });
      slices++;
      if (!r.more) break;
    }
    // at least three chunks of it (never read whole in one slice), and the end
    expect(slices).toBeGreaterThanOrEqual(4);
    expect(fact()).toEqual([[0, 1, "news@shop.com"]]);
    expect(seq()).toBe(before);
    await store.close();
  });
});

it("rebuilding facts does not grant a local SMTP sender permanent ownership", async () => {
  const store = await IdbMailStore.open({ name: "facts-native-" + Date.now(), factory: indexedDB, platform, instantSearch: false });
  try {
    const { account } = await store.accounts.create({ kind: "gmail", email: "me@example.com", displayName: "Me", color: "brown", now: 0 });
    const m = message(account.id, 1, { providerMsgId: "local:smtp:1@test", isSent: true, inInbox: false });
    await store.sync.ingest([m], { applyFilters: false, now: NOW, classifier: null });
    await store.debug.resetFacts();
    while ((await store.facts.backfill({ limit: 100 })).more) { /* exhaust the rebuild */ }
    const db = (store as unknown as { db: MemDb }).db;
    expect(db.table("correspondents").get(m.from.email)?.own).not.toBe(1);
  } finally { await store.close(); }
});
