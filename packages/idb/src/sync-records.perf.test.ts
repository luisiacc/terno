/**
 * Plan 320's substrate review (A15, G9): the records sync's queue and its sign-out on IndexedDB's memory half, at 50,000
 * queued pushes and 50,000 mirror rows for one Terno account (and another's beside them). The oldest page of the queue
 * is a walk of about the page, never a sort of the account's backlog; a sign-out slice reads its keys off the index
 * without gathering the account's rows. Each is timed against the same step at a backlog of one page: they cost the same.
 */
import { describe, expect, it } from "vitest";
import type { Ctx } from "./mail";
import { createMemDb } from "./schema";
import { ackSyncOutbox, clearSyncAccount, enqueueSyncOutbox, nextSyncOutbox, putSyncRecords } from "./sync-records";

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
});
