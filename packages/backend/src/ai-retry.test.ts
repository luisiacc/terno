import { AiError } from "@terno/ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MESSAGE_FIRST_MS, MESSAGE_LONGEST_MS, PROVIDER_FIRST_MS, PROVIDER_LONGEST_MS, ProviderWait, ReaderRetry } from "./ai-retry";

afterEach(() => vi.useRealTimers());

function setup() {
  vi.useFakeTimers();
  const clock = { now: 1_000_000 };
  const woken = { n: 0 };
  const host = { now: () => clock.now, wake: () => void woken.n++ };
  return { clock, woken, wait: new ProviderWait(host), retry: new ReaderRetry(host) };
}

const down = () => new AiError("down", "unavailable");
const slow = (retryAfterMs?: number) => new AiError("slow", "rate_limited", { retryAfterMs: retryAfterMs ?? null });

/** how long `held()` stays true from now (the clock put back after) */
function heldFor(held: () => boolean, clock: { now: number }): number {
  const start = clock.now;
  let lo = 0;
  let hi = 4 * 3_600_000;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    clock.now = start + mid;
    if (held()) lo = mid + 1;
    else hi = mid;
  }
  clock.now = start;
  return lo;
}

describe("plan 362: the provider's wait", () => {
  it("a minute, doubled with each hold in a row up to ten; an answer starts it over and ends the hold", () => {
    const { clock, wait } = setup();
    const lengths: number[] = [];
    for (let i = 0; i < 6; i++) {
      wait.hold(down());
      lengths.push(heldFor(() => wait.holding, clock));
    }
    expect(lengths).toEqual([PROVIDER_FIRST_MS, 2 * PROVIDER_FIRST_MS, 4 * PROVIDER_FIRST_MS, 8 * PROVIDER_FIRST_MS, PROVIDER_LONGEST_MS, PROVIDER_LONGEST_MS]);
    expect(wait.answered()).toBe(true);
    expect(wait.holding).toBe(false);
    expect(wait.answered()).toBe(false);
    wait.hold(down());
    expect(heldFor(() => wait.holding, clock)).toBe(PROVIDER_FIRST_MS);
  });

  it("a provider's longer Retry-After is kept, up to an hour; a shorter one never makes it sooner", () => {
    const { clock, wait } = setup();
    wait.hold(slow(30 * 60_000));
    expect(heldFor(() => wait.holding, clock)).toBe(30 * 60_000);
    wait.clear();
    wait.hold(slow(5 * 3_600_000));
    expect(heldFor(() => wait.holding, clock)).toBe(3_600_000);
    wait.clear();
    wait.hold(slow(5_000));
    expect(heldFor(() => wait.holding, clock)).toBe(PROVIDER_FIRST_MS);
  });

  it("one timer, re-armed and never doubled, which ends the hold and wakes the reader; clear leaves none", () => {
    const { clock, woken, wait } = setup();
    wait.hold(down());
    wait.hold(down());
    expect(vi.getTimerCount()).toBe(1);
    clock.now += 3 * PROVIDER_FIRST_MS;
    vi.advanceTimersByTime(3 * PROVIDER_FIRST_MS);
    expect(woken.n).toBe(1);
    expect(wait.armed).toBeNull();
    expect(wait.holding).toBe(false);
    // a later arming doesn't push back a sooner one
    wait.armIn(1_000);
    wait.armIn(60_000);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1_000);
    expect(woken.n).toBe(2);
    wait.armIn(5_000);
    wait.clear();
    expect(wait.armed).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("plan 362: a reader's passing failures", () => {
  it("one failure: the message waits on its own (a minute, doubling to ten) and the pass goes on; the provider doesn't wait", () => {
    const { clock, retry } = setup();
    expect(retry.failed(1, down(), "sender")).toBe("next");
    expect(retry.holding).toBe(false);
    expect(retry.waiting(1)).toEqual(expect.objectContaining({ holds: "sender" }));
    expect(retry.waiting(2)).toBeNull();
    const lengths: number[] = [];
    for (let i = 0; i < 7; i++) {
      // another message answered between: the provider works, so only this one waits
      retry.answered(99);
      expect(retry.failed(1, down())).toBe("next");
      lengths.push(heldFor(() => retry.waiting(1) !== null, clock));
    }
    expect(lengths).toEqual([2, 4, 8, 10, 10, 10, 10].map((m) => (m === 10 ? MESSAGE_LONGEST_MS : m * MESSAGE_FIRST_MS)));
  });

  it("the provider waits on a rate limit, on an answer with a Retry-After, and on two failures in a row; never with an answer between", () => {
    const { retry } = setup();
    expect(retry.failed(1, slow())).toBe("stop");
    expect(retry.holding).toBe(true);
    retry.clear();
    expect(retry.failed(1, new AiError("down", "unavailable", { retryAfterMs: 5_000 }))).toBe("stop");
    retry.clear();
    expect(retry.failed(1, down())).toBe("next");
    expect(retry.failed(2, new AiError("slow", "timeout"))).toBe("stop");
    expect(retry.holding).toBe(true);
    // the provider's fault, not theirs: neither waits on its own, so both go first when it's back
    expect([retry.waiting(1), retry.waiting(2)]).toEqual([null, null]);
    retry.clear();
    // the same message again with nothing between says nothing new: its own wait grows, the provider's doesn't start
    expect(retry.failed(1, down())).toBe("next");
    expect(retry.failed(1, down())).toBe("next");
    expect(retry.holding).toBe(false);
    retry.clear();
    expect(retry.failed(1, down())).toBe("next");
    retry.answered(3);
    expect(retry.failed(2, down())).toBe("next");
    // a pass that ended on it doesn't wipe it: the next pass's first failure is the second in a row
    retry.ended();
    expect(retry.failed(4, down())).toBe("stop");
  });

  it("an answer after an outage forgives every wait; an ordinary answer leaves the others waiting", () => {
    const { retry } = setup();
    retry.failed(1, down());
    expect(retry.answered(2)).toBe(false);
    expect(retry.waiting(1)).not.toBeNull();
    retry.failed(3, down());
    expect(retry.failed(4, slow())).toBe("stop");
    expect(retry.holding).toBe(true);
    // the one just before a rate limit is forgiven with it; the one an answer followed still waits
    expect(retry.waiting(3)).toBeNull();
    expect(retry.waiting(1)).not.toBeNull();
    expect(retry.answered(5)).toBe(true);
    expect(retry.holding).toBe(false);
    expect([1, 3, 4].map((id) => retry.waiting(id))).toEqual([null, null, null]);
  });

  it("a pass that ends with messages waiting comes back when the first may go; a hold's timer is the hold's", () => {
    const { clock, retry, woken } = setup();
    retry.failed(1, down());
    retry.ended();
    expect(retry.armed).not.toBeNull();
    clock.now += MESSAGE_FIRST_MS;
    vi.advanceTimersByTime(MESSAGE_FIRST_MS);
    expect(woken.n).toBe(1);
    retry.failed(1, slow(20 * 60_000));
    retry.ended();
    expect(vi.getTimerCount()).toBe(1);
    clock.now += 10 * 60_000;
    vi.advanceTimersByTime(10 * 60_000);
    expect(woken.n).toBe(1);
    retry.clear();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a message that left the queue another way is forgotten", () => {
    const { retry } = setup();
    retry.failed(1, down());
    retry.forget(1);
    expect(retry.waiting(1)).toBeNull();
  });
});
