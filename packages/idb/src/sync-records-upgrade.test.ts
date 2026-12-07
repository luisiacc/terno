import "fake-indexeddb/auto";
import { ingest, msg, threadOf, withAccounts } from "@terno/store/conformance";
import { expect, it } from "vitest";
import { databaseName, IDB_VERSION, LOGICAL_SCHEMA } from "./schema";
import { IdbMailStore } from "./store";
import { legacyBodyUpgrade, physicalImage } from "./test/legacy-stores";

/**
 * Plan 320: version 45 adds the records sync's stores (`sync_local`, `sync_outbox`, `sync_state`; SQL v88). A version-44
 * mailbox opens with them empty, its mail kept; a record written then survives a reopen, and its thread's going makes it wait.
 * Version 46 (the substrate review's G9) moves the mirror's values and anchors to the lazy `sync_values`: a version-45
 * mirror keeps every record, its values and anchors (found by them), and its queue.
 */

const platform = { uuid: () => crypto.randomUUID(), yield: async () => {} };
const request = <T,>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const open = (name: string) => IdbMailStore.open({ legacyUpgrade: legacyBodyUpgrade(indexedDB), name, factory: indexedDB, platform, instantSearch: false });
const image = async (name: string) => {
  const db = await request(indexedDB.open(databaseName(name)));
  const stores = await physicalImage(db);
  db.close();
  return { version: db.version, stores };
};
const SYNC = ["sync_local", "sync_values", "sync_outbox", "sync_state"];

it("a version-44 mailbox gains empty sync stores; its mail stays, and what's written then is kept", async () => {
  const name = crypto.randomUUID(), legacyName = crypto.randomUUID();
  const source = await open(name);
  const [account] = await withAccounts(source, 1);
  await ingest(source, [msg({ accountId: account!, providerMsgId: "a" })]);
  const thread = await threadOf(source, "a");
  await source.close();
  // the same image as version 44 wrote it: no sync stores, logical schema 85
  const legacy = (await image(name)).stores.filter((s) => !SYNC.includes(s.name)).map((s) => (s.name === "meta" ? { ...s, values: s.values.map((v, i) => (s.keys[i] === "logicalSchema" ? 85 : v)) } : s));
  const old = indexedDB.open(databaseName(legacyName), 44);
  old.onupgradeneeded = () => {
    for (const s of legacy) {
      const os = old.result.createObjectStore(s.name, { keyPath: s.keyPath, autoIncrement: s.autoIncrement });
      for (const index of s.indexes) os.createIndex(index.name, index.keyPath, index);
      s.values.forEach((row, i) => os.put(row, s.keys[i]));
    }
  };
  (await request(old)).close();

  const upgraded = await open(legacyName);
  expect(await threadOf(upgraded, "a")).toBe(thread);
  expect(await upgraded.syncRecords.listByKind("acct", "pin", null, 10)).toEqual([]);
  await upgraded.syncRecords.writeLocal({ acct: "acct", mirror: [{ kind: "pin", key: "t", hlc: "1", deleted: false, value: "{}", holds: "h", anchors: ["m1"], threadId: thread }], outbox: [{ kind: "pin", key: "t", hlc: "1", payload: "{}" }], state: [{ k: "clock", v: '"1"' }], now: 5 });
  await upgraded.close();
  const after = await image(legacyName);
  expect(after.version).toBe(IDB_VERSION);
  expect(after.stores.find((s) => s.name === "meta")!.values).toContain(LOGICAL_SCHEMA);
  for (const name of SYNC) expect(after.stores.find((s) => s.name === name)!.values).toHaveLength(1);
  expect(after.stores.find((s) => s.name === "sync_values")!.indexes).toEqual([{ name: "anchors", keyPath: "anchor_keys", unique: false, multiEntry: true }]);

  const reopened = await open(legacyName);
  expect(await reopened.syncRecords.byThread("acct", thread)).toMatchObject([{ key: "t", threadId: thread }]);
  expect(await reopened.syncRecords.waiting("acct", ["m1"])).toEqual([]);
  await reopened.sync.remove((await reopened.debug.snapshot()).messages.map((m) => m.id));
  expect(await reopened.syncRecords.waiting("acct", ["m1"])).toMatchObject([{ key: "t", threadId: null }]);
  expect(await reopened.syncRecords.outbox.count("acct")).toBe(1);
  expect(await reopened.syncRecords.state.get("acct", "clock")).toBe('"1"');
  await reopened.close();
});

it("a version-45 mirror keeps its records, values and anchors in the version-46 split, and its queue", async () => {
  const name = crypto.randomUUID(), legacyName = crypto.randomUUID();
  const source = await open(name);
  const [account] = await withAccounts(source, 1);
  await ingest(source, [msg({ accountId: account!, providerMsgId: "a" })]);
  const thread = await threadOf(source, "a");
  const raw = JSON.stringify({ pinned: true, fromANewerRelease: [1, 2] });
  await source.syncRecords.writeLocal({
    acct: "acct",
    mirror: [
      { kind: "pin", key: "bound", hlc: "2", deleted: false, value: raw, holds: "h", anchors: ["m1", "m2"], threadId: thread },
      { kind: "pin", key: "waits", hlc: "3", deleted: false, value: "{}", holds: "h", anchors: ["m3"] },
      { kind: "set", key: "theme", hlc: "4", deleted: true, value: "null", holds: "" },
    ],
    outbox: [{ kind: "pin", key: "bound", hlc: "2", payload: "{}" }],
    state: [{ k: "clock", v: '"4"' }],
    now: 5,
  });
  await source.close();
  // the same image as version 45 wrote it: one mirror store holding values and anchors, no `sync_values`
  const stores = (await image(name)).stores;
  const values = stores.find((s) => s.name === "sync_values")!;
  const legacy = stores
    .filter((s) => s.name !== "sync_values")
    .map((s) => {
      if (s.name === "meta") return { ...s, values: s.values.map((v, i) => (s.keys[i] === "logicalSchema" ? 88 : v)) };
      if (s.name !== "sync_local") return s;
      return { ...s, values: s.values.map((v, i) => {
        const { anchored: _a, ...slim } = v as Record<string, unknown>;
        const own = values.values[values.keys.findIndex((k) => JSON.stringify(k) === JSON.stringify(s.keys[i]))] as { value: string; anchors: string | null };
        return { ...slim, value: own.value, anchors: own.anchors };
      }) };
    });
  const old = indexedDB.open(databaseName(legacyName), 45);
  old.onupgradeneeded = () => {
    for (const s of legacy) {
      const os = old.result.createObjectStore(s.name, { keyPath: s.keyPath, autoIncrement: s.autoIncrement });
      for (const index of s.indexes) os.createIndex(index.name, index.keyPath, index);
      s.values.forEach((row, i) => os.put(row, s.keys[i]));
    }
  };
  (await request(old)).close();

  const upgraded = await open(legacyName);
  expect(await upgraded.syncRecords.get("acct", "pin", "bound")).toMatchObject({ value: raw, anchors: ["m1", "m2"], threadId: thread, hlc: "2" });
  expect(await upgraded.syncRecords.get("acct", "set", "theme")).toMatchObject({ deleted: true, value: "null", anchors: null });
  expect((await upgraded.syncRecords.waiting("acct", ["m3", "m1"])).map((r) => r.key)).toEqual(["waits"]);
  expect(await upgraded.syncRecords.outbox.count("acct")).toBe(1);
  // the bound one's anchors were indexed too: its thread going makes it wait, found by them
  await upgraded.sync.remove((await upgraded.debug.snapshot()).messages.map((m) => m.id));
  expect((await upgraded.syncRecords.waiting("acct", ["m2"])).map((r) => r.key)).toEqual(["bound"]);
  await upgraded.close();
  const after = await image(legacyName);
  expect(after.version).toBe(IDB_VERSION);
  expect(after.stores.find((s) => s.name === "sync_local")!.values.every((v) => !("value" in (v as object)))).toBe(true);
});
