import { describe, expect, it } from "vitest";
import { BURST_MS, hostYield } from "./yield";

function scheduler() {
  const queued: [number, () => void][] = [];
  return { queued, nativeRuntimeScheduler: { unstable_LowPriority: 4, unstable_scheduleCallback: (p: number, cb: () => void) => void queued.push([p, cb]) } };
}

describe("plan 376: the phone's macrotask", () => {
  it("is a task on React Native's scheduler, at low priority (behind input and rendering), where there is one", async () => {
    const s = scheduler();
    const yieldTo = hostYield(s, () => 0);
    let done = false;
    const waiting = yieldTo().then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    expect(s.queued.map(([p]) => p)).toEqual([4]);
    s.queued[0]![1]();
    await waiting;
    expect(done).toBe(true);
  });

  it("Astra's review of step 3 (9): after 100 ms of slices without a break, one yield is a timer's, then the scheduler's again", async () => {
    const s = scheduler();
    let clock = 0;
    const yieldTo = hostYield(s, () => clock);
    const kinds: string[] = [];
    for (let i = 0; i < 16; i++) {
      const before = s.queued.length;
      const waiting = yieldTo();
      if (s.queued.length > before) {
        kinds.push("task");
        s.queued.at(-1)![1]();
      } else kinds.push("timer");
      await waiting;
      clock += 8; // a slice
    }
    expect(kinds.filter((k) => k === "timer")).toHaveLength(Math.floor((16 * 8) / BURST_MS));
    expect(kinds.indexOf("timer")).toBe(Math.ceil(BURST_MS / 8));
    // a pause starts a new burst
    clock += 1000;
    const before = s.queued.length;
    void yieldTo();
    expect(s.queued.length).toBe(before + 1);
  });

  it("is a timer elsewhere, never a microtask", async () => {
    let done = false;
    const waiting = hostYield({})().then(() => (done = true));
    await Promise.resolve();
    await Promise.resolve();
    expect(done).toBe(false);
    await waiting;
  });
});
