import { afterEach, describe, expect, it, vi } from "vitest";
import { ItemPublication } from "./item-publication";
import { PULL_BEFORE_MS } from "./sync/engine";

function hold() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

afterEach(() => vi.useRealTimers());

describe("publishing a reading with waiting decisions (plan 488)", () => {
  it("retries an overlapping read, releases it on failure and only lands a successful commit", async () => {
    const first = hold();
    const extracted = vi.fn(async () => {});
    const items = new ItemPublication({ syncing: () => true, catchingUp: () => null, extracted });
    const signal = new AbortController().signal;
    const snapshot = vi.fn(async () => "settled").mockImplementationOnce(async () => { await first.promise; return "provisional"; });
    const read = items.read(snapshot);
    await items.finish(1, [{}], signal, async () => "written");
    await items.finish(2, [{}], signal, async () => "moved");
    await items.finish(3, [], signal, async () => "written");
    await expect(items.finish(4, [{}], signal, async () => { throw new Error("failed"); })).rejects.toThrow("failed");
    first.release();
    expect(await read).toBe("settled");
    expect(snapshot).toHaveBeenCalledTimes(2);
    expect(extracted.mock.calls).toEqual([[[1]]]);
  });

  it("shares one bounded wait for a stalled pull across a backlog, leaving existing rows readable", async () => {
    vi.useFakeTimers();
    const pull = hold();
    const items = new ItemPublication({ syncing: () => true, catchingUp: () => pull.promise, extracted: async () => {} });
    const write = vi.fn(async () => "written");
    const signal = new AbortController().signal;
    const a = items.finish(1, [{}], signal, write);
    const b = items.finish(2, [{}], signal, write);
    expect(await items.read(async () => "old")).toBe("old");
    expect(write).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(PULL_BEFORE_MS);
    await Promise.all([a, b]);
    await items.finish(3, [{}], signal, write);
    expect(write).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
    pull.release();
  });

  it("picks up the engine from a deferred start and checks cancellation again before committing", async () => {
    const start = hold();
    let paired = false;
    const extracted = vi.fn(async () => {});
    const items = new ItemPublication({ syncing: () => paired, catchingUp: () => start.promise, extracted });
    const write = vi.fn(async () => "written");
    const stop = new AbortController();
    const cancelled = items.finish(1, [{}], stop.signal, write);
    const ready = items.finish(2, [{}], new AbortController().signal, write);
    stop.abort();
    paired = true;
    start.release();
    await expect(cancelled).rejects.toMatchObject({ kind: "cancelled" });
    await ready;
    expect(write).toHaveBeenCalledTimes(1);
    expect(extracted.mock.calls).toEqual([[[2]]]);
  });
});
