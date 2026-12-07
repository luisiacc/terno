/**
 * Plan 321's code review (A10, G10): a category arriving after 200,000 thread records named it refolds the threads that
 * wait for it within the slicer's budget per slice, at 50k+ threads (LARGE_MAILBOX, SQLite). The worst case: a restart
 * forgot which threads wait, so they're found by walking every filing record (pages of 500, a turn between), then each
 * folds newest first (a read, and a write when it changed). Timed with `watchLoop` (busy time between 1 ms ticks), the best
 * of three runs (a busy machine's one stall isn't the refold's).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sqlDb, type SqlMailStore } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import type { SyncMirrorWrite } from "@terno/store";
import { afterAll, expect, it, vi } from "vitest";
import { copyMailbox, LARGE_MAILBOX } from "../../../db/src/test/perf-mailbox";
import { watchLoop } from "../../../db/src/test/timing";
import { Backend, plaintextCipher } from "../backend";
import { BULK_SLICE } from "../slicer";
import { RecordsEngine } from "./engine";
import { THREAD_CATS_KIND } from "./kinds/filings";
import { FakeShare } from "./testing/fake-share";
import { access, ACCOUNT, cleanup, shareKeys, yieldTurn } from "./testing/fixtures";
import { recordKey } from "./threads";
import { ShareTransport, TimeSync } from "./transport";

const MULT = Number(process.env.PERF_BUDGET_MULTIPLIER ?? "1");
/** a slice's budget, with room for the timer's grain */
const BUDGET_MS = BULK_SLICE.targetMs * 2 * MULT;
const NOW = Date.UTC(2026, 9, 22, 15, 30);
const RECORDS = 200_000;
/** threads here whose newest record names the category that arrives */
const NAMING = 2_000;
const dir = mkdtempSync(join(tmpdir(), "terno-filings-perf-"));
afterAll(() => {
  cleanup();
  rmSync(dir, { recursive: true, force: true });
});

it("refolds the threads waiting for a category among 200,000 filing records without holding the event loop past a slice's budget", async () => {
  const keys = await shareKeys();
  const stalls: number[] = [];
  const took: number[] = [];
  for (let run = 0; run < 3; run++) {
    const path = join(dir, `f${run}.db`);
    copyMailbox(LARGE_MAILBOX, path);
    const backend = new Backend({ dbPath: path, version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, demoAi: true, now: () => NOW, log: () => {} });
    await backend.store.ready;
    await backend.ready;
    try {
      const share = new FakeShare();
      share.now = () => NOW;
      share.epoch = 1;
      share.verifyKey = keys.verifyKey;
      share.devices.set(`inst_bbbbbbb${run}`, { addedAt: NOW, seenAt: null });
      const time = new TimeSync();
      const acc = access(share, `inst_bbbbbbb${run}`);
      const engine = new RecordsEngine({ acct: ACCOUNT, installId: `inst_bbbbbbb${run}`, epoch: 1, keys, store: backend.store.syncRecords, registry: backend.syncKinds, time, transport: async () => new ShareTransport(acc, time, () => {}), heldAccounts: async () => [], stopped: () => {}, now: () => NOW, yieldTurn, log: () => {} });
      vi.spyOn(backend.devices, "records").mockReturnValue(engine);
      const db = sqlDb(backend.store as unknown as SqlMailStore);
      const account = db.get<{ kind: string; email: string }>("SELECT kind, email FROM accounts ORDER BY id LIMIT 1")!;
      const threads = db.all<{ id: number }>("SELECT id FROM threads ORDER BY id LIMIT 50000").map((r) => r.id);
      const missing = crypto.randomUUID();
      const other = (await backend.store.categories.create("Other", "cyan")).syncId!;
      // the person's filings from another Mac: one in 25 here names the missing category; the rest wait for their mail
      const holds = `${account.kind}\u0000${account.email}`;
      for (let i = 0; i < RECORDS; i += 5_000) {
        const batch: SyncMirrorWrite[] = [];
        for (let j = i; j < Math.min(RECORDS, i + 5_000); j++) {
          const threadId = j < threads.length ? threads[j]! : null;
          const names = threadId !== null && j % 25 === 0 && j / 25 < NAMING ? missing : other;
          batch.push({ kind: THREAD_CATS_KIND, key: recordKey(account, `t:perf-${j}`), hlc: `${NOW.toString(36).padStart(10, "0")}.0000.i1`, deleted: false, value: JSON.stringify({ cats: [names], removed: [], made: "user", at: NOW }), holds, threadId, anchors: threadId === null ? [`perf-${j}@absent.test`] : null });
        }
        await backend.store.syncRecords.put(ACCOUNT, batch, NOW);
      }
      // a restart forgot the threads: only the category's id was kept
      await backend.store.syncRecords.state.set(ACCOUNT, [{ k: "filings:waitingCats", v: JSON.stringify([missing]) }]);
      await backend.store.categories.create("Missing", "rose", { syncId: missing });
      const loop = watchLoop(BUDGET_MS);
      const t = performance.now();
      await backend.filings.categoryArrived(missing);
      took.push(performance.now() - t);
      stalls.push(loop.stop().stall);
      engine.stop();
      const filed = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM thread_categories WHERE category_id = (SELECT id FROM categories WHERE sync_id = ?)", missing)!.n;
      expect(filed).toBe(NAMING);
    } finally {
      vi.restoreAllMocks();
      await backend.stop();
    }
  }
  process.stderr.write(`[sync] a category's refold among ${RECORDS} filing records at 50k+ threads: ${took.map((s) => s.toFixed(0)).join(", ")} ms; longest stall ${stalls.map((s) => s.toFixed(1)).join(", ")} ms\n`);
  expect(Math.min(...stalls)).toBeLessThan(BUDGET_MS);
}, 900_000);
