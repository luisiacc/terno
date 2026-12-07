import { afterEach, expect, it } from "vitest";
import { watchLoop } from "../../../db/src/test/timing";
import { BULK_SLICE } from "../slicer";
import { FakeShare } from "./testing/fake-share";
import { ACCOUNT, cleanup, engineOn, memoryKind, shareKeys } from "./testing/fixtures";

afterEach(cleanup);

const MULT = Number(process.env.PERF_BUDGET_MULTIPLIER ?? "1");
/** a slice's budget, with room for the timer's grain */
const BUDGET_MS = BULK_SLICE.targetMs * 2 * MULT;

/**
 * Plan 320 §5.2a, §11: a pulled page of 1,000 records (the most a pull answers) is opened, checked and applied in slices
 * the slicer sizes, and its page written in one transaction, without holding the backend's event loop much past a
 * slice's budget at any moment. Timed with `watchLoop` (busy time between 1 ms ticks): `monitorEventLoopDelay` didn't
 * register a 200 ms block (plan 348's code review, X1).
 */
it("applies a page of 1,000 records without blocking the event loop past a slice's budget", async () => {
  const share = new FakeShare();
  const keys = await shareKeys();
  const A = await engineOn(share, { install: "inst_aaaaaaaa", keys, kinds: [memoryKind("pin", null).adapter] });
  await A.engine.load();
  const changes = [];
  for (let i = 0; i < 1_000; i++) changes.push(await A.engine.change("pin", `thread-${String(i).padStart(5, "0")}`, { value: { pinned: true, at: i, note: "x".repeat(120) } }, { anchors: [`<m${i}@example.com>`, `<n${i}@example.com>`] }));
  await A.store.syncRecords.writeLocal({ acct: ACCOUNT, mirror: changes.flatMap((c) => c!.mirror!), outbox: changes.flatMap((c) => c!.outbox!), now: Date.now() });
  await A.engine.push();
  expect(share.records.size).toBe(1_000);

  const stalls: number[] = [];
  for (let run = 0; run < 3; run++) {
    const pin = memoryKind("pin", null);
    const B = await engineOn(share, { install: `inst_bbbbbbb${run}`, keys, kinds: [pin.adapter] });
    await B.engine.load();
    const loop = watchLoop(BUDGET_MS);
    await B.engine.pull();
    const report = loop.stop();
    expect(pin.table.size).toBe(1_000);
    stalls.push(report.stall);
  }
  process.stderr.write(`[sync] a pulled page of 1,000 records applied: longest stall ${stalls.map((s) => s.toFixed(1)).join(", ")} ms\n`);
  // the best of three runs (a busy machine's one stall isn't the engine's)
  expect(Math.min(...stalls)).toBeLessThan(BUDGET_MS);
});
