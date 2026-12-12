/**
 * Plan 420: the first run after an update sends what the person decided in What matters before syncing (Done, Remove, Hand
 * to…), at 50k+ threads (LARGE_MAILBOX, SQLite): 5,000 closed rows within an act's lifetime, read in pages of 100 (each
 * page's message keys in one read), each made into a record at its own time, read again and written with the page's
 * cursor, a turn between pages (pages of 500 held the loop ~44 ms, 250 ~28 ms, 100 ~14 ms on 2026-12-11). No slice holds the event loop past the slicer's budget. Timed with `watchLoop` (busy time between
 * 1 ms ticks), the best of three runs (a busy machine's one stall isn't the upload's).
 *
 * Astra's review, 5: the next engine's sweep of the acts still waiting (here every one of the 5,000 unbound again, each
 * finding its row through What matters' matcher), in the slicer's slices, timed the same way.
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
import { ACT_KIND } from "./kinds/acts";
import { FakeShare } from "./testing/fake-share";
import { access, ACCOUNT, cleanup, shareKeys, yieldTurn } from "./testing/fixtures";
import { ShareTransport, TimeSync } from "./transport";

const MULT = Number(process.env.PERF_BUDGET_MULTIPLIER ?? "1");
/** a slice's budget, with room for the timer's grain */
const BUDGET_MS = BULK_SLICE.targetMs * 2 * MULT;
const NOW = Date.UTC(2026, 9, 22, 15, 30);
/** rows the person closed within the last 120 days: a heavy user's */
const DECIDED = 5_000;
const dir = mkdtempSync(join(tmpdir(), "terno-acts-perf-"));
afterAll(() => {
  cleanup();
  rmSync(dir, { recursive: true, force: true });
});

it("uploads 5,000 past decisions at 50k+ threads without holding the event loop past a slice's budget", async () => {
  const keys = await shareKeys();
  const stalls: number[] = [];
  const took: number[] = [];
  const sweeps: number[] = [];
  const swept: number[] = [];
  for (let run = 0; run < 3; run++) {
    const path = join(dir, `a${run}.db`);
    copyMailbox(LARGE_MAILBOX, path);
    const backend = new Backend({ dbPath: path, version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, demoAi: true, now: () => NOW, log: () => {} });
    await backend.store.ready;
    await backend.ready;
    try {
      const { store } = backend;
      const db = sqlDb(store as unknown as SqlMailStore);
      // one dated item on each of the newest 5,000 messages, closed by the person a minute apart (open ones are bounded: in rounds)
      const messages = db.all<{ id: number; thread_id: number }>("SELECT id, thread_id FROM messages WHERE is_sent = 0 ORDER BY id DESC LIMIT ?", DECIDED);
      await store.dated.marks.queueScan(messages.map((m) => m.id), NOW);
      let closed = 0;
      for (const [i, m] of messages.entries()) {
        const due = NOW + (1 + (i % 30)) * 86_400_000;
        const day = new Date(due).toISOString().slice(0, 10);
        await store.dated.finish({ messageId: m.id, threadId: m.thread_id, fromScan: true, rows: [{ kind: i % 3 ? "pay" : "respond", item: 0, text: `Pay bill ${i}`, quote: "due soon", dueDay: day, dueAt: due, timed: false, dated: true, actAt: due - 86_400_000 }], settled: [], now: NOW, model: "m", provider: "p", promptVersion: 1, clearGeneration: store.dated.clearGeneration() });
        if ((i + 1) % 500 && i + 1 < messages.length) continue;
        for (const r of db.all<{ id: number; revision: number }>("SELECT id, revision FROM dated_items WHERE state = 'open'")) {
          closed++;
          await store.dated.update(r.id, r.revision, { state: closed % 4 ? "done" : "dismissed", closedReason: "user", closedAt: NOW - closed * 60_000 });
        }
      }
      expect(closed).toBeGreaterThan(DECIDED * 0.9);

      const share = new FakeShare();
      share.now = () => NOW;
      share.epoch = 1;
      share.verifyKey = keys.verifyKey;
      const install = `inst_aaaaaaa${run}`;
      share.devices.set(install, { addedAt: NOW, seenAt: null });
      const time = new TimeSync();
      const acc = access(share, install);
      const accounts = db.all<{ kind: string; email: string }>("SELECT kind, email FROM accounts");
      const make = () => new RecordsEngine({ acct: ACCOUNT, installId: install, epoch: 1, keys, store: store.syncRecords, registry: backend.syncKinds, time, transport: async () => new ShareTransport(acc, time, () => {}, () => NOW), heldAccounts: async () => accounts, stopped: () => {}, now: () => NOW, yieldTurn, log: () => {} });
      const engine = make();
      const records = vi.spyOn(backend.devices, "records").mockReturnValue(engine);
      // the other ungated kinds' first upload went before (not this gate's): only the past acts' is timed here
      const others = backend.syncKinds.ungated().filter((a) => a.kind !== ACT_KIND && a.localValues);
      await store.syncRecords.state.set(ACCOUNT, others.map((a) => ({ k: `uploaded:${a.kind}`, v: "1" })));
      // the pull, then the upload (its push left for later: the pages' slices are what's timed)
      const push = vi.spyOn(engine, "push").mockResolvedValue(undefined as never);
      const loop = watchLoop(BUDGET_MS);
      const t = performance.now();
      await engine.pull();
      took.push(performance.now() - t);
      stalls.push(loop.stop().stall);
      push.mockRestore();
      engine.stop();
      const bound = () => db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sync_local WHERE kind = ? AND thread_id IS NOT NULL", ACT_KIND)!.n;
      expect(bound()).toBe(closed);

      // every act waiting again (as a phone's are, before its readers wrote the rows): the next engine's sweep lands them
      db.run("UPDATE sync_local SET thread_id = NULL WHERE kind = ?", ACT_KIND);
      const next = make();
      records.mockReturnValue(next);
      const push2 = vi.spyOn(next, "push").mockResolvedValue(undefined as never);
      const loop2 = watchLoop(BUDGET_MS);
      const t2 = performance.now();
      await next.pull();
      swept.push(performance.now() - t2);
      sweeps.push(loop2.stop().stall);
      push2.mockRestore();
      next.stop();
      expect(bound()).toBe(closed);
    } finally {
      vi.restoreAllMocks();
      await backend.stop();
    }
  }
  process.stderr.write(`[sync] the past acts' upload of ${DECIDED} decisions at 50k+ threads: ${took.map((s) => s.toFixed(0)).join(", ")} ms; longest stall ${stalls.map((s) => s.toFixed(1)).join(", ")} ms\n`);
  process.stderr.write(`[sync] the next start's sweep of them all waiting: ${swept.map((s) => s.toFixed(0)).join(", ")} ms; longest stall ${sweeps.map((s) => s.toFixed(1)).join(", ")} ms\n`);
  expect(Math.min(...stalls)).toBeLessThan(BUDGET_MS);
  expect(Math.min(...sweeps)).toBeLessThan(BUDGET_MS);
}, 900_000);
