import type { Bootstrap } from "@terno/core/rpc";
import { describe, expect, it } from "vitest";
import { liveBootstrap } from "./boot";
import type { RpcLike } from "./rpc";

function fake() {
  const asks: ((b: Bootstrap) => void)[] = [];
  const fails: ((e: Error) => void)[] = [];
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const rpc = {
    call: () =>
      new Promise((answer, fail) => {
        asks.push(answer as (b: Bootstrap) => void);
        fails.push(fail);
      }),
    on: (event: string, l: (v: unknown) => void) => {
      const set = listeners.get(event) ?? new Set();
      set.add(l);
      listeners.set(event, set);
      return () => set.delete(l);
    },
  } as unknown as RpcLike;
  return { rpc, asks, fails, emit: (event: string, v: unknown) => listeners.get(event)?.forEach((l) => l(v)) };
}
const settle = () => new Promise((r) => setTimeout(r, 0));
const boot = (n: number) => ({ accounts: [{ id: n }], categories: [], counts: { n } }) as unknown as Bootstrap;

describe("liveBootstrap (plan 377)", () => {
  it("follows the backend's events; one that came while it asked is laid over the answer, shown at once, and asked once more", async () => {
    const f = fake();
    const seen: Bootstrap[] = [];
    const live = liveBootstrap(f.rpc, (b) => seen.push(b));
    f.emit("counts", { n: 9 });
    f.asks[0]!(boot(1));
    await settle();
    // Astra's review, 5: shown at once, never held back by an event during the ask
    expect(seen.at(-1)).toMatchObject({ accounts: [{ id: 1 }], counts: { n: 9 } });
    expect(f.asks).toHaveLength(2);
    f.emit("counts", { n: 10 });
    f.asks[1]!(boot(2));
    await settle();
    // one more ask at most, never a chain
    expect(f.asks).toHaveLength(2);
    expect(seen.at(-1)).toMatchObject({ accounts: [{ id: 2 }], counts: { n: 10 } });
    f.emit("categories", [{ id: 5 }]);
    expect(seen.at(-1)).toMatchObject({ accounts: [{ id: 2 }], categories: [{ id: 5 }] });
    live.apply({ settings: { theme: "dark" } as never });
    expect(seen.at(-1)!.settings).toEqual({ theme: "dark" });
    live.stop();
    f.emit("counts", { n: 3 });
    expect(seen.at(-1)!.counts).toEqual({ n: 10 });
  });

  it("a failed first ask is tried again, then said, and retry asks again", async () => {
    const f = fake();
    const waits: (() => void)[] = [];
    const said: string[] = [];
    const seen: Bootstrap[] = [];
    const live = liveBootstrap(f.rpc, (b) => seen.push(b), (e) => said.push(e), (_ms, then) => (waits.push(then), () => {}));
    for (let i = 0; i < 3; i++) {
      f.fails[i]!(new Error("down"));
      await settle();
      waits[i]!();
    }
    f.fails[3]!(new Error("down"));
    await settle();
    expect(said).toEqual(["down"]);
    expect(f.asks).toHaveLength(4);
    live.retry();
    f.asks[4]!(boot(1));
    await settle();
    expect(seen).toHaveLength(1);
  });
});
