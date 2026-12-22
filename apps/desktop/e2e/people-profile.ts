import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { renameSync, rmSync } from "node:fs";
import { APPEARANCE_VERSION } from "../../../packages/backend/src/settings";
import { MIGRATIONS } from "../../../packages/db/src/migrations";
import { Db } from "../../../packages/db/src/sqlite";
import { nodeSqliteDriver } from "../../../packages/db/src/node-driver";
import { writeLegacyCopy } from "../../../packages/db/src/test/legacy";

export function profileFacts(path: string) {
  const db = new Db(nodeSqliteDriver, path, { readonly: true });
  try {
    const digest = (sql: string) => createHash("sha256").update(JSON.stringify(db.all(sql))).digest("hex");
    return {
      accounts: digest("SELECT id, email, provider_config FROM accounts ORDER BY id"),
      threads: digest("SELECT id FROM threads ORDER BY id"),
      messages: digest("SELECT id, thread_id, subject, from_email, to_json FROM messages ORDER BY id"),
      // the columns a v13 file has: v45 (w11) added capture, preview and revision columns its upgrade fills in
      bodies: digest("SELECT message_id, body_text, body_html FROM message_bodies ORDER BY message_id"),
      drafts: digest("SELECT id FROM drafts ORDER BY id"),
      counts: ["accounts", "threads", "messages", "message_bodies", "drafts"].map((table) => db.get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)!.n),
    };
  } finally { db.close(); }
}

/** Copy rows into the schema v13 actually created; never relabel a newer schema. */
export function toV13(path: string): void {
  const source = new Db(nodeSqliteDriver, path);
  const legacy = `${path}.v13`;
  try {
    source.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    writeLegacyCopy(source, legacy, 13);
  } finally { source.close(); }
  const db = new Db(nodeSqliteDriver, legacy);
  try {
    db.exec("DELETE FROM settings WHERE key IN ('facts_backfill', 'facts_senders')");
    const app = JSON.parse(db.get<{ value_json: string }>("SELECT value_json FROM settings WHERE key = 'app'")!.value_json);
    // a chosen style: stamped past plan 15's move to designs, which drops a pre-designs `design` (the default would show, Atelier since plan 358)
    db.run("UPDATE settings SET value_json = ? WHERE key = 'app'", JSON.stringify({ ...app, design: "lumen", appearanceVersion: APPEARANCE_VERSION }));
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally { db.close(); }
  for (const suffix of ["-wal", "-shm", ".search"]) rmSync(path + suffix, { force: true });
  renameSync(legacy, path);
}

/** Independent witnesses for the two schema changes that made the old literal stale. */
export function assertUpgradeSchema(db: Db): void {
  assert.equal(db.all<{ name: string }>("PRAGMA table_info(categories)").some((column) => column.name === "show_in_inbox"), true);
  assert.deepEqual(db.all<{ name: string }>("PRAGMA index_info(threads_category_counts)").map((column) => column.name),
    ["id", "in_inbox", "unread_count"]);
  const index = db.get<{ type: string; tbl_name: string; sql: string }>("SELECT type, tbl_name, sql FROM sqlite_master WHERE name = 'threads_category_counts'");
  assert.equal(index?.type, "index");
  assert.equal(index?.tbl_name, "threads");
  assert.match(index.sql, /WHERE in_trash = 0 AND in_spam = 0$/i);
}

export function packagedSchemaVersion(sourceMigrations = MIGRATIONS): number {
  const db = new Db(nodeSqliteDriver, ":memory:");
  try {
    sourceMigrations.forEach((migration, i) => {
      assert.equal(migration.version, i + 1, "source migrations must be contiguous");
      db.exec(migration.sql);
    });
    assertUpgradeSchema(db);
    return sourceMigrations.at(-1)!.version;
  } finally { db.close(); }
}

export function assertPackagedUpgrade(path: string): void {
  const db = new Db(nodeSqliteDriver, path, { readonly: true });
  try { assertUpgradeSchema(db); } finally { db.close(); }
}
