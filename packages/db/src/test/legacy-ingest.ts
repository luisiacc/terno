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

/** Runs `seed` (today's ingest) against an old schema with today's ingest columns in place, then takes them away. */
export function withTodaysIngestColumns<T>(db: Db, seed: () => T): T {
  db.exec(COLUMNS.map(([table, column, type]) => `ALTER TABLE ${table} ADD COLUMN ${column} ${type};`).join("\n"));
  const result = seed();
  db.exec(COLUMNS.map(([table, column]) => `ALTER TABLE ${table} DROP COLUMN ${column};`).join("\n"));
  return result;
}
