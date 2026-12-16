import type { Db } from "../sqlite";

/**
 * The columns today's ingest writes that a v37/v38 mailbox doesn't have yet. A legacy fixture seeds its old schema
 * with today's ingest by adding them for the call and dropping them after, so the copy is the old shape again. A new
 * column recomputeThreads or the message insert writes goes here, once, for every such fixture.
 */
const COLUMNS: readonly (readonly [table: string, column: string, type: string])[] = [
  ["messages", "unsubscribe", "TEXT"],
  ["messages", "code", "TEXT"],
  ["threads", "only_yours", "INTEGER NOT NULL DEFAULT 0"],
  ["threads", "code", "TEXT"],
  // plan 391
  ["threads", "sent_date", "INTEGER"],
  // plan 419
  ["threads", "newsletter", "INTEGER"],
  ["threads", "newsletter_from", "TEXT"],
];

/** The tables today's ingest writes that such a mailbox doesn't have yet, in the shape ingest reads them. */
const TABLES: readonly (readonly [table: string, columns: string])[] = [
  // plan 484
  ["routes", "account_id INTEGER NOT NULL, address TEXT NOT NULL, learned_at INTEGER NOT NULL, removed_at INTEGER, PRIMARY KEY (account_id, address)"],
  ["route_evidence", "account_id INTEGER NOT NULL, address TEXT NOT NULL, domain TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (account_id, address, domain)"],
  ["route_repairs", "account_id INTEGER NOT NULL, address TEXT NOT NULL, PRIMARY KEY (account_id, address)"],
];

/** Runs `seed` (today's ingest) against an old schema with today's ingest columns and tables in place, then takes them away. */
export function withTodaysIngestColumns<T>(db: Db, seed: () => T): T {
  db.exec(COLUMNS.map(([table, column, type]) => `ALTER TABLE ${table} ADD COLUMN ${column} ${type};`).join("\n"));
  db.exec(TABLES.map(([table, columns]) => `CREATE TABLE ${table} (${columns});`).join("\n"));
  db.exec("CREATE INDEX route_evidence_at ON route_evidence (at);");
  const result = seed();
  db.exec(COLUMNS.map(([table, column]) => `ALTER TABLE ${table} DROP COLUMN ${column};`).join("\n"));
  db.exec(TABLES.map(([table]) => `DROP TABLE ${table};`).join("\n"));
  return result;
}
