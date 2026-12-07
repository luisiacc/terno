/**
 * Plan 320 §5.2a's gate: a pulled page of 1,000 thread records applied at 50k+ threads (LARGE_MAILBOX, SQLite) within the
 * slicer's budget per slice. Each record is found through its anchors (the existing indexes), folded with the thread's
 * other records and put on through the UI's command in remote mode; a fifth of them name mail this Mac doesn't have and
 * wait. Timed with `watchLoop` (busy time between 1 ms ticks), the best of three pulls (a busy machine's one stall isn't
 * the engine's). Ingest itself is unchanged: its hook runs after the commit, and nothing at all while this Mac doesn't sync.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sqlDb, type SqlMailStore } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { afterAll, expect, it, vi } from "vitest";
import { copyMailbox, LARGE_MAILBOX } from "../../../db/src/test/perf-mailbox";
import { watchLoop } from "../../../db/src/test/timing";
import { Backend, plaintextCipher } from "../backend";
import { BULK_SLICE } from "../slicer";
import { RecordsEngine } from "./engine";
import { REMINDER_KIND } from "./kinds/threads";
import { FakeShare } from "./testing/fake-share";
import { access, ACCOUNT, cleanup, engineOn, memoryKind, shareKeys, yieldTurn } from "./testing/fixtures";
import { recordKey } from "./threads";
import { TimeSync, ShareTransport } from "./transport";

const MULT = Number(process.env.PERF_BUDGET_MULTIPLIER ?? "1");
/** a slice's budget, with room for the timer's grain */
const BUDGET_MS = BULK_SLICE.targetMs * 2 * MULT;
const NOW = Date.UTC(2026, 9, 22, 15, 30);
const PAGE = 1_000;
const WAITING = 200;
const dir = mkdtempSync(join(tmpdir(), "terno-threads-perf-"));
afterAll(() => {
  cleanup();
  rmSync(dir, { recursive: true, force: true });
});

it("applies a page of 1,000 thread records at 50k+ threads without holding the event loop past a slice's budget", async () => {
  const keys = await shareKeys();
  const stalls: number[] = [];
  const took: number[] = [];
  for (let run = 0; run < 3; run++) {
    const share = new FakeShare();
    share.now = () => NOW;
    const path = join(dir, `b${run}.db`);
    copyMailbox(LARGE_MAILBOX, path);
    const backend = new Backend({ dbPath: path, version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, demoAi: true, now: () => NOW, log: () => {} });
    await backend.store.ready;
    await backend.ready;
    try {
      const threads = sqlDb(backend.store as unknown as SqlMailStore).all<{ id: number }>("SELECT id FROM threads ORDER BY id LIMIT ? OFFSET 5000", PAGE - WAITING).map((r) => r.id);
      // the writer: another Mac, its records named as this one names the same threads (and some it doesn't have)
      const writer = await engineOn(share, { install: `inst_aaaaaaa${run}`, keys, kinds: [memoryKind(REMINDER_KIND, null).adapter], now: () => NOW });
      await writer.engine.load();
      const changes = [];
      let account = null;
      for (const [i, id] of threads.entries()) {
        const ref = (await backend.threadSync.threadRef(id))!;
        account = ref.account;
        changes.push(await writer.engine.change(REMINDER_KIND, ref.keys[0]!, { value: { due: NOW + i, kind: "always", set: NOW } }, { holds: ref.account, anchors: ref.anchors }));
      }
      for (let i = 0; i < WAITING; i++) changes.push(await writer.engine.change(REMINDER_KIND, recordKey(account!, `m:absent-${i}@perf.test`), { value: { due: NOW, kind: "always", set: NOW } }, { holds: account!, anchors: [`absent-${i}@perf.test`] }));
      await writer.store.syncRecords.writeLocal({ acct: ACCOUNT, mirror: changes.flatMap((c) => c!.mirror!), outbox: changes.flatMap((c) => c!.outbox!), now: NOW });
      await writer.engine.push();
      // this Mac's engine, as Devices runs it
      share.devices.set(`inst_bbbbbbb${run}`, { addedAt: NOW, seenAt: null });
      const time = new TimeSync();
      const acc = access(share, `inst_bbbbbbb${run}`);
      const engine = new RecordsEngine({
        acct: ACCOUNT,
        installId: `inst_bbbbbbb${run}`,
        epoch: share.epoch,
        keys,
        store: backend.store.syncRecords,
        registry: backend.syncKinds,
        time,
        transport: async () => new ShareTransport(acc, time, () => {}),
        heldAccounts: async () => (await backend.store.accounts.list()).map((a) => ({ kind: a.kind, email: a.email })),
        stopped: () => {},
        now: () => NOW,
        yieldTurn,
        log: () => {},
      });
      vi.spyOn(backend.devices, "records").mockReturnValue(engine);
      await engine.load();
      const loop = watchLoop(BUDGET_MS);
      const t = performance.now();
      await engine.pull();
      took.push(performance.now() - t);
      stalls.push(loop.stop().stall);
      engine.stop();
      // past REMINDERS_MAX nothing more is set; the rest wait for their mail
      expect((await backend.store.reminders.list()).length).toBe(PAGE - WAITING);
      expect((await backend.store.syncRecords.listByKind(ACCOUNT, REMINDER_KIND, null, 2 * PAGE)).filter((r) => r.threadId === null).length).toBeGreaterThanOrEqual(WAITING);
    } finally {
      vi.restoreAllMocks();
      await backend.stop();
    }
  }
  process.stderr.write(`[sync] a page of ${PAGE} thread records at 50k+ threads: ${took.map((s) => s.toFixed(0)).join(", ")} ms; longest stall ${stalls.map((s) => s.toFixed(1)).join(", ")} ms\n`);
  expect(Math.min(...stalls)).toBeLessThan(BUDGET_MS);
}, 900_000);
