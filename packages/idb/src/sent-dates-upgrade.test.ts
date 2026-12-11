/**
 * Plan 391 (SQL v94): a web mailbox from before has no `sent_date` on its threads, so Sent reads them by their last
 * date (the order from before) until folders.rebuild's slices fill it, once.
 */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { ingest, msg, withAccounts } from "@terno/store/conformance";
import { afterEach, expect, it } from "vitest";
import { fillSentDates, startSentDates } from "./folders";
import type { Ctx } from "./mail";
import { createMemDb, databaseName } from "./schema";
import { IdbMailStore } from "./store";

const platform = { uuid: () => crypto.randomUUID(), yield: () => new Promise<void>((resolve) => setImmediate(resolve)) };
const request = <T,>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const done = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
const opened: IdbMailStore[] = [];
afterEach(async () => {
  for (const s of opened.splice(0)) if (s.isOpen) await s.close();
});

const NOW = Date.UTC(2026, 11, 11);
const DAY = 86_400_000;
const me = { name: "Me", email: "me0@example.com" };
const ana = { name: "Ana", email: "ana@corp.io" };

it("a mailbox from before reads Sent in the old order until the slices fill its dates, then by the last you sent; once", async () => {
  const factory = new IDBFactory();
  const name = crypto.randomUUID();
  const store = await IdbMailStore.open({ factory, name, instantSearch: false, platform });
  const [a] = await withAccounts(store, 1);
  // `answered`: you wrote on day -5, Ana answered on day -1; `recent`: you wrote on day -3
  await ingest(store, [
    msg({ accountId: a!, providerMsgId: "s1", rfcMessageId: "s1@x", from: me, to: [ana], isSent: true, inInbox: false, date: NOW - 5 * DAY }),
    msg({ accountId: a!, providerMsgId: "r1", inReplyTo: "s1@x", references: ["s1@x"], from: ana, to: [me], date: NOW - DAY }),
    msg({ accountId: a!, providerMsgId: "s2", rfcMessageId: "s2@x", from: me, to: [ana], isSent: true, inInbox: false, date: NOW - 3 * DAY }),
    ...Array.from({ length: 30 }, (_, i) => msg({ accountId: a!, providerMsgId: `in${i}`, from: ana, to: [me], date: NOW - (10 + i) * DAY })),
  ]);
  const thread = async (s: IdbMailStore, pid: string) => (await s.debug.snapshot()).messages.find((m) => m.providerMsgId === pid)!.threadId;
  const [answered, recent] = [await thread(store, "s1"), await thread(store, "s2")];
  await store.close();
  // as the older schema left it: no sent_date on any thread
  const raw = await request(factory.open(databaseName(name)));
  const tx = raw.transaction(["threads", "meta"], "readwrite");
  const threads = tx.objectStore("threads");
  const rows = await request(threads.getAll());
  const keys = await request(threads.getAllKeys());
  rows.forEach((r: Record<string, unknown>, i) => {
    delete r.sent_date;
    threads.put(r, keys[i]!);
  });
  tx.objectStore("meta").put(92, "logicalSchema");
  await done(tx);
  raw.close();

  const upgraded = await IdbMailStore.open({ factory, name, instantSearch: false, platform });
  opened.push(upgraded);
  await upgraded.whenLoaded();
  const sent = async (s: IdbMailStore) => (await s.threads.list({ view: "sent", limit: 10 })).items.map((t) => [t.id, t.lastDate]);
  expect(await sent(upgraded)).toEqual([[answered, NOW - DAY], [recent, NOW - 3 * DAY]]);
  const named: number[][] = [];
  for (let more = true; more; ) {
    const r = await upgraded.folders.rebuild(10);
    named.push(r.touched);
    more = r.more;
  }
  expect(named.length).toBeGreaterThan(1);
  expect(named.slice(0, -1).every((t) => t.length === 0)).toBe(true);
  expect(named.at(-1)).toHaveLength(1);
  expect(await sent(upgraded)).toEqual([[recent, NOW - 3 * DAY], [answered, NOW - 5 * DAY]]);
  await upgraded.close();

  const again = await IdbMailStore.open({ factory, name, instantSearch: false, platform });
  opened.push(again);
  await again.whenLoaded();
  expect(await again.folders.rebuild(10)).toEqual({ more: false, touched: [] });
  expect(await sent(again)).toEqual([[recent, NOW - 3 * DAY], [answered, NOW - 5 * DAY]]);
});

// Codex code review, round 2: ids that thinned out (an account removed) are crossed by a jump, not walked a stretch a slice
it("a gap of 100,000 ids costs the fill a slice at most", () => {
  const db = createMemDb();
  db.tx(() => {
    db.table("accounts").insert({ id: 1, kind: "imap" });
    for (const [id, date] of [[1, 5], [100_001, 10], [200_002, 20]] as const) {
      db.table("threads").insert({ id, account_id: 1, has_sent: 1, in_trash: 0, in_spam: 0, last_date: date + 1 });
      db.table("messages").insert({ id, thread_id: id, account_id: 1, date, is_sent: 1, is_draft: 0, is_trash: 0, is_spam: 0 });
    }
    startSentDates(db);
  });
  let slices = 0;
  for (let more = true; more; slices++) more = db.tx(() => fillSentDates({ db } as unknown as Ctx, 250)).more;
  expect(slices).toBeLessThanOrEqual(3);
  expect([1, 100_001, 200_002].map((id) => db.table("threads").get(id)!.sent_date)).toEqual([5, 10, 20]);
});
