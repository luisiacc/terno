import { describe, expect, it } from "vitest";
import { checkForMail, joined, scopedJoin } from "./use-pull";

describe("pull to refresh (plan 400, Astra's review 12)", () => {
  it("a pull while one runs joins it; the next after it starts anew", async () => {
    const ends: ((ok: boolean) => void)[] = [];
    const job = joined(() => new Promise<boolean>((end) => ends.push(end)));
    const first = job();
    const second = job();
    expect(second).toBe(first);
    expect(ends).toHaveLength(1);
    ends[0]!(false);
    expect(await second).toBe(false);
    const third = job();
    expect(third).not.toBe(first);
    expect(ends).toHaveLength(2);
    ends[1]!(true);
    expect(await third).toBe(true);
  });
});

describe("plan 400, Astra's code review 2 and 5", () => {
  it("a pull in another scope is a run of its own; the same scope's joins", async () => {
    let runs = 0;
    const ends: ((v: boolean) => void)[] = [];
    const job = scopedJoin(() => {
      runs++;
      return new Promise<boolean>((r) => ends.push(r));
    });
    const a = job("search A");
    const again = job("search A");
    const b = job("search B");
    expect(runs).toBe(2);
    ends[0]!(false);
    ends[1]!(true);
    expect([await a, await again, await b]).toEqual([false, false, true]);
  });

  it("the check waits for its passes and fails when one did", async () => {
    const asked: unknown[] = [];
    const rpc = (answer: Promise<unknown>) => ({ call: (m: string, p: unknown) => (asked.push([m, p]), answer), on: () => () => {} }) as never;
    expect(await checkForMail(rpc(Promise.resolve({ ok: true, failed: 0 })))).toBe(true);
    expect(await checkForMail(rpc(Promise.resolve({ ok: true, failed: 1 })))).toBe(false);
    expect(await checkForMail(rpc(Promise.reject(new Error("gone"))))).toBe(false);
    expect(asked[0]).toEqual(["sync.now", { reason: "user", wait: true }]);
  });
});
