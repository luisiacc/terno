import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { openDatabase } from "./index";
import type { Db } from "./sqlite";

/** Plan 320 §5.3: every query of the records sync's store seeks an index (a mailbox's 200,000 thread records). */

const dirs: string[] = [];
const dbs: Db[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

it("pages by (acct, kind), finds waiting records by message key and walks the queue in order, never scanning a table", async () => {
  const dir = mkdtempSync(join(tmpdir(), "terno-sync-"));
  dirs.push(dir);
  const db = openDatabase(join(dir, "m.db"));
  dbs.push(db);
  const seen: string[] = [];
  const prepare = db.prepare.bind(db);
  db.prepare = ((sql: string) => {
    if (/\bsync_(local|anchor|outbox|state)\b/.test(sql) && !/^\s*(INSERT|CREATE)/i.test(sql)) seen.push(sql);
    return prepare(sql);
  }) as typeof db.prepare;
  const s = await import("./sync-records");
  const w = { kind: "pin", key: "t", hlc: "1", deleted: false, value: "{}", holds: "", anchors: ["m1"] };
  s.putSyncRecords(db, "a", [w], 1);
  s.getSyncRecord(db, "a", "pin", "t");
  s.getSyncRecords(db, "a", [{ kind: "pin", key: "t" }]);
  s.listSyncKind(db, "a", "pin", null, 10);
  s.listSyncKind(db, "a", "pin", "s", 10);
  s.syncRecordsOfThread(db, "a", 1);
  s.waitingSyncRecords(db, "a", ["m1"]);
  s.bindSyncThread(db, "a", "pin", "t", null);
  s.pruneSyncWaiting(db, "a", { now: 1e12, max: 0, limit: 10 });
  s.writeSyncChange(db, { acct: "a", outbox: [{ kind: "pin", key: "t", hlc: "2", payload: "{}" }], state: [{ k: "c", v: "1" }, { k: "d", v: null }], now: 1 });
  s.nextSyncOutbox(db, "a", 10);
  s.ackSyncOutbox(db, "a", [{ kind: "pin", key: "t", version: 1 }]);
  s.restampSyncOutbox(db, "a", [{ kind: "pin", key: "t", version: 1, hlc: "3" }]);
  s.countSyncOutbox(db, "a");
  s.getSyncState(db, "a", "c");
  s.allSyncState(db, "a");
  s.mergeSyncThread(db, 1, 2);
  s.clearSyncAccount(db, "a", 10);
  db.prepare = prepare;
  expect(seen.length).toBeGreaterThan(15);
  const scans = [...new Set(seen)].flatMap((sql) => {
    const plan = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...Array.from({ length: (sql.match(/\?/g) ?? []).length }, () => null)).map((r) => r.detail);
    // a table walked whole, or an account's rows walked for each key asked (json_each inside it)
    const inner = plan.findIndex((d) => d.startsWith("SCAN j"));
    return plan
      .filter((d, i) => (/^SCAN (sync_|l\b|a\b)/.test(d) && !/USING (COVERING )?INDEX/.test(d)) || (inner > i && /^SEARCH (sync_|l\b|a\b).*\(acct=\?\)$/.test(d)))
      .map((d) => `${d} ← ${sql.replace(/\s+/g, " ").slice(0, 120)}`);
  });
  expect(scans).toEqual([]);
});
