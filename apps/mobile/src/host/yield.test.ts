import { describe, expect, it } from "vitest";
import { hostYield } from "./yield";

describe("plan 376: the phone's macrotask", () => {
  it("is a task on React Native's scheduler, at normal priority, where there is one", async () => {
    const queued: [number, () => void][] = [];
    const yieldTo = hostYield({ nativeRuntimeScheduler: { unstable_NormalPriority: 3, unstable_scheduleCallback: (p, cb) => queued.push([p, cb]) } });
    let done = false;
    const waiting = yieldTo().then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    expect(queued.map(([p]) => p)).toEqual([3]);
    queued[0]![1]();
    await waiting;
    expect(done).toBe(true);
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
