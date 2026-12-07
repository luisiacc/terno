/**
 * Plan 320's substrate review (A15, G9): the records sync's queue and its sign-out on IndexedDB's memory half, at 50,000
 * queued pushes and 50,000 mirror rows for one Terno account (and another's beside them). The oldest page of the queue
 * is a walk of about the page, never a sort of the account's backlog; a sign-out slice reads its keys off the index
 * without gathering the account's rows; a prune of waiting records walks about what it drops, never a sort of what waits.
 * Each is timed against the same step at a backlog of one page: they cost the same. G9's memory: what 200,000 thread
 * records keep in memory once their values are let go, against the whole rows the mirror used to keep.
 */
import { describe, expect, it } from "vitest";
import type { Ctx } from "./mail";
import { createMemDb } from "./schema";
import { ackSyncOutbox, clearSyncAccount, enqueueSyncOutbox, nextSyncOutbox, pruneSyncWaiting, putSyncRecords, SYNC_VALUES } from "./sync-records";

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const MULT = Number(env.PERF_BUDGET_MULTIPLIER ?? "1");
const NOW = Date.UTC(2026, 11, 7, 12);
const A = "acct-a";
const B = "acct-b";
const PAGE = 500;
const BIG = 50_000;
const hlc = (n: number) => `${String(NOW + n).padStart(15, "0")}:000000:inst_aaaaaaaa`;

function mailbox(n: number) {
  const db = createMemDb();
  const c = { db } as unknown as Ctx;
  db.tx(() => {
    for (const acct of [A, B]) {
      const count = acct === A ? n : 5_000;
      enqueueSyncOutbox(c, acct, Array.from({ length: count }, (_, i) => ({ kind: "setting", key: `k${i}`, hlc: hlc(i), payload: `{"v":${i}}` })), NOW);
      putSyncRecords(c, acct, Array.from({ length: count }, (_, i) => ({ kind: "setting", key: `k${i}`, hlc: hlc(i), deleted: false, value: `{"v":${i}}`, holds: "" })), NOW);
    }
  });
  return { db, c };
}

/** the median of `runs` timings of `step`, each on a fresh copy of what `setup` builds */
function median<S>(runs: number, setup: () => S, step: (s: S) => void): number {
  const ms: number[] = [];
  for (let i = 0; i < runs; i++) {
    const s = setup();
    const t = performance.now();
    step(s);
    ms.push(performance.now() - t);
  }
  return ms.sort((a, b) => a - b)[Math.floor(runs / 2)]!;
}

describe("records sync's queue and sign-out at 50k (IndexedDB's memory half)", () => {
  it("drains a 50k queue page by page, each page costing what a one-page queue's does", () => {
    const big = mailbox(BIG);
    const small = mailbox(PAGE);
    const page = (s: { c: Ctx; db: ReturnType<typeof createMemDb> }) => {
      const entries = nextSyncOutbox(s.c, A, PAGE);
      s.db.tx(() => ackSyncOutbox(s.c, A, entries));
      return entries;
    };
    // warm both, then time a page of each: the first after the queue's first page went (its gone ids walked once)
    page(big);
    page(small);
    const t = (s: typeof big) => median(9, () => s, (x) => void nextSyncOutbox(x.c, A, PAGE));
    const bigMs = t(big);
    const smallMs = Math.max(t(small), 0.05);
    process.stderr.write(`[idb] next page of ${PAGE}: ${bigMs.toFixed(3)} ms at ${BIG}, ${smallMs.toFixed(3)} ms at ${PAGE}\n`);
    expect(bigMs).toBeLessThan(Math.max(smallMs * 4, 1) * MULT);

    // the whole queue drains, oldest first, every row once; the other account's stays
    let seen = PAGE;
    let last = -1;
    for (;;) {
      const entries = page(big);
      if (!entries.length) break;
      const first = Number(entries[0]!.key.slice(1));
      expect(first).toBeGreaterThan(last);
      last = Number(entries[entries.length - 1]!.key.slice(1));
      seen += entries.length;
    }
    expect(seen).toBe(BIG);
    expect(nextSyncOutbox(big.c, B, 10).map((e) => e.key)).toEqual(Array.from({ length: 10 }, (_, i) => `k${i}`));
  });

  it("a sign-out slice at 50k costs what one at a page does, and the slices clear the account and only it", () => {
    const slice = (s: { c: Ctx; db: ReturnType<typeof createMemDb> }) => s.db.tx(() => clearSyncAccount(s.c, A, PAGE));
    const bigMs = median(5, () => mailbox(BIG), slice);
    const smallMs = median(5, () => mailbox(PAGE * 2), slice);
    process.stderr.write(`[idb] sign-out slice of ${PAGE}: ${bigMs.toFixed(3)} ms at ${BIG}, ${smallMs.toFixed(3)} ms at ${PAGE * 2}\n`);
    // the rows' own deletes are a little dearer in bigger index sets (about twice, measured); gathering the account's
    // rows for each slice was nine times
    expect(bigMs).toBeLessThan(smallMs * 4 * MULT);

    const s = mailbox(BIG);
    let slices = 0;
    while (slice(s).more) slices++;
    expect(slices).toBeLessThanOrEqual(BIG / PAGE);
    expect(s.db.table("sync_outbox").count("acct", A)).toBe(0);
    expect(s.db.table("sync_local").count("acct", A)).toBe(0);
    expect(s.db.table("sync_outbox").count("acct", B)).toBe(5_000);
    expect(s.db.table("sync_local").count("acct", B)).toBe(5_000);
    expect(nextSyncOutbox(s.c, A, PAGE)).toEqual([]);
  });

  it("a prune slice of waiting records at 50k costs what one at a page does, oldest first", () => {
    const DAY = 86_400_000;
    // thread records waiting for their mail, written over 60 days (the older half past 30), in key order as loading reads them
    const waiting = (n: number) => {
      const db = createMemDb();
      const c = { db } as unknown as Ctx;
      db.tx(() => putSyncRecords(c, A, [], NOW));
      for (let i = 0; i < n; i++) {
        const at = NOW - Math.floor((((i * 7919) % n) / n) * 60 * DAY);
        db.tx(() => putSyncRecords(c, A, [{ kind: "pin", key: `t${String(i).padStart(6, "0")}`, hlc: hlc(i), deleted: false, value: '{"on":true}', holds: "h", anchors: [`m${i}`, `n${i}`] }], at));
      }
      // the first walk sorts what came out of order (loading's one sort); the step timed is the next
      db.tx(() => pruneSyncWaiting(c, A, { now: NOW, limit: 1 }));
      return { db, c };
    };
    const slice = (s: { c: Ctx; db: ReturnType<typeof createMemDb> }) => s.db.tx(() => pruneSyncWaiting(s.c, A, { now: NOW, limit: PAGE }));
    const bigMs = median(5, () => waiting(BIG), slice);
    const smallMs = Math.max(median(5, () => waiting(PAGE * 2), slice), 0.05);
    process.stderr.write(`[idb] prune slice of ${PAGE} waiting: ${bigMs.toFixed(3)} ms at ${BIG}, ${smallMs.toFixed(3)} ms at ${PAGE * 2}\n`);
    expect(bigMs).toBeLessThan(Math.max(smallMs * 4, 1) * MULT);

    // every slice takes the oldest still waiting, and the old ones and those past the cap all go
    const s = waiting(5_000);
    const rows = () => new Map([...s.db.table("sync_local").rows.values()].map((r) => [r.stable_key as string, r.updated_at as number]));
    for (;;) {
      const before = rows();
      const r = s.db.tx(() => pruneSyncWaiting(s.c, A, { now: NOW, max: 1_000, limit: 300 }));
      const after = rows();
      const gone = [...before].filter(([k]) => !after.has(k)).map(([, at]) => at);
      // nothing that stayed is older than what went
      if (gone.length && after.size) expect(Math.min(...after.values())).toBeGreaterThanOrEqual(Math.max(...gone));
      if (!r.more) break;
    }
    const left = [...s.db.table("sync_local").rows.values()];
    expect(left).toHaveLength(1_000);
    expect(left.every((r) => (r.updated_at as number) >= NOW - 30 * DAY)).toBe(true);
    expect(s.db.table(SYNC_VALUES).size).toBe(1_000);
  });

  it("G9: 200,000 thread records keep only their slim rows in memory once their values are let go", () => {
    const gc = (globalThis as { gc?: () => void }).gc;
    const N = 200_000;
    const heap = () => {
      gc?.();
      return (globalThis as { process: { memoryUsage(): { heapUsed: number } } }).process.memoryUsage().heapUsed;
    };
    const base = heap();
    const db = createMemDb();
    const c = { db } as unknown as Ctx;
    for (let i = 0; i < N; i += 1_000) {
      db.tx(() =>
        putSyncRecords(
          c,
          A,
          Array.from({ length: 1_000 }, (_, j) => ({ kind: "threadCats", key: `gmail\u0000ana@example.com\u0001t:18c${(i + j).toString(16).padStart(13, "0")}`, hlc: hlc(i + j), deleted: false, value: JSON.stringify({ cats: ["5b1c2f9e-0a4d-4c55-9f1e-2d3b4c5d6e7f"], removed: [], made: "drag" }), holds: "gmail\u0000ana@example.com", threadId: null, anchors: Array.from({ length: 20 }, (_, k) => `18c${(i + j).toString(16)}${k.toString(16).padStart(8, "0")}`) })),
          NOW,
        ),
      );
    }
    db.takeCommit();
    db.confirm();
    const whole = heap() - base;
    const values = db.table(SYNC_VALUES);
    values.evict([...values.rows.keys()]);
    values.absent.clear();
    const slim = heap() - base;
    process.stderr.write(`[idb] ${N} thread records in memory: ${(whole / N).toFixed(0)} B each with their values and anchors (the old mirror), ${(slim / N).toFixed(0)} B slim${gc ? "" : " (no gc: rough)"}\n`);
    if (gc) expect(slim).toBeLessThan(whole / 2);
    expect(db.table("sync_local").size).toBe(N);
  });
});
