import { describe, expect, it } from "vitest";
import { joined } from "./use-pull";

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
