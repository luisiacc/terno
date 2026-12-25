import "fake-indexeddb/auto";
import { CategorizerModel } from "@terno/core";
import { generateDataset } from "@terno/mock-data";
import { AWAITING_AUTH, AWAITING_HOME, AWAITING_IDENTITY, AWAITING_NETWORK, FOLLOWUPS_ACTIVE_MAX, type Platform } from "@terno/store";
import { ingest, msg, threadOf, withAccounts } from "@terno/store/conformance";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemDb, databaseName, IDB_VERSION, openIdb } from "./schema";
import { IdbMailStore } from "./store";
import { legacyImage, legacyStores, legacyBodyUpgrade } from "./test/legacy-stores";

const platform: Pick<Platform, "uuid" | "yield"> = { uuid: () => crypto.randomUUID(), yield: () => new Promise((r) => setTimeout(r, 0)) };
const NOW = Date.UTC(2026, 9, 22, 15, 30);
const opened: IdbMailStore[] = [];
const raw: IDBDatabase[] = [];
let n = 0;
const open = async (name = `store-${Date.now()}-${++n}`, instantSearch = false) => {
  const s = await IdbMailStore.open({ legacyUpgrade: legacyBodyUpgrade(indexedDB), name, factory: indexedDB, platform, instantSearch });
  opened.push(s);
  return s;
};
afterEach(async () => {
  vi.restoreAllMocks();
  for (const db of raw.splice(0)) db.close();
  for (const s of opened.splice(0)) await s.close();
});

it("an aborted send-completion transaction restores running state and its unknown outcome survives reopen", async () => {
  const store = await open();
  const [accountId] = await withAccounts(store);
  const send = await store.compose.queueSend({ accountId: accountId!, to: [{ name: "", email: "receiver@example.com" }], cc: [], bcc: [], subject: "once", bodyText: "hello", recordReply: false, now: NOW });
  await store.ops.claimReady(NOW, 20);
  const transaction = IDBDatabase.prototype.transaction;
  let abort = true;
  vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(function (this: IDBDatabase, ...args) {
    const tx = transaction.call(this, ...args);
    if (abort && args[1] === "readwrite") {
      abort = false;
      queueMicrotask(() => tx.abort());
    }
    return tx;
  });
  await expect(store.ops.complete(send.opId, { providerMsgId: "accepted" }, NOW + 1)).rejects.toThrow();
  expect((await store.ops.get(send.opId))?.state).toBe("running");
  await store.ops.markUnknown(send.opId, "completion failed", NOW + 2);
  await store.close();
  const reopened = await open(store.name);
  expect((await reopened.ops.get(send.opId))?.state).toBe("unknown");
  expect(await reopened.ops.claimReady(NOW + 3_600_000, 20)).toEqual([]);
});

describe("bodies the store knows are absent", () => {
  it("setBody(id, null, null) with classification on: the body is known to be gone, nothing throws", async () => {
    const store = await open();
    const [a] = await withAccounts(store);
    await ingest(store, [msg({ accountId: a!, providerMsgId: "b1", bodyState: "partial", bodyText: "hola", date: NOW })], NOW);
    const id = (await store.debug.snapshot()).messages[0]!.id;
    const classifier = { model: new CategorizerModel({ decayRef: NOW }), mode: "auto" as const };
    await expect(store.sync.setBody(id, null, null, { now: NOW, classifier })).resolves.toMatchObject({ touched: expect.any(Array) });
    expect((await store.debug.snapshot()).messages[0]).toMatchObject({ bodyText: null, bodyState: "full" });
  });

  it("knowing a body is absent is part of the transaction: a rollback forgets it", () => {
    const db = createMemDb();
    const bodies = db.table("message_bodies");
    db.tx(() => {
      db.table("accounts").insert({ id: 1 });
      db.table("threads").insert({ id: 1, account_id: 1 });
      db.table("messages").insert({ id: 7, account_id: 1, thread_id: 1 });
    });
    expect(() =>
      db.tx(() => {
        bodies.delete(7);
        expect(bodies.absent.has(7)).toBe(true);
        throw new Error("abort");
      }),
    ).toThrow("abort");
    expect(bodies.absent.has(7)).toBe(false);
  });
});

describe("the body cache", () => {
  it("stays within its count and byte budget whatever loads bodies (threads, the feed, scans)", async () => {
    const store = await open();
    await store.dev.seed(generateDataset({ threads: 1800, accounts: 2, seed: 3, now: NOW, bodyScale: 3 }), { now: NOW });
    const { threads } = await store.debug.snapshot();
    for (const t of threads) await store.threads.get(t.id);
    expect(store.bodyCache().count).toBeLessThanOrEqual(2000);
    const head = await store.feed.head();
    await store.feed.changes({ epoch: head.epoch, seq: 0 }, head, 10_000);
    expect(store.bodyCache().count).toBeLessThanOrEqual(2000);
    expect(store.bodyCache().bytes).toBeLessThanOrEqual(store.bodyCache().budgetBytes);
    await store.threads.searchText({ query: "presupuesto", limit: 50, now: NOW });
    expect(store.bodyCache().count).toBeLessThanOrEqual(2000);
  });
});

describe("the exact scan", () => {
  it("stops when the caller no longer wants the answer (a newer search)", async () => {
    const store = await open();
    await store.dev.seed(generateDataset({ threads: 2000, accounts: 2, seed: 5, now: NOW }), { now: NOW });
    const abort = new AbortController();
    const search = store.threads.searchText({ query: "presupuesto zzqxjv", limit: 50, now: NOW, signal: abort.signal });
    setTimeout(() => abort.abort(), 1);
    await expect(search).rejects.toMatchObject({ name: "SearchCancelledError" });
    // the next search answers
    expect((await store.threads.searchText({ query: "zzqxjv", limit: 50, now: NOW })).items).toEqual([]);
  });
});

describe("right after a reopen", () => {
  it("sender, domain and list scopes wait for the late tables instead of answering empty", async () => {
    const name = `scopes-${Date.now()}`;
    let store = await open(name);
    const data = generateDataset({ threads: 300, accounts: 2, seed: 9, now: NOW });
    const seeded = await store.dev.seed(data, { now: NOW });
    const sender = data.messages.find((m) => !m.isSent)!.from.email;
    const before = await store.categorize.countScope(seeded.categoryIds[0]!, { kind: "sender", email: sender }, NOW);
    expect(before.count).toBeGreaterThan(0);
    await store.close();
    store = await open(name);
    expect(await store.categorize.countScope(seeded.categoryIds[0]!, { kind: "sender", email: sender }, NOW)).toEqual(before);
  });
});

describe("IndexedDB version 2 (SQL v8)", () => {
  it("re-keys a version-1 database's journaled move rows by category, from the old move's single source", async () => {
    const name = `upgrade-${Date.now()}`;
    const req = (r: IDBRequest | IDBOpenDBRequest) => new Promise((resolve, reject) => ((r.onsuccess = () => resolve(r.result)), (r.onerror = () => reject(r.error))));
    // version 1 as the previous adapter left it: out-of-line keys, [batch, thread] for move rows
    const v1 = indexedDB.open(databaseName(name), 1);
    v1.onupgradeneeded = () => {
      for (const table of legacyStores(1)) v1.result.createObjectStore(table);
      v1.result.createObjectStore("meta");
      const tx = v1.transaction!;
      tx.objectStore("cat_batches").put({ id: 5, category_id: 2, source: "dnd", scope_json: JSON.stringify({ kind: "move", from: 1, phase: "done" }), added: 1, created_at: 0, undone_at: null }, 5);
      tx.objectStore("cat_move_rows").put({ batch_id: 5, thread_id: 9, added_by: "user", added_at: 10, prev_batch_id: null }, [5, 9]);
    };
    const old = (await req(v1)) as IDBDatabase;
    old.close();
    const db = await openIdb(indexedDB, name);
    raw.push(db);
    expect(db.version).toBe(IDB_VERSION);
    const tx = db.transaction("cat_move_rows");
    const [keys, rows] = await Promise.all([req(tx.objectStore("cat_move_rows").getAllKeys()), req(tx.objectStore("cat_move_rows").getAll())]);
    expect(keys).toEqual([[5, 9, 1]]);
    expect(rows).toEqual([{ batch_id: 5, thread_id: 9, category_id: 1, added_by: "user", added_at: 10, prev_batch_id: null }]);
    db.close();
  });
});

describe("IndexedDB version 3 (SQL v9): drafts v2", () => {
  for (const from of [1, 2] as const) {
    it(`upgrades a version-${from} database's drafts to format 1 with their conversation`, async () => {
      const name = `drafts-v${from}-${Date.now()}`;
      const req = (r: IDBRequest | IDBOpenDBRequest) => new Promise((resolve, reject) => ((r.onsuccess = () => resolve(r.result)), (r.onerror = () => reject(r.error))));
      const old = indexedDB.open(databaseName(name), from);
      old.onupgradeneeded = () => {
        for (const table of legacyStores(from)) old.result.createObjectStore(table);
        old.result.createObjectStore("meta");
        const tx = old.transaction!;
        tx.objectStore("messages").put({ id: 40, thread_id: 7, account_id: 1 }, 40);
        tx.objectStore("drafts").put({ id: 1, account_id: 1, to_json: "[]", cc_json: "[]", subject: "Re: x", body_text: "Sí.\n> hola", in_reply_to_message_id: 40, updated_at: 5 }, 1);
        tx.objectStore("drafts").put({ id: 2, account_id: 1, to_json: "[]", cc_json: "[]", subject: "Nuevo", body_text: "texto", in_reply_to_message_id: null, updated_at: 6 }, 2);
      };
      ((await req(old)) as IDBDatabase).close();
      const db = await openIdb(indexedDB, name);
    raw.push(db);
      expect(db.version).toBe(IDB_VERSION);
      const rows = (await req(db.transaction("drafts").objectStore("drafts").getAll())) as Record<string, unknown>[];
      expect(rows.map((r) => ({ id: r.id, format: r.format, mode: r.mode, thread_id: r.thread_id, body_text: r.body_text, quoted_text: r.quoted_text, include_quote: r.include_quote, revision: r.revision }))).toEqual([
        { id: 1, format: 1, mode: "reply", thread_id: 7, body_text: "Sí.\n> hola", quoted_text: "", include_quote: 0, revision: 1 },
        { id: 2, format: 1, mode: "new", thread_id: null, body_text: "texto", quoted_text: "", include_quote: 0, revision: 1 },
      ]);
      db.close();
    });
  }
});

describe("an undo of a version-1 move left half-restored", () => {
  it("finishes after the upgrade: the legacy source counts as touched, the journal replaces what is there", async () => {
    const name = `legacy-restore-${Date.now()}`;
    const req = (r: IDBRequest | IDBOpenDBRequest) => new Promise((resolve, reject) => ((r.onsuccess = () => resolve(r.result)), (r.onerror = () => reject(r.error))));
    const ex = (t: number, cat: number, label: number, source: string) => ({ thread_id: t, category_id: cat, label, weight: 1, source, at: 1, sender: "s", content: 1, batch_id: null, features: new Uint8Array([1]) });
    const v1 = indexedDB.open(databaseName(name), 1);
    v1.onupgradeneeded = () => {
      for (const table of legacyStores(1)) v1.result.createObjectStore(table);
      v1.result.createObjectStore("meta");
      const tx = v1.transaction!;
      const put = (store: string, row: Record<string, unknown>, key: IDBValidKey) => tx.objectStore(store).put(row, key);
      put("accounts", { id: 1, kind: "imap", email: "yo@x.mx", display_name: "", color: "brown", provider_config: "{}", secret_ref: null, sync_state_json: "{}", created_at: 0 }, 1);
      for (const t of [7, 8]) put("threads", { id: t, account_id: 1, provider_thread_id: null, subject: "s", snippet: "", participants_json: "[]", last_date: t, message_count: 0, unread_count: 0, has_attachments: 0, is_starred: 0, in_inbox: 1, has_sent: 0, in_trash: 0, in_spam: 0, last_from_name: "", last_from_email: "" }, t);
      put("categories", { id: 1, name: "Origen", color: "rose", position: 0, auto_apply: 1 }, 1);
      put("categories", { id: 2, name: "Destino", color: "cyan", position: 1, auto_apply: 1 }, 2);
      put("cat_batches", { id: 5, category_id: 2, source: "dnd", scope_json: JSON.stringify({ kind: "move", from: 1, addedBy: "user", phase: "restoring" }), added: 2, created_at: 0, undone_at: 9 }, 5);
      // 7 was in the source, 8 wasn't (a stale drag); version 1 journaled both categories' examples for both
      put("cat_move_threads", { batch_id: 5, thread_id: 7, added: 1, moved: 1, done: 0 }, [5, 7]);
      put("cat_move_threads", { batch_id: 5, thread_id: 8, added: 1, moved: 0, done: 0 }, [5, 8]);
      put("cat_move_rows", { batch_id: 5, thread_id: 7, added_by: "user", added_at: 10, prev_batch_id: null }, [5, 7]);
      for (const t of [7, 8]) put("cat_move_examples", { batch_id: 5, thread_id: t, category_id: 1, label: 1, weight: 1, source: "user", at: 1, sender: "s", content: 1, example_batch_id: null, features: new Uint8Array([1]) }, [5, t, 1]);
      for (const t of [7, 8]) put("thread_categories", { thread_id: t, category_id: 1, added_by: "user", added_at: 10, batch_id: null }, [t, 1]);
      for (const row of [ex(7, 1, -1, "removal"), ex(7, 2, 1, "user"), ex(8, 1, 1, "user"), ex(8, 2, 1, "user")]) put("cls_examples", row, [row.thread_id, row.category_id]);
    };
    ((await req(v1)) as IDBDatabase).close();
    const store = await open(name);
    const deltas = await store.categories.restoreMoveSlice(5, await store.categories.movePending(5));
    expect(await store.categories.movePhase(5)).toBe("undone");
    expect((await store.debug.snapshot()).examples.map((e) => [e.threadId, e.categoryId, e.label, e.source])).toEqual([
      [7, 1, 1, "user"],
      [8, 1, 1, "user"],
    ]);
    // every example that went back in replaced one that was taken out: the model stays in step
    const trained = deltas.filter((d) => d.op === "train").length;
    expect(trained).toBe(2);
    expect(deltas.filter((d) => d.op === "untrain").length).toBe(4);
  });
});

describe("scope pages after the mailbox changes", () => {
  it("the seek index follows threads and memberships that come and go, and commands that fail", async () => {
    const store = await open();
    const [a] = await withAccounts(store);
    await ingest(store, Array.from({ length: 6 }, (_, i) => msg({ accountId: a!, providerMsgId: `s${i}`, date: NOW - i * 1000 })), NOW);
    const ids = (await store.debug.snapshot()).threads.map((t) => t.id).sort((x, y) => x - y);
    const cat = (await store.categories.create("C", "rose")).id;
    const page = (p: { categoryId?: number }) => store.threads.scopeIds({ view: "all", ...p, after: 0, limit: 100 });
    expect(await page({})).toEqual(ids);
    expect(await page({ categoryId: cat })).toEqual([]);
    await store.categories.add({ categoryId: cat, threadIds: ids.slice(0, 3), addedBy: "user", now: NOW });
    expect(await page({ categoryId: cat })).toEqual(ids.slice(0, 3));
    await store.categories.remove({ categoryId: cat, threadIds: [ids[1]!], reason: "user", now: NOW });
    expect(await page({ categoryId: cat })).toEqual([ids[0], ids[2]]);
    // a failed command rolls memory back: the index follows the rollback too
    await expect(store.categories.add({ categoryId: cat + 999, threadIds: [ids[4]!], addedBy: "user", now: NOW })).rejects.toThrow();
    expect(await page({ categoryId: cat })).toEqual([ids[0], ids[2]]);
    await store.sync.remove((await store.debug.snapshot()).messages.filter((m) => m.threadId === ids[0]).map((m) => m.id));
    expect(await page({})).toEqual(ids.slice(1));
    expect(await page({ categoryId: cat })).toEqual([ids[2]]);
    await ingest(store, [msg({ accountId: a!, providerMsgId: "new", date: NOW })], NOW);
    expect((await page({})).length).toBe(ids.length);
  });
});


it("version 4 messages default Reply-To on read without rewriting persisted mail", async () => {
  const store = await open();
  const [accountId] = await withAccounts(store);
  await ingest(store, [msg({ accountId: accountId!, providerMsgId: "legacy-reply" })], NOW);
  const message = (await store.debug.snapshot()).messages[0]!;
  const req = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  await store.close();
  const source = await req(indexedDB.open(databaseName(store.name)));
  raw.push(source);
  const names = Array.from(source.objectStoreNames);
  const tx = source.transaction(names, "readonly");
  const rows = legacyImage(await Promise.all(names.map(async (table) => ({ name: table, values: await req(tx.objectStore(table).getAll()), keys: await req(tx.objectStore(table).getAllKeys()) }))), 4).map(({ name, values, keys }) => ({ table: name, rows: values, keys }));
  source.close();
  const name = `${store.name}-v4`;
  const legacy = indexedDB.open(databaseName(name), 4);
  legacy.onupgradeneeded = () => {
    for (const { table, rows: saved, keys } of rows.filter(({ table }) => table === "meta" || legacyStores(4).includes(table))) {
      const target = legacy.result.createObjectStore(table);
      saved.forEach((row: Record<string, unknown>, i: number) => {
        if (table === "messages") delete row.reply_to_json;
        target.put(row, keys[i]!);
      });
    }
  };
  (await req(legacy)).close();
  const reopened = await open(name);
  expect((await reopened.threads.get(message.threadId))!.messages[0]!.replyTo).toEqual([]);
  const persisted = await req(indexedDB.open(databaseName(name)));
  raw.push(persisted);
  try {
    const row = await req(persisted.transaction("messages").objectStore("messages").get(message.id)) as Record<string, unknown>;
    expect(row).not.toHaveProperty("reply_to_json");
  } finally { persisted.close(); }
  await reopened.debug.verify();
  await reopened.close();
  const again = await open(name);
  expect((await again.threads.get(message.threadId))!.messages[0]!.replyTo).toEqual([]);
  await again.debug.verify();
});

it("rolls back an SMTP confirmation cancelled between preparing the changes and persisting them", async () => {
  const name = "smtp-cancellation-" + crypto.randomUUID();
  const store = await open(name);
  const [id] = await withAccounts(store);
  const sender = { id: crypto.randomUUID(), email: "desk@example.test", name: "Desk" };
  let cancelled = false;
  const check = () => {
    if (cancelled) throw new Error("Proof cancelled");
    queueMicrotask(() => { cancelled = true; });
  };
  await expect(store.accounts.changeSender(id!, { sender, sealed: new Uint8Array([1]), check })).rejects.toThrow("Proof cancelled");
  expect((await store.accounts.get(id!))!.nativeSenders).toBeUndefined();
  await store.close();
  const reopened = await open(name);
  expect((await reopened.accounts.get(id!))!.nativeSenders).toBeUndefined();
  expect((await reopened.secrets.names()).some((key) => key.includes(":smtp_"))).toBe(false);
});

it("plan 562: drafts.listForThread uses the fk_thread_id index and never scans drafts.all()", async () => {
  const store = await open();
  const [a] = await withAccounts(store);
  await ingest(store, [
    msg({ accountId: a!, providerMsgId: "idb-t1", providerThreadId: "idb-pt1", subject: "One" }),
    msg({ accountId: a!, providerMsgId: "idb-t2", providerThreadId: "idb-pt2", subject: "Two" }),
  ], NOW);
  const snap = await store.debug.snapshot();
  const m1 = snap.messages.find((x) => x.providerMsgId === "idb-t1")!;
  const m2 = snap.messages.find((x) => x.providerMsgId === "idb-t2")!;
  const d1 = (await store.drafts.save({ accountId: a!, mode: "reply", threadId: m1.threadId, inReplyToMessageId: m1.id, to: [], cc: [], subject: "Re: One", bodyText: "one" }, NOW + 1))!;
  const d1Sched = (await store.drafts.save({ accountId: a!, mode: "reply", threadId: m1.threadId, inReplyToMessageId: m1.id, to: [], cc: [], subject: "Re: One", bodyText: "sched" }, NOW + 2))!;
  await store.scheduled.put({ draftId: d1Sched.id, generation: d1Sched.generation!, revision: d1Sched.revision, accountId: a!, sendAt: NOW + 3_600_000, setAt: NOW + 2, paramsJson: "{}" }, { count: 100, bytes: 1_000_000 });
  await store.drafts.save({ accountId: a!, mode: "reply", threadId: m2.threadId, inReplyToMessageId: m2.id, to: [], cc: [], subject: "Re: Two", bodyText: "two" }, NOW + 3);

  const draftsTable = (store as unknown as { c: { db: { table(name: string): { all(): IterableIterator<unknown>; by(index: string, ...values: unknown[]): unknown[] } } } }).c.db.table("drafts");
  const allSpy = vi.spyOn(draftsTable, "all");
  const bySpy = vi.spyOn(draftsTable, "by");

  const allOnT1 = await store.drafts.listForThread(m1.threadId);
  const editableOnT1 = await store.drafts.listForThread(m1.threadId, { unscheduled: true });

  expect(allOnT1.map((d) => d.id)).toEqual([d1Sched.id, d1.id]);
  expect(editableOnT1.map((d) => d.id)).toEqual([d1.id]);
  expect(allSpy).toHaveBeenCalledTimes(0);
  expect(bySpy).toHaveBeenCalledWith("fk_thread_id", m1.threadId);
  expect(bySpy).toHaveBeenCalledTimes(2);
});

describe("plan 565: IdbMailStore.threads.lastDatesByEmail batching", () => {
  for (const instant of [true, false] as const) {
    it(`loads scope once with 0 pendingBodies reads and 0 summariesInOrder (instantSearch=${instant})`, async () => {
      const store = await open(`p565-${instant}-${++n}`, instant);
      const [a] = await withAccounts(store, 1);
      await ingest(
        store,
        Array.from({ length: 10 }, (_, i) =>
          msg({
            accountId: a!,
            providerMsgId: `idb-p565-${i}`,
            date: NOW - 100_000 + i * 1000,
            from: { name: `Sender ${i}`, email: `sender${i}@idb.test` },
            subject: `Hello ${i}`,
          }),
        ),
        NOW,
      );
      if (instant) expect(await store.instant!.settled()).toBe(true);

      const db = (store as unknown as { c: { db: { table(name: string): { all(): IterableIterator<unknown>; by(...args: unknown[]): unknown[]; count(...args: unknown[]): number } } } }).c.db;
      const accountsAll = vi.spyOn(db.table("accounts"), "all");
      const categoriesAll = vi.spyOn(db.table("categories"), "all");
      const messagesCount = vi.spyOn(db.table("messages"), "count");
      const messagesBy = vi.spyOn(db.table("messages"), "by");
      const scanSpy = vi.spyOn(store as unknown as { scan: () => Promise<unknown> }, "scan");
      const readSpy = vi.spyOn(store as unknown as { read: () => Promise<unknown> }, "read");

      expect(await store.threads.lastDatesByEmail([], { now: NOW })).toEqual({});
      expect(accountsAll).toHaveBeenCalledTimes(0);
      expect(categoriesAll).toHaveBeenCalledTimes(0);

      const emails = [
        ...Array.from({ length: 10 }, (_, i) => `sender${i}@idb.test`),
        ...Array.from({ length: 10 }, (_, i) => `missing${i}@idb.test`),
      ];
      const got = await store.threads.lastDatesByEmail(emails, { now: NOW });
      expect(Object.keys(got)).toHaveLength(10);
      for (let i = 0; i < 10; i++) {
        expect(got[`sender${i}@idb.test`]).toBe(NOW - 100_000 + i * 1000);
        expect(Object.hasOwn(got, `missing${i}@idb.test`)).toBe(false);
      }
      expect(accountsAll).toHaveBeenCalledTimes(1);
      expect(categoriesAll).toHaveBeenCalledTimes(1);
      expect(messagesCount).toHaveBeenCalledTimes(0);
      // toSummary/summariesInOrder reads messages.by("fk_thread_id", id); 0 calls proves no summary hydration ran.
      expect(messagesBy).toHaveBeenCalledTimes(0);
      if (instant) {
        expect(scanSpy).toHaveBeenCalledTimes(0);
        // Exactly one early read (read(fn, true)), zero non-early reads (no pendingBodies)
        expect(readSpy).toHaveBeenCalledTimes(1);
        expect(readSpy).toHaveBeenCalledWith(expect.any(Function), true);
      }
    });
  }

  it("switches to RAM mid-batch once InstantSearch catches up instead of scanning all remaining addresses (Codex review #2)", async () => {
    const store = await open(`p565-catchup-${++n}`, true);
    const [a] = await withAccounts(store, 1);
    await ingest(
      store,
      Array.from({ length: 30 }, (_, i) =>
        msg({
          accountId: a!,
          providerMsgId: `cu-${i}`,
          date: NOW - 100_000 + i * 1000,
          from: { name: `S${i}`, email: `s${i}@catchup.test` },
          subject: `Hello ${i}`,
        }),
      ),
      NOW,
    );
    expect(await store.instant!.settled()).toBe(true);

    // One fresh write makes the index briefly lag behind head so the batch starts scanning.
    await ingest(store, [msg({ accountId: a!, providerMsgId: "cu-new", date: NOW, from: { name: "New", email: "new@catchup.test" }, subject: "Fresh" })], NOW);

    const origScan = (store as unknown as { scan: (...args: unknown[]) => Promise<unknown> }).scan.bind(store);
    let scans = 0;
    vi.spyOn(store as unknown as { scan: (...args: unknown[]) => Promise<unknown> }, "scan").mockImplementation(async (...args: unknown[]) => {
      scans++;
      const res = await origScan(...args);
      // Let InstantSearch finish catching up right after the first scan.
      if (scans === 1) expect(await store.instant!.settled()).toBe(true);
      return res;
    });

    const emails = [
      "new@catchup.test",
      ...Array.from({ length: 30 }, (_, i) => `s${i}@catchup.test`),
      ...Array.from({ length: 29 }, (_, i) => `absent${i}@catchup.test`),
    ];
    const got = await store.threads.lastDatesByEmail(emails, { now: NOW });
    expect(got["new@catchup.test"]).toBe(NOW);
    expect(Object.keys(got)).toHaveLength(31);
    expect(scans).toBe(1);
  });

  it("restarts on concurrent write during scan so mixed batches never combine incompatible revisions (Codex review #3)", async () => {
    const store = await open(`p565-rev-${++n}`, true);
    const [a] = await withAccounts(store, 1);
    await ingest(
      store,
      [
        msg({ accountId: a!, providerMsgId: "rev-1", date: NOW - 5000, from: { name: "User", email: "user@rev.test" }, subject: "Old bulk", bulk: true }),
      ],
      NOW,
    );
    expect(await store.instant!.settled()).toBe(true);

    const origScan = (store as unknown as { scan: (...args: unknown[]) => Promise<unknown> }).scan.bind(store);
    let injected = false;
    vi.spyOn(store as unknown as { scan: (...args: unknown[]) => Promise<unknown> }, "scan").mockImplementation(async (...args: unknown[]) => {
      if (!injected) {
        injected = true;
        // Write a newer bulk message from the same user while the is:bulk scan is starting.
        await ingest(
          store,
          [msg({ accountId: a!, providerMsgId: "rev-2", date: NOW, from: { name: "User", email: "user@rev.test" }, subject: "New bulk", bulk: true })],
          NOW,
        );
      }
      return origScan(...args);
    });

    const got = await store.threads.lastDatesByEmail(["is:bulk", "user@rev.test"], { now: NOW });
    expect(got).toEqual({ "is:bulk": NOW, "user@rev.test": NOW });
  });
});

it("plan 563: aiSummaries.readyBodies uses fk_thread_id index, skips non-ready threads, and never scans .all()", async () => {
  const store = await open();
  const [a] = await withAccounts(store);
  await ingest(store, [
    msg({ accountId: a!, providerMsgId: "rb-idb-1", providerThreadId: "rb-idb-t1", subject: "One", bodyText: "Body one" }),
    msg({ accountId: a!, providerMsgId: "rb-idb-2", providerThreadId: "rb-idb-t2", subject: "Two", bodyText: "Body two" }),
  ], NOW);
  const snap = await store.debug.snapshot();
  const m1 = snap.messages.find((x) => x.providerMsgId === "rb-idb-1")!;
  const m2 = snap.messages.find((x) => x.providerMsgId === "rb-idb-2")!;
  const src1 = (await store.aiSummaries.sources(m1.threadId))!;
  const body1 = JSON.stringify({ summary: "One line.", items: [] });
  expect(await store.aiSummaries.finish({
    threadId: m1.threadId,
    stamp: src1.stamp,
    expectThrough: null,
    now: NOW,
    clearGeneration: store.aiSummaries.clearGeneration(),
    contentHash: "h1",
    promptVersion: 1,
    language: "en",
    model: "m",
    provider: "p",
    endpoint: null,
    bodyJson: body1,
  })).toBe("written");

  const db = (store as unknown as { c: { db: { table(name: string): { all(): IterableIterator<unknown>; by(index: string, ...values: unknown[]): unknown[]; get(k: unknown): Record<string, unknown> | undefined } } } }).c.db;
  const summariesTable = db.table("ai_summaries");
  const messagesTable = db.table("messages");
  const threadsTable = db.table("threads");

  const summariesAll = vi.spyOn(summariesTable, "all");
  const messagesAll = vi.spyOn(messagesTable, "all");
  const threadsAll = vi.spyOn(threadsTable, "all");
  const messagesBy = vi.spyOn(messagesTable, "by");

  expect(await store.aiSummaries.readyBodies([])).toEqual(new Map());
  expect(messagesBy).toHaveBeenCalledTimes(0);

  const got = await store.aiSummaries.readyBodies([m1.threadId, m2.threadId, m1.threadId]);
  expect(got).toEqual(new Map([[m1.threadId, { accountId: a!, bodyJson: body1 }]]));
  expect(summariesAll).toHaveBeenCalledTimes(0);
  expect(messagesAll).toHaveBeenCalledTimes(0);
  expect(threadsAll).toHaveBeenCalledTimes(0);
  // Only m1.threadId had a ready summary, so messages.by is called once (never for m2)
  expect(messagesBy).toHaveBeenCalledTimes(1);
  expect(messagesBy).toHaveBeenCalledWith("fk_thread_id", m1.threadId);
});

describe("plan 568: followups unknown-kind cap and idle makeDue", () => {
  it("unknown-kind rows do not consume FOLLOWUPS_ACTIVE_MAX slots in activeFollowups, and idle makeDue opens 0 readwrite transactions", async () => {
    const name = `p568-cap-${++n}`;
    const seed = await open(name);
    const [accountId] = await withAccounts(seed, 1);
    await ingest(seed, [msg({ accountId: accountId!, providerMsgId: "p568-m1", date: NOW - 10_000 })], NOW);
    const threadId = await threadOf(seed, "p568-m1");
    await seed.close();

    // Write 5 unknown-kind rows with earliest due_at plus FOLLOWUPS_ACTIVE_MAX known rows directly to IndexedDB
    const idb = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(databaseName(name), IDB_VERSION);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = idb.transaction("followups", "readwrite");
      const os = tx.objectStore("followups");
      for (let i = 0; i < 5; i++) {
        os.put({ id: i + 1, thread_id: threadId, message_id: i + 1, item: 0, kind: "future_kind", text: "u", quote: null, person_name: null, person_email: null, sent_at: 1, due_at: i + 1, dated: 0, deferred_until: null, state: "open", inbox_state: "none", closed_reason: null, closed_at: null, notified_at: null, from_scan: 0, revision: 0, model: null, provider: null, created_at: 1, firm: 1 }, i + 1);
      }
      for (let i = 0; i < FOLLOWUPS_ACTIVE_MAX; i++) {
        os.put({ id: 100 + i, thread_id: threadId, message_id: 100 + i, item: 0, kind: "promise", text: "k", quote: null, person_name: null, person_email: null, sent_at: 1, due_at: NOW + 10_000 + i, dated: 0, deferred_until: null, state: "open", inbox_state: "none", closed_reason: null, closed_at: null, notified_at: null, from_scan: 0, revision: 0, model: null, provider: null, created_at: 1, firm: 1 }, 100 + i);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    idb.close();

    const store = await open(name);
    const active = await store.followups.active();
    expect(active).toHaveLength(FOLLOWUPS_ACTIVE_MAX);
    expect(active.every((r) => r.kind === "promise")).toBe(true);

    // Idle makeDue (only unknown-kind rows have due_at <= NOW) must open 0 readwrite IndexedDB transactions
    const origTx = IDBDatabase.prototype.transaction;
    let rwTxs = 0;
    vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(function (this: IDBDatabase, ...args) {
      if (args[1] === "readwrite") rwTxs++;
      return origTx.call(this, ...args);
    });
    expect(await store.followups.makeDue(NOW)).toEqual([]);
    expect(rwTxs).toBe(0);
  });
});

describe("plan 570: IDB ops resumeAuth and recover use state index", () => {
  it("resumeAuth uses ops.by('state', 'queued') and recover uses ops.by('state', 'running'), visiting 0 of 500 succeeded ops when idle", async () => {
    const store = await open();
    const [a, b] = await withAccounts(store, 2);
    const memDb = (store as unknown as { c: { db: ReturnType<typeof createMemDb> } }).c.db;
    const opsTable = memDb.table("ops");

    memDb.tx(() => {
      for (let i = 1; i <= 500; i++) {
        opsTable.insert({
          id: `done-${i}`,
          seq: i,
          account_id: a!,
          kind: "markRead",
          target_json: "{}",
          payload_json: "null",
          state: "succeeded",
          attempts: 1,
          next_attempt_at: 0,
          last_error: null,
          created_at: i,
          updated_at: i,
        });
      }
    });

    const bySpy = vi.spyOn(opsTable, "by");
    const allSpy = vi.spyOn(opsTable, "all");

    const rowsVisited = () => bySpy.mock.results.reduce((n, r) => n + ((r.value as unknown[] | undefined)?.length ?? 0), 0);

    // Idle resumeAuth: must query state='queued', never fk_account_id or all(), visiting 0 rows
    expect(await store.ops.resumeAuth(a!, NOW)).toEqual([]);
    expect(bySpy).toHaveBeenCalledWith("state", "queued");
    expect(bySpy).not.toHaveBeenCalledWith("fk_account_id", expect.anything());
    expect(allSpy).toHaveBeenCalledTimes(0);
    expect(rowsVisited()).toBe(0);

    bySpy.mockClear();
    allSpy.mockClear();

    // Idle recover: must query state='running', never all(), visiting 0 rows
    expect(await store.ops.recover(NOW)).toEqual({ requeued: 0, unknown: 0 });
    expect(bySpy).toHaveBeenCalledWith("state", "running");
    expect(allSpy).toHaveBeenCalledTimes(0);
    expect(rowsVisited()).toBe(0);

    // Active correctness: parked auth/home/network ops, due queued op, and running send + non-send ops
    memDb.tx(() => {
      opsTable.insert({ id: "auth-a", seq: 501, account_id: a!, kind: "markRead", target_json: "{}", payload_json: "null", state: "queued", attempts: 0, next_attempt_at: AWAITING_AUTH, last_error: "401", created_at: 501, updated_at: 501 });
      opsTable.insert({ id: "auth-b", seq: 502, account_id: b!, kind: "markRead", target_json: "{}", payload_json: "null", state: "queued", attempts: 0, next_attempt_at: AWAITING_AUTH, last_error: "401", created_at: 502, updated_at: 502 });
      opsTable.insert({ id: "home-a", seq: 503, account_id: a!, kind: "send", target_json: "{}", payload_json: "null", state: "queued", attempts: 0, next_attempt_at: AWAITING_HOME, last_error: "home", created_at: 503, updated_at: 503 });
      opsTable.insert({ id: "net-a", seq: 504, account_id: a!, kind: "markStarred", target_json: "{}", payload_json: "null", state: "queued", attempts: 0, next_attempt_at: AWAITING_NETWORK, last_error: "offline", created_at: 504, updated_at: 504 });
      opsTable.insert({ id: "run-send", seq: 505, account_id: a!, kind: "send", target_json: "{}", payload_json: "null", state: "running", attempts: 1, next_attempt_at: 0, last_error: null, created_at: 505, updated_at: 505 });
      opsTable.insert({ id: "run-read", seq: 506, account_id: a!, kind: "markUnread", target_json: "{}", payload_json: "null", state: "running", attempts: 1, next_attempt_at: 0, last_error: null, created_at: 506, updated_at: 506 });
    });

    bySpy.mockClear();
    allSpy.mockClear();
    expect(await store.ops.resumeAuth(a!, NOW + 1)).toEqual(["auth-a"]);
    expect(bySpy).toHaveBeenCalledWith("state", "queued");
    expect(bySpy).not.toHaveBeenCalledWith("fk_account_id", expect.anything());
    expect(allSpy).toHaveBeenCalledTimes(0);
    expect((await store.ops.get("auth-a"))?.next_attempt_at).toBe(0);
    expect((await store.ops.get("auth-b"))?.next_attempt_at).toBe(AWAITING_AUTH);

    expect(await store.ops.resumeHome(a!, NOW + 2)).toEqual(["home-a"]);
    expect((await store.ops.get("home-a"))?.next_attempt_at).toBe(0);
    expect((await store.ops.get("home-a"))?.last_error).toBeNull();
    expect(await store.ops.resumeNetwork(a!, NOW + 3)).toEqual(["net-a"]);
    expect((await store.ops.get("net-a"))?.next_attempt_at).toBe(0);

    bySpy.mockClear();
    allSpy.mockClear();
    expect(await store.ops.recover(NOW + 4)).toEqual({ requeued: 1, unknown: 1 });
    expect(bySpy).toHaveBeenCalledWith("state", "running");
    expect(allSpy).toHaveBeenCalledTimes(0);
    expect((await store.ops.get("run-send"))?.state).toBe("unknown");
    expect((await store.ops.get("run-send"))?.last_error).toBe("Interrupted while sending");
    expect((await store.ops.get("run-read"))?.state).toBe("queued");

    expect((await store.ops.claimReady(NOW + 5, 20)).map((o) => o.id)).toEqual(["auth-a", "home-a", "net-a", "run-read"]);
  });
});

describe("plan 572: IDB resumeResolved uses state index", () => {
  it("resumeResolved uses ops.by('state', 'queued') with 0 fk_account_id calls and visits 0 of 500 succeeded ops when idle", async () => {
    const store = await open();
    const [a, b] = await withAccounts(store, 2);
    const { inserted: [mReadyA, mHeldA, mReadyB] } = await ingest(
      store,
      [
        msg({ accountId: a!, providerMsgId: "p572-a1", locations: [{ mailbox: "INBOX", uidvalidity: 1, uid: 1, flags: [] }] }),
        msg({ accountId: a!, providerMsgId: "p572-a2", locations: [{ mailbox: "INBOX", uidvalidity: 1, uid: 2, flags: [] }] }),
        msg({ accountId: b!, providerMsgId: "p572-b1", locations: [{ mailbox: "INBOX", uidvalidity: 1, uid: 3, flags: [] }] }),
      ],
      NOW,
    );
    const memDb = (store as unknown as { c: { db: ReturnType<typeof createMemDb> } }).c.db;
    const opsTable = memDb.table("ops");
    const runCommand = (fn: () => void) => (store as unknown as { command(f: () => void): Promise<void> }).command(fn);

    // Seed through store.command so all 500 ops are persisted before measuring the idle call (Codex review #5)
    await runCommand(() => {
      for (let i = 1; i <= 500; i++) {
        opsTable.insert({
          id: `p572-done-${i}`,
          seq: i,
          account_id: a!,
          kind: "markRead",
          target_json: "{}",
          payload_json: "null",
          state: "succeeded",
          attempts: 1,
          next_attempt_at: 0,
          last_error: null,
          created_at: i,
          updated_at: i,
        });
      }
    });

    const origTx = IDBDatabase.prototype.transaction;
    let rwTxs = 0;
    const txSpy = vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(function (this: IDBDatabase, ...args) {
      if (args[1] === "readwrite") rwTxs++;
      return origTx.call(this, ...args);
    });
    const bySpy = vi.spyOn(opsTable, "by");
    const allSpy = vi.spyOn(opsTable, "all");
    const rowsVisited = () => bySpy.mock.results.reduce((sum, r) => sum + ((r.value as unknown[] | undefined)?.length ?? 0), 0);

    // Idle resumeResolved: must query state='queued', never fk_account_id or all(), visiting 0 rows and opening 0 rw txs
    await store.providerStore(a!).locations.resumeResolved();
    expect(bySpy).toHaveBeenCalledWith("state", "queued");
    expect(bySpy).not.toHaveBeenCalledWith("fk_account_id", expect.anything());
    expect(allSpy).toHaveBeenCalledTimes(0);
    expect(rowsVisited()).toBe(0);
    expect(rwTxs).toBe(0);
    txSpy.mockRestore();

    // Active: resumes account A's unheld located op only, leaving held and account B ops parked
    await runCommand(() => {
      opsTable.insert({ id: "id-ready-a", seq: 501, account_id: a!, kind: "markRead", target_json: JSON.stringify({ messageIds: [mReadyA!] }), payload_json: "null", state: "queued", attempts: 0, next_attempt_at: AWAITING_IDENTITY, last_error: null, created_at: 501, updated_at: 501 });
      opsTable.insert({ id: "id-held-a", seq: 502, account_id: a!, kind: "markRead", target_json: JSON.stringify({ messageIds: [mHeldA!] }), payload_json: "null", state: "queued", attempts: 0, next_attempt_at: AWAITING_IDENTITY, last_error: null, created_at: 502, updated_at: 502 });
      opsTable.insert({ id: "id-ready-b", seq: 503, account_id: b!, kind: "markRead", target_json: JSON.stringify({ messageIds: [mReadyB!] }), payload_json: "null", state: "queued", attempts: 0, next_attempt_at: AWAITING_IDENTITY, last_error: null, created_at: 503, updated_at: 503 });
      memDb.table("imap_identity_holds").insert({ message_id: mHeldA!, account_id: a!, owner: null });
    });

    bySpy.mockClear();
    allSpy.mockClear();
    await store.providerStore(a!).locations.resumeResolved();
    expect(bySpy).toHaveBeenCalledWith("state", "queued");
    expect(bySpy).not.toHaveBeenCalledWith("fk_account_id", expect.anything());
    expect(allSpy).toHaveBeenCalledTimes(0);
    expect((await store.ops.get("id-ready-a"))?.next_attempt_at).toBe(0);
    expect((await store.ops.get("id-held-a"))?.next_attempt_at).toBe(AWAITING_IDENTITY);
    expect((await store.ops.get("id-ready-b"))?.next_attempt_at).toBe(AWAITING_IDENTITY);
  });
});
