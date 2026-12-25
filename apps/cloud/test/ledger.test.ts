import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LEDGER_KEEP_MS, sweep } from "../src/relay/ledger";
import { startWorker, type Harness } from "./harness";

const DAY = 86_400_000;
let h: Harness;
beforeAll(async () => (h = await startWorker()));
afterAll(() => h.dispose());

interface StmtMeta {
  rows_read: number;
  rows_written: number;
  changes: number;
}

/** Runs `sweep` against `h.db`, capturing the prepared `DELETE` statement and its D1 metadata. */
async function traceSweep(accountId: string, now: number) {
  const prepared: string[] = [];
  let metas: StmtMeta[] = [];
  const origPrepare = h.db.prepare.bind(h.db);
  const origBatch = h.db.batch.bind(h.db);
  const proxy = new Proxy(h.db, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (sql: string) => {
          prepared.push(sql);
          return origPrepare(sql);
        };
      }
      if (prop === "batch") {
        return async (stmts: Parameters<typeof origBatch>[0]) => {
          const results = await origBatch(stmts);
          metas = results.map((r) => ({
            rows_read: r.meta.rows_read,
            rows_written: r.meta.rows_written,
            changes: r.meta.changes,
          }));
          return results;
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const settled = await sweep(proxy, accountId, now);
  const deleteIdx = prepared.findIndex((s) => s.trimStart().startsWith("DELETE FROM ai_ledger"));
  return {
    settled,
    deleteSql: deleteIdx >= 0 ? prepared[deleteIdx] : undefined,
    deleteMeta: deleteIdx >= 0 ? metas[deleteIdx] : undefined,
  };
}

async function seedAccount(id: string, now: number) {
  await h.db.prepare("INSERT INTO accounts (id, email, created_at) VALUES (?, ?, ?)").bind(id, `${id}@example.com`, now - 10 * DAY).run();
}

async function seedRecentLedger(accountId: string, now: number, count: number) {
  const insert = h.db.prepare(
    "INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at, settled_at, feature, outcome) VALUES (?, 'p1', ?, 'anthropic', 'claude-sonnet-5-5', 1, 0, 100, ?, ?, ?, 'reply', 'ok')",
  );
  const batch = [];
  for (let i = 0; i < count; i++) {
    const state = i % 10 === 0 ? "released" : "settled";
    const created = now - 60_000 * (i + 1);
    batch.push(insert.bind(accountId, `recent-${i}`, state, created, created + 500));
  }
  await h.db.batch(batch);
}

describe("plan 554: ledger sweep uses ai_ledger_open with created_at bound", () => {
  it("EXPLAIN QUERY PLAN on sweep's DELETE uses ai_ledger_open with account_id, state and created_at<?", async () => {
    const now = Date.UTC(2026, 11, 25, 12, 0, 0);
    await seedAccount("acct_eqp", now);
    await seedRecentLedger("acct_eqp", now, 200);
    await h.db.prepare("ANALYZE").run();
    const { deleteSql } = await traceSweep("acct_eqp", now);
    expect(deleteSql).toBeDefined();
    const plan = await h.db.prepare(`EXPLAIN QUERY PLAN ${deleteSql}`).bind("acct_eqp", now - LEDGER_KEEP_MS).all<{ detail: string }>();
    const details = plan.results.map((r) => r.detail).join("\n");
    expect(details).toMatch(/SEARCH ai_ledger USING INDEX ai_ledger_open\b.*account_id=\?.*state=\?.*created_at<\?/);
  });

  it("reads O(1) rows when an account has 200 recent settled/released rows and none (or a few) are due to delete", async () => {
    const now = Date.UTC(2026, 11, 25, 12, 0, 0);
    await seedAccount("acct_scan", now);
    await seedRecentLedger("acct_scan", now, 200);

    // 0 due to delete: DELETE probes the index without scanning the 200 recent rows
    const zeroDue = await traceSweep("acct_scan", now);
    expect(zeroDue.deleteMeta).toBeDefined();
    expect(zeroDue.deleteMeta!.rows_read).toBeLessThan(15);
    expect(zeroDue.deleteMeta!.changes).toBe(0);

    // 5 due to delete alongside the 200 recent rows: reads only the 5 due rows plus index probes
    const insert = h.db.prepare(
      "INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at, settled_at, feature, outcome) VALUES (?, 'p1', ?, 'anthropic', 'claude-sonnet-5-5', 1, 0, 100, ?, ?, ?, 'reply', 'ok')",
    );
    const dueBatch = [];
    for (let i = 0; i < 5; i++) {
      const state = i % 2 === 0 ? "settled" : "released";
      const created = now - LEDGER_KEEP_MS - 60_000 * (i + 1);
      dueBatch.push(insert.bind("acct_scan", `due-${i}`, state, created, created + 500));
    }
    await h.db.batch(dueBatch);

    const fiveDue = await traceSweep("acct_scan", now);
    expect(fiveDue.deleteMeta).toBeDefined();
    expect(fiveDue.deleteMeta!.changes).toBe(5);
    expect(fiveDue.deleteMeta!.rows_read).toBeLessThan(30);
    const remaining = await h.db.prepare("SELECT COUNT(*) AS n FROM ai_ledger WHERE account_id = ?").bind("acct_scan").first<{ n: number }>();
    expect(remaining?.n).toBe(200);
  });

  it("deletes expired settled/released rows, preserves recent rows and just-settled lost attempts, and keeps ai_spend/ai_usage intact", async () => {
    const now = Date.UTC(2026, 11, 25, 12, 0, 0);
    const cut = now - LEDGER_KEEP_MS;
    await seedAccount("acct_correct", now);

    const ins = h.db.prepare(
      "INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at, settled_at, feature, outcome) VALUES (?, 'p1', ?, 'anthropic', 'claude-sonnet-5-5', 1, ?, ?, ?, ?, ?, 'reply', ?)",
    );
    await h.db.batch([
      // 1. created_at < cut and settled_at < cut -> MUST be deleted
      ins.bind("acct_correct", "old-settled", 0, 1000, "settled", cut - 10_000, cut - 5_000, "ok"),
      ins.bind("acct_correct", "old-released", 0, 0, "released", cut - 10_000, cut - 5_000, null),
      // 2. created_at < cut and settled_at IS NULL -> MUST be deleted
      ins.bind("acct_correct", "old-settled-null", 0, 2000, "settled", cut - 10_000, null, "ok"),
      ins.bind("acct_correct", "old-released-null", 0, 0, "released", cut - 10_000, null, null),
      // 3. lost attempts created > 24h ago, settled/released just now in this sweep -> MUST NOT be deleted (plan 305 Codex #3)
      ins.bind("acct_correct", "lost-dispatched", 3000, 0, "dispatched", cut - 60_000, null, null),
      ins.bind("acct_correct", "lost-reserved", 4000, 0, "reserved", cut - 60_000, null, null),
      // 4. created_at < cut, settled_at >= cut (previously settled lost attempt) -> MUST NOT be deleted
      ins.bind("acct_correct", "recently-settled-old", 0, 500, "settled", cut - 60_000, cut + 60_000, "lost"),
      // 5. independent strict-inequality boundaries (Codex review #3): neither (cut-1, cut) nor (cut, cut-1) is deleted at `now`,
      //    and both are deleted at `now + 1`; (cut, cut-1) also exercises backward clock skew
      ins.bind("acct_correct", "boundary-settled-at-cut", 0, 300, "settled", cut - 1, cut, "ok"),
      ins.bind("acct_correct", "boundary-created-at-cut-skew", 0, 400, "settled", cut, cut - 1, "ok"),
      ins.bind("acct_correct", "boundary-both-at-cut", 0, 700, "settled", cut, cut, "ok"),
      // 6. created_at > cut -> MUST NOT be deleted
      ins.bind("acct_correct", "recent-settled", 0, 800, "settled", cut + 10_000, cut + 11_000, "ok"),
      ins.bind("acct_correct", "recent-released", 0, 0, "released", cut + 10_000, cut + 11_000, null),
    ]);

    const { settled } = await traceSweep("acct_correct", now);
    expect(settled).toBe(2);

    const remainingAtNow = await h.db
      .prepare("SELECT request_id, state, settled_at FROM ai_ledger WHERE account_id = ? ORDER BY request_id")
      .bind("acct_correct")
      .all<{ request_id: string; state: string; settled_at: number | null }>();
    expect(remainingAtNow.results).toEqual([
      { request_id: "boundary-both-at-cut", state: "settled", settled_at: cut },
      { request_id: "boundary-created-at-cut-skew", state: "settled", settled_at: cut - 1 },
      { request_id: "boundary-settled-at-cut", state: "settled", settled_at: cut },
      { request_id: "lost-dispatched", state: "settled", settled_at: now },
      { request_id: "lost-reserved", state: "released", settled_at: now },
      { request_id: "recent-released", state: "released", settled_at: cut + 11_000 },
      { request_id: "recent-settled", state: "settled", settled_at: cut + 11_000 },
      { request_id: "recently-settled-old", state: "settled", settled_at: cut + 60_000 },
    ]);

    // 1 ms later, all three boundary rows are strictly below `cut + 1` and are deleted
    await traceSweep("acct_correct", now + 1);
    const remainingAtNextMs = await h.db
      .prepare("SELECT request_id FROM ai_ledger WHERE account_id = ? ORDER BY request_id")
      .bind("acct_correct")
      .all<{ request_id: string }>();
    expect(remainingAtNextMs.results.map((r) => r.request_id)).toEqual([
      "lost-dispatched",
      "lost-reserved",
      "recent-released",
      "recent-settled",
      "recently-settled-old",
    ]);

    const expectTotalsIntact = async () => {
      // ai_spend keeps all settled spend (1000 + 2000 + 3000 + 500 + 300 + 400 + 700 + 800 = 8700) and 0 in-flight
      const spend = await h.db.prepare("SELECT settled_micros, in_flight_micros FROM ai_spend WHERE account_id = ? AND period = 'p1'").bind("acct_correct").first<{ settled_micros: number; in_flight_micros: number }>();
      expect(spend).toEqual({ settled_micros: 8700, in_flight_micros: 0 });

      // ai_usage_users keeps all settled requests' cost (8700 across 8 settled rows)
      const usage = await h.db.prepare("SELECT SUM(requests) AS requests, SUM(cost_micros) AS cost FROM ai_usage_users WHERE account_id = ?").bind("acct_correct").first<{ requests: number; cost: number }>();
      expect(usage).toEqual({ requests: 8, cost: 8700 });
    };

    await expectTotalsIntact();

    // Once LEDGER_KEEP_MS has elapsed since recovery, freshly recovered lost attempts (and remaining recent rows) expire too
    await traceSweep("acct_correct", now + LEDGER_KEEP_MS + 1);
    const remainingAfterKeep = await h.db
      .prepare("SELECT request_id FROM ai_ledger WHERE account_id = ?")
      .bind("acct_correct")
      .all<{ request_id: string }>();
    expect(remainingAfterKeep.results).toEqual([]);

    await expectTotalsIntact();
  });
});
