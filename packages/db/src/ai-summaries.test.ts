import { describe, expect, it } from "vitest";
import { finishSummary, readySummaryBodies, summarySources } from "./ai-summaries";
import { ingestMessages } from "./ingest";
import { msg, testDb, withAccounts } from "./test/helpers";

const NOW = Date.UTC(2026, 10, 4, 12);

describe("plan 563: readySummaryBodies (SQLite)", () => {
  it("runs 0 queries for [], 1 query when no ready summaries match, and 2 queries when ready rows exist", () => {
    const db = testDb();
    const [accountId] = withAccounts(db);
    const m1 = msg({ accountId: accountId!, providerMsgId: "q-1", providerThreadId: "qt-1", bodyText: "First body" });
    const m2 = msg({ accountId: accountId!, providerMsgId: "q-2", providerThreadId: "qt-2", bodyText: "Second body" });
    ingestMessages(db, [m1, m2], NOW);
    const t1 = db.get<{ thread_id: number }>("SELECT thread_id FROM messages WHERE provider_msg_id = 'q-1'")!.thread_id;
    const t2 = db.get<{ thread_id: number }>("SELECT thread_id FROM messages WHERE provider_msg_id = 'q-2'")!.thread_id;

    const src1 = summarySources(db, t1)!;
    const body1 = JSON.stringify({ summary: "Summary one.", items: [] });
    expect(
      finishSummary(db, {
        threadId: t1,
        stamp: src1.stamp,
        expectThrough: null,
        now: NOW,
        clearGeneration: 0,
        contentHash: "h1",
        promptVersion: 1,
        language: "en",
        model: "m",
        provider: "p",
        endpoint: null,
        bodyJson: body1,
      }),
    ).toBe("written");

    let calls = 0;
    const origAll = db.all.bind(db);
    const origGet = db.get.bind(db);
    db.all = ((sql: string, ...params: unknown[]) => {
      calls++;
      return origAll(sql, ...(params as []));
    }) as typeof db.all;
    db.get = ((sql: string, ...params: unknown[]) => {
      calls++;
      return origGet(sql, ...(params as []));
    }) as typeof db.get;

    // Empty input: 0 queries
    expect(readySummaryBodies(db, [])).toEqual(new Map());
    expect(calls).toBe(0);

    // No ready summaries among requested ids: 1 query
    expect(readySummaryBodies(db, [t2])).toEqual(new Map());
    expect(calls).toBe(1);

    // Ready summary present: 2 queries total
    calls = 0;
    const got = readySummaryBodies(db, [t1, t2]);
    expect(calls).toBe(2);
    expect(got).toEqual(new Map([[t1, { accountId: accountId!, bodyJson: body1 }]]));

    db.all = origAll;
    db.get = origGet;
  });

  it("invalidates on direct body_tail_norm, body_heads.capture_id, null body_json, null source_stamp, and missing thread", () => {
    const db = testDb();
    const [accountId] = withAccounts(db);
    const seeds = ["tail", "capture", "nullbody", "nullstamp", "orphan"].map((k) =>
      msg({ accountId: accountId!, providerMsgId: `m-${k}`, providerThreadId: `t-${k}`, bodyText: `Body for ${k}` }),
    );
    ingestMessages(db, seeds, NOW);
    const rowOf = (k: string) => db.get<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages WHERE provider_msg_id = ?", `m-${k}`)!;

    const ids: Record<string, { id: number; thread_id: number }> = {};
    for (const k of ["tail", "capture", "nullbody", "nullstamp", "orphan"]) {
      ids[k] = rowOf(k);
      const src = summarySources(db, ids[k]!.thread_id)!;
      expect(
        finishSummary(db, {
          threadId: ids[k]!.thread_id,
          stamp: src.stamp,
          expectThrough: null,
          now: NOW,
          clearGeneration: 0,
          contentHash: `h-${k}`,
          promptVersion: 1,
          language: "en",
          model: "m",
          provider: "p",
          endpoint: null,
          bodyJson: JSON.stringify({ summary: `Summary ${k}.`, items: [] }),
        }),
      ).toBe("written");
    }

    // Mutate body_tail_norm directly
    db.run("UPDATE messages SET body_tail_norm = 'mutated-tail' WHERE id = ?", ids.tail!.id);

    // Insert/change body_heads.capture_id directly
    db.run("INSERT INTO body_captures (id, account_id, text_parts, html_parts, token_parts, ready, owned) VALUES ('cap-new', ?, 1, 0, 0, 1, 1)", accountId!);
    db.run("INSERT OR REPLACE INTO body_heads (message_id, capture_id) VALUES (?, 'cap-new')", ids.capture!.id);

    // Null out body_json and source_stamp on ready rows
    db.run("UPDATE ai_summaries SET body_json = NULL WHERE thread_id = ?", ids.nullbody!.thread_id);
    db.run("UPDATE ai_summaries SET source_stamp = NULL WHERE thread_id = ?", ids.nullstamp!.thread_id);

    // Remove thread row with FK off to verify JOIN threads guard
    db.exec("PRAGMA foreign_keys = OFF");
    db.run("DELETE FROM threads WHERE id = ?", ids.orphan!.thread_id);
    db.exec("PRAGMA foreign_keys = ON");

    const allThreads = Object.values(ids).map((r) => r.thread_id);
    expect(readySummaryBodies(db, allThreads)).toEqual(new Map());
  });

  it("EXPLAIN QUERY PLAN uses indexed lookups on ai_summaries, threads, messages, and body_heads before, after, and with stale 1-row ANALYZE stats", () => {
    const db = testDb();
    const [accountId] = withAccounts(db);
    const seedRange = (from: number, to: number) => {
      const batch = Array.from({ length: to - from }, (_, offset) => {
        const i = from + offset;
        return msg({ accountId: accountId!, providerMsgId: `p-${i}`, providerThreadId: `pt-${i}`, bodyText: `Body ${i}` });
      });
      ingestMessages(db, batch, NOW);
      const rows = db.all<{ id: number; thread_id: number }>(
        "SELECT id, thread_id FROM messages WHERE provider_msg_id IN (SELECT value FROM json_each(?)) ORDER BY thread_id",
        JSON.stringify(batch.map((m) => m.providerMsgId)),
      );
      for (const r of rows) {
        db.run("INSERT OR IGNORE INTO body_captures (id, account_id, text_parts, html_parts, token_parts, ready, owned) VALUES (?, ?, 1, 0, 0, 1, 1)", `cap-${r.id}`, accountId!);
        db.run("INSERT OR REPLACE INTO body_heads (message_id, capture_id) VALUES (?, ?)", r.id, `cap-${r.id}`);
        const src = summarySources(db, r.thread_id)!;
        finishSummary(db, {
          threadId: r.thread_id,
          stamp: src.stamp,
          expectThrough: null,
          now: NOW,
          clearGeneration: 0,
          contentHash: `h-${r.id}`,
          promptVersion: 1,
          language: "en",
          model: "m",
          provider: "p",
          endpoint: null,
          bodyJson: JSON.stringify({ summary: `S ${r.id}.`, items: [] }),
        });
      }
    };

    const verifyPlans = (sample: number[]) => {
      const queries: { sql: string; params: unknown[] }[] = [];
      const origAll = db.all.bind(db);
      db.all = ((sql: string, ...params: unknown[]) => {
        queries.push({ sql, params });
        return origAll(sql, ...(params as []));
      }) as typeof db.all;
      const got = readySummaryBodies(db, sample);
      db.all = origAll;
      expect(got.size).toBe(sample.length);
      expect(queries).toHaveLength(2);

      const plan1 = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${queries[0]!.sql}`, ...(queries[0]!.params as [])).map((r) => r.detail);
      const plan2 = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${queries[1]!.sql}`, ...(queries[1]!.params as [])).map((r) => r.detail);

      expect(plan1.some((d) => /SEARCH s USING PRIMARY KEY \(thread_id=\?\)/.test(d))).toBe(true);
      expect(plan1.some((d) => /SEARCH t USING INTEGER PRIMARY KEY \(rowid=\?\)/.test(d))).toBe(true);
      expect(plan1.some((d) => /SCAN (s|t)\b/.test(d))).toBe(false);

      expect(plan2.some((d) => /SEARCH m USING INDEX messages_thread \(thread_id=\?\)/.test(d))).toBe(true);
      expect(plan2.some((d) => /SEARCH h USING INTEGER PRIMARY KEY \(rowid=\?\)/.test(d))).toBe(true);
      expect(plan2.some((d) => /SCAN (m|h)\b/.test(d))).toBe(false);
    };

    // 1 row + ANALYZE (triggers stale-stat join scan regression if threads/body_heads are joined directly)
    seedRange(0, 1);
    const firstThread = db.all<{ id: number }>("SELECT id FROM threads ORDER BY id").map((r) => r.id);
    verifyPlans(firstThread);
    db.exec("ANALYZE");
    db.resetStatements();
    verifyPlans(firstThread);

    // Grow mailbox without refreshing ANALYZE (stale 1-row sqlite_stat1), then re-verify after fresh ANALYZE too
    seedRange(1, 120);
    const sample = db.all<{ id: number }>("SELECT id FROM threads ORDER BY id LIMIT 20").map((r) => r.id);
    db.resetStatements();
    verifyPlans(sample);
    db.exec("ANALYZE");
    db.resetStatements();
    verifyPlans(sample);
  });
});
