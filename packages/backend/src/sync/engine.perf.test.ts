import { monitorEventLoopDelay } from "node:perf_hooks";
import { afterEach, expect, it } from "vitest";
import { BULK_SLICE } from "../slicer";
import { FakeShare } from "./testing/fake-share";
import { ACCOUNT, cleanup, engineOn, memoryKind, shareKeys } from "./testing/fixtures";

afterEach(cleanup);

/**
 * Plan 320 §5.2a, §11: a pulled page of 1,000 records (the most a pull answers) is opened, checked and applied in slices
 * the slicer sizes, and its page written in one transaction, without holding the backend's event loop much past a
 * slice's budget at any moment.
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

  const worst: number[] = [];
  for (let run = 0; run < 3; run++) {
    const pin = memoryKind("pin", null);
    const B = await engineOn(share, { install: `inst_bbbbbbb${run}`, keys, kinds: [pin.adapter] });
    await B.engine.load();
    const delay = monitorEventLoopDelay({ resolution: 1 });
    delay.enable();
    await B.engine.pull();
    delay.disable();
    expect(pin.table.size).toBe(1_000);
    worst.push(delay.max / 1e6);
  }
  // the best of three runs (a busy machine's one stall isn't the engine's); a slice's budget, with room for the timer's grain
  expect(Math.min(...worst)).toBeLessThan(BULK_SLICE.targetMs * 2);
});
