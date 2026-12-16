import "fake-indexeddb/auto";
import { ingest, msg, withAccounts } from "@terno/store/conformance";
import { ROUTE_EVIDENCE_MAX, ROUTE_WINDOW_MS } from "@terno/store";
import { expect, it } from "vitest";
import { databaseName, IDB_VERSION } from "./schema";
import { IdbMailStore } from "./store";
import { legacyBodyUpgrade, physicalImage } from "./test/legacy-stores";

/**
 * Plan 484 on IndexedDB: version 51 adds the routes' stores. What the store conformance can't reach: the upgrade from a
 * version-50 mailbox and its backfill, what survives a reopen, and the evidence's bound.
 */

const platform = { uuid: () => crypto.randomUUID(), yield: async () => {} };
const request = <T,>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const open = (name: string) => IdbMailStore.open({ legacyUpgrade: legacyBodyUpgrade(indexedDB), name, factory: indexedDB, platform, instantSearch: false });
const ROUTES = ["route_evidence", "routes", "route_repairs", "route_rereads"];

const NOW = Date.UTC(2026, 11, 16);
const DAY = 86_400_000;
const support = { name: "Support", email: "support@acme.io" };
const outside = (i: number, over: Partial<Parameters<typeof msg>[0]> & { accountId: number }) =>
  msg({ from: { name: `S${i}`, email: `s${i}@d${i}.com` }, to: [support], date: NOW - (i + 1) * 60_000, ...over });

it("learns a route at ingest's third outside domain, reads it as the reader, keeps it over a reopen, and forgets it with the account", async () => {
  const name = crypto.randomUUID();
  const store = await open(name);
  const [a, b] = await withAccounts(store, 2);
  await ingest(store, [outside(1, { accountId: a! }), outside(2, { accountId: a! })], NOW);
  expect(await store.routes.of(a!)).toEqual(new Set());
  const { inserted } = await ingest(store, [outside(3, { accountId: a!, providerMsgId: "third" })], NOW);
  expect(await store.routes.of(a!)).toEqual(new Set(["support@acme.io"]));
  expect(await store.routes.of(b!)).toEqual(new Set());
  expect(await store.routes.repairs.pending()).toEqual([{ accountId: a!, address: "support@acme.io" }]);
  // the third domain's own message reads as addressed
  const source = await store.dated.source(inserted[0]!);
  expect(source).toMatchObject({ readerIn: "to", readerKeys: ["support@acme.io"] });
  // a repair's mark goes with its message
  expect(await store.routes.repairs.queue([inserted[0]!], NOW)).toBe(1);
  expect(await store.routes.repairs.rereading(inserted[0]!)).toBe(true);
  await store.close();

  const again = await open(name);
  await again.whenLoaded();
  expect((await again.routes.list()).map((r) => [r.accountId, r.address, r.learnedAt, r.removedAt])).toEqual([[a!, "support@acme.io", NOW, null]]);
  expect(await again.routes.repairs.rereading(inserted[0]!)).toBe(true);
  await again.sync.remove([inserted[0]!]);
  expect(await again.routes.repairs.rereading(inserted[0]!)).toBe(false);
  // removed: kept, never counted, never learned again
  expect(await again.routes.remove(a!, "Support@acme.io", NOW + 1)).toBe(true);
  expect(await again.routes.remove(a!, "support@acme.io", NOW + 2)).toBe(false);
  expect(await again.routes.repairs.pending()).toEqual([]);
  // its Undo: counted again, its repair queued again; only once
  expect(await again.routes.restore(a!, "support@acme.io")).toBe(true);
  expect(await again.routes.restore(a!, "support@acme.io")).toBe(false);
  expect(await again.routes.of(a!)).toEqual(new Set(["support@acme.io"]));
  expect(await again.routes.repairs.pending()).toEqual([{ accountId: a!, address: "support@acme.io" }]);
  expect(await again.routes.remove(a!, "support@acme.io", NOW + 1)).toBe(true);
  await ingest(again, [4, 5, 6].map((i) => outside(i, { accountId: a! })), NOW);
  expect(await again.routes.of(a!)).toEqual(new Set());
  expect((await again.routes.list()).map((r) => r.removedAt)).toEqual([NOW + 1]);
  // the account's evidence, routes and repairs go with it
  await ingest(again, [7, 8].map((i) => outside(i, { accountId: a!, to: [{ name: "", email: "hello@acme.io" }] })), NOW);
  await again.accounts.remove(a!);
  expect(await again.routes.list()).toEqual([]);
  const debug = await again.debug.snapshot();
  expect(debug.accounts.map((x) => x.id)).toEqual([b!]);
  await again.close();
  const raw = await request(indexedDB.open(databaseName(name)));
  const image = await physicalImage(raw);
  raw.close();
  for (const s of ROUTES) expect(image.find((x) => x.name === s)?.values ?? [], s).toEqual([]);
});

it("holds the evidence at its bound, oldest first, and lets evidence past the window go", async () => {
  const name = crypto.randomUUID();
  const store = await open(name);
  const [a] = await withAccounts(store, 1);
  // one domain each to as many addresses: no route, only evidence (the oldest a day past the window)
  const old = msg({ accountId: a!, from: { name: "", email: "x@old.com" }, to: [{ name: "", email: "a-old@acme.io" }], date: NOW - ROUTE_WINDOW_MS + DAY });
  await ingest(store, [old], NOW);
  await ingest(store, Array.from({ length: ROUTE_EVIDENCE_MAX }, (_, i) => msg({ accountId: a!, from: { name: "", email: "x@d.com" }, to: [{ name: "", email: `a${i}@acme.io` }], date: NOW - i - 1 })), NOW);
  const raw = await request(indexedDB.open(databaseName(name)));
  await store.close();
  const image = await physicalImage(raw);
  raw.close();
  const evidence = image.find((x) => x.name === "route_evidence")!.values as { address: string; at: number }[];
  expect(evidence).toHaveLength(ROUTE_EVIDENCE_MAX);
  expect(evidence.some((r) => r.address === "a-old@acme.io")).toBe(false);
  // then the window: two days on, a new piece of evidence prunes what's older than 180 days
  const later = await open(name);
  await ingest(later, [msg({ accountId: a!, from: { name: "", email: "y@e.com" }, to: [{ name: "", email: "late@acme.io" }], date: NOW + ROUTE_WINDOW_MS })], NOW + ROUTE_WINDOW_MS);
  await later.close();
  const raw2 = await request(indexedDB.open(databaseName(name)));
  const left = (await physicalImage(raw2)).find((x) => x.name === "route_evidence")!.values as { address: string }[];
  raw2.close();
  expect(left.map((r) => r.address)).toEqual(["late@acme.io"]);
});

it("a version-50 mailbox gains the routes' stores and its stored mail is read for routes in windows, once", async () => {
  const name = crypto.randomUUID(), legacyName = crypto.randomUUID();
  const source = await open(name);
  const [a] = await withAccounts(source, 1);
  await ingest(source, [
    ...[1, 2, 3].map((i) => outside(i, { accountId: a! })),
    // past the window: no evidence
    outside(4, { accountId: a!, to: [{ name: "", email: "old@acme.io" }], date: NOW - ROUTE_WINDOW_MS - DAY }),
    ...Array.from({ length: 20 }, (_, i) => msg({ accountId: a!, from: { name: "", email: "x@y.com" }, to: [{ name: "Me", email: "me0@example.com" }], date: NOW - i * DAY })),
  ], NOW);
  await source.close();
  // as version 50 left it: no routes' stores, logical schema 100
  const raw = await request(indexedDB.open(databaseName(name)));
  const image = (await physicalImage(raw)).filter((s) => !ROUTES.includes(s.name)).map((s) => (s.name === "meta" ? { ...s, values: s.values.map((v, i) => (s.keys[i] === "logicalSchema" ? 100 : v)) } : s));
  raw.close();
  const old = indexedDB.open(databaseName(legacyName), 50);
  old.onupgradeneeded = () => {
    for (const s of image) {
      const os = old.result.createObjectStore(s.name, { keyPath: s.keyPath, autoIncrement: s.autoIncrement });
      for (const index of s.indexes) os.createIndex(index.name, index.keyPath, index);
      s.values.forEach((row, i) => os.put(row, s.keys[i]));
    }
  };
  (await request(old)).close();

  const upgraded = await open(legacyName);
  await upgraded.whenLoaded();
  expect(await upgraded.routes.idle()).toBe(false);
  expect(await upgraded.routes.of(a!)).toEqual(new Set());
  const slices: { processed: number; more: boolean }[] = [];
  for (let more = true; more; ) {
    const r = await upgraded.routes.backfill({ limit: 5, now: NOW });
    slices.push(r);
    more = r.more;
  }
  expect(slices.length).toBeGreaterThan(3);
  // ids from the highest + 1 down to 0, as SQLite counts them
  expect(slices.reduce((n, s) => n + s.processed, 0)).toBe(25);
  expect(await upgraded.routes.idle()).toBe(true);
  expect(await upgraded.routes.of(a!)).toEqual(new Set(["support@acme.io"]));
  expect(await upgraded.routes.repairs.pending()).toEqual([{ accountId: a!, address: "support@acme.io" }]);
  await upgraded.close();
  const db = await request(indexedDB.open(databaseName(legacyName)));
  expect(db.version).toBe(IDB_VERSION);
  db.close();
  const reopened = await open(legacyName);
  expect(await reopened.routes.idle()).toBe(true);
  expect(await reopened.routes.backfill({ limit: 5, now: NOW })).toEqual({ processed: 0, more: false });
  await reopened.close();
});

it("a new mailbox has no backfill", async () => {
  const store = await open(crypto.randomUUID());
  expect(await store.routes.idle()).toBe(true);
  expect(await store.routes.backfill({ limit: 100, now: NOW })).toEqual({ processed: 0, more: false });
  await store.close();
});
