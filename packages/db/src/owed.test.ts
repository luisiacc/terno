import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FOLLOWUPS_ACTIVE_MAX } from "@terno/store";
import { afterEach, expect, it, vi } from "vitest";
import { activeFollowups, makeFollowupsDue, nextFollowupDue } from "./followups";
import { openDatabase } from "./index";
import type { Db } from "./sqlite";

/**
 * Plan 280 (the Astra review): a kind the app doesn't know (a later version's, after going back) is never shown, never made
 * due, and never wakes the timer: it would ask for a look at once, forever. Written raw: the store only writes kinds it knows.
 */
const dirs: string[] = [];
const dbs: Db[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

it("an unknown kind, overdue, is neither shown, made due, nor the next moment", () => {
  const dir = mkdtempSync(join(tmpdir(), "owed-"));
  dirs.push(dir);
  const db = openDatabase(join(dir, "o.db"));
  dbs.push(db);
  db.run("INSERT INTO accounts (id, kind, email, created_at) VALUES (1, 'gmail', 'me@x.mx', 0)");
  db.run("INSERT INTO threads (id, account_id, subject, last_date) VALUES (1, 1, 's', 1)");
  db.run("INSERT INTO followups (thread_id, message_id, item, kind, text, sent_at, due_at, dated, state, created_at) VALUES (1, 1, 0, 'chore', 'x', 1, 5, 0, 'open', 1)");
  expect(activeFollowups(db)).toEqual([]);
  expect(nextFollowupDue(db)).toBeNull();
  expect(makeFollowupsDue(db, 10)).toEqual([]);
  db.run("INSERT INTO followups (thread_id, message_id, item, kind, text, sent_at, due_at, dated, state, created_at) VALUES (1, 2, 0, 'theirs', 'y', 1, 7, 0, 'open', 1)");
  expect(nextFollowupDue(db)).toBe(7);
});

it("plan 568: makeFollowupsDue opens 0 write transactions when nothing known is due", () => {
  const dir = mkdtempSync(join(tmpdir(), "owed-"));
  dirs.push(dir);
  const db = openDatabase(join(dir, "o.db"));
  dbs.push(db);
  db.run("INSERT INTO accounts (id, kind, email, created_at) VALUES (1, 'gmail', 'me@x.mx', 0)");
  db.run("INSERT INTO threads (id, account_id, subject, last_date) VALUES (1, 1, 's', 1)");
  const txSpy = vi.spyOn(db, "tx");

  // Empty table: 0 write tx
  expect(makeFollowupsDue(db, 100)).toEqual([]);
  expect(txSpy).toHaveBeenCalledTimes(0);

  // Overdue unknown kind + tentative theirs + future promise + snoozed past-due promise: still 0 write tx
  db.run("INSERT INTO followups (thread_id, message_id, item, kind, text, sent_at, due_at, dated, state, created_at) VALUES (1, 1, 0, 'chore', 'unknown', 1, 5, 0, 'open', 1)");
  db.run("INSERT INTO followups (thread_id, message_id, item, kind, text, sent_at, due_at, dated, state, created_at, firm) VALUES (1, 2, 0, 'theirs', 'hedged', 1, 5, 0, 'open', 1, 0)");
  db.run("INSERT INTO followups (thread_id, message_id, item, kind, text, sent_at, due_at, dated, state, created_at) VALUES (1, 3, 0, 'promise', 'later', 1, 200, 0, 'open', 1)");
  db.run("INSERT INTO followups (thread_id, message_id, item, kind, text, sent_at, due_at, deferred_until, dated, state, created_at) VALUES (1, 4, 0, 'promise', 'snoozed', 1, 5, 200, 0, 'open', 1)");
  expect(makeFollowupsDue(db, 100)).toEqual([]);
  expect(txSpy).toHaveBeenCalledTimes(0);

  // Once a known row IS due, enters db.tx and transitions only the due known rows
  const due = makeFollowupsDue(db, 200);
  expect(txSpy).toHaveBeenCalledTimes(1);
  expect(due.map((r) => r.text).sort()).toEqual(["later", "snoozed"]);
  // Calling again when all due rows already transitioned: 0 additional write tx
  expect(makeFollowupsDue(db, 200)).toEqual([]);
  expect(txSpy).toHaveBeenCalledTimes(1);
});

it("plan 568: unknown-kind rows do not consume FOLLOWUPS_ACTIVE_MAX slots in activeFollowups", () => {
  const dir = mkdtempSync(join(tmpdir(), "owed-"));
  dirs.push(dir);
  const db = openDatabase(join(dir, "o.db"));
  dbs.push(db);
  db.run("INSERT INTO accounts (id, kind, email, created_at) VALUES (1, 'gmail', 'me@x.mx', 0)");
  db.run("INSERT INTO threads (id, account_id, subject, last_date) VALUES (1, 1, 's', 1)");
  db.tx(() => {
    // 5 unknown-kind rows with the earliest due_at values
    for (let i = 0; i < 5; i++) {
      db.run("INSERT INTO followups (thread_id, message_id, item, kind, text, sent_at, due_at, dated, state, created_at) VALUES (1, ?, 0, 'future_kind', 'u', 1, ?, 0, 'open', 1)", i + 1, i + 1);
    }
    // FOLLOWUPS_ACTIVE_MAX known rows with later due_at values
    for (let i = 0; i < FOLLOWUPS_ACTIVE_MAX; i++) {
      db.run("INSERT INTO followups (thread_id, message_id, item, kind, text, sent_at, due_at, dated, state, created_at) VALUES (1, ?, 0, 'promise', 'k', 1, ?, 0, 'open', 1)", 100 + i, 100 + i);
    }
  });
  const active = activeFollowups(db);
  expect(active).toHaveLength(FOLLOWUPS_ACTIVE_MAX);
  expect(active.every((r) => r.kind === "promise")).toBe(true);
});

it("plan 568: activeFollowups, nextFollowupDue and makeFollowupsDue use the followups_active partial index", () => {
  const dir = mkdtempSync(join(tmpdir(), "owed-"));
  dirs.push(dir);
  const db = openDatabase(join(dir, "o.db"));
  dbs.push(db);
  db.run("INSERT INTO accounts (id, kind, email, created_at) VALUES (1, 'gmail', 'me@x.mx', 0)");
  db.run("INSERT INTO threads (id, account_id, subject, last_date) VALUES (1, 1, 's', 1)");
  db.run("INSERT INTO followups (thread_id, message_id, item, kind, text, sent_at, due_at, dated, state, created_at) VALUES (1, 1, 0, 'promise', 'k', 1, 50, 0, 'open', 1)");

  const captured: { sql: string; params: unknown[] }[] = [];
  const origGet = db.get.bind(db);
  const origAll = db.all.bind(db);
  const getSpy = vi.spyOn(db, "get").mockImplementation((sql, ...params) => {
    if (sql.includes("FROM followups")) captured.push({ sql, params });
    return origGet(sql, ...params);
  });
  const allSpy = vi.spyOn(db, "all").mockImplementation((sql, ...params) => {
    if (sql.includes("FROM followups")) captured.push({ sql, params });
    return origAll(sql, ...params);
  });

  activeFollowups(db);
  nextFollowupDue(db);
  makeFollowupsDue(db, 10); // idle pre-check
  makeFollowupsDue(db, 100); // pre-check + tx select
  getSpy.mockRestore();
  allSpy.mockRestore();

  expect(captured.length).toBeGreaterThanOrEqual(4);
  for (const { sql, params } of captured) {
    const plan = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...(params as never[])).map((r) => r.detail).join(" | ");
    expect(plan).toContain("USING INDEX followups_active");
  }
});
