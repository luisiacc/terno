import { describe, expect, it } from "vitest";
import { actHold } from "./act-hold";

const deferred = () => {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
};
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("the reader's toolbar holds while an act runs (plan 400, Astra's review, 14)", () => {
  it("is held from the act's start until its work settles, said once each way", async () => {
    const heard: boolean[] = [];
    const hold = actHold((h) => heard.push(h));
    expect(hold.held()).toBe(false);
    const work = deferred();
    hold.run(work.promise);
    expect(hold.held()).toBe(true);
    work.resolve();
    await flush();
    expect(hold.held()).toBe(false);
    expect(heard).toEqual([true, false]);
  });

  it("a failed act lets go too (the conversation stays, its toolbar works again)", async () => {
    const hold = actHold(() => {});
    const work = deferred();
    hold.run(work.promise);
    work.reject(new Error("offline"));
    await flush();
    expect(hold.held()).toBe(false);
  });

  it("two acts at once: held until both are done", async () => {
    const heard: boolean[] = [];
    const hold = actHold((h) => heard.push(h));
    const a = deferred();
    const b = deferred();
    hold.run(a.promise);
    hold.run(b.promise);
    a.resolve();
    await flush();
    expect(hold.held()).toBe(true);
    b.resolve();
    await flush();
    expect(hold.held()).toBe(false);
    expect(heard).toEqual([true, false]);
  });
});
