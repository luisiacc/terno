import "fake-indexeddb/auto";
import { ingest, msg, threadOf, withAccounts } from "@terno/store/conformance";
import { expect, it } from "vitest";
import { databaseName, IDB_VERSION, LOGICAL_SCHEMA } from "./schema";
import { IdbMailStore } from "./store";
import { legacyBodyUpgrade, physicalImage } from "./test/legacy-stores";

/**
 * Plan 320: version 45 adds the records sync's stores (`sync_local`, `sync_outbox`, `sync_state`; SQL v88). A version-44
 * mailbox opens with them empty, its mail kept; a record written then survives a reopen, and its thread's going makes it wait.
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
const SYNC = ["sync_local", "sync_outbox", "sync_state"];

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

  const reopened = await open(legacyName);
  expect(await reopened.syncRecords.byThread("acct", thread)).toMatchObject([{ key: "t", threadId: thread }]);
  expect(await reopened.syncRecords.waiting("acct", ["m1"])).toEqual([]);
  await reopened.sync.remove((await reopened.debug.snapshot()).messages.map((m) => m.id));
  expect(await reopened.syncRecords.waiting("acct", ["m1"])).toMatchObject([{ key: "t", threadId: null }]);
  expect(await reopened.syncRecords.outbox.count("acct")).toBe(1);
  expect(await reopened.syncRecords.state.get("acct", "clock")).toBe('"1"');
  await reopened.close();
});
