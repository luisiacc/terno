import type { Bootstrap } from "@terno/core/rpc";
import { describe, expect, it } from "vitest";
import { liveBootstrap } from "./boot";
import type { RpcLike } from "./rpc";

function fake() {
  const asks: ((b: Bootstrap) => void)[] = [];
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const rpc = {
    call: () => new Promise((answer) => asks.push(answer as (b: Bootstrap) => void)),
    on: (event: string, l: (v: unknown) => void) => {
      const set = listeners.get(event) ?? new Set();
      set.add(l);
      listeners.set(event, set);
      return () => set.delete(l);
    },
  } as unknown as RpcLike;
  return { rpc, asks, emit: (event: string, v: unknown) => listeners.get(event)?.forEach((l) => l(v)) };
}
const settle = () => new Promise((r) => setTimeout(r, 0));
const boot = (n: number) => ({ accounts: [{ id: n }], categories: [], counts: { n } }) as unknown as Bootstrap;

describe("liveBootstrap (plan 377)", () => {
  it("follows the backend's events, and asks again when one came while it asked", async () => {
    const f = fake();
    const seen: Bootstrap[] = [];
    const live = liveBootstrap(f.rpc, (b) => seen.push(b));
    f.emit("counts", { n: 9 });
    f.asks[0]!(boot(1));
    await settle();
    expect(seen).toHaveLength(0);
    f.asks[1]!(boot(2));
    await settle();
    expect(seen.at(-1)!.accounts).toEqual([{ id: 2 }]);
    f.emit("categories", [{ id: 5 }]);
    expect(seen.at(-1)).toMatchObject({ accounts: [{ id: 2 }], categories: [{ id: 5 }] });
    live.stop();
    f.emit("counts", { n: 3 });
    expect(seen).toHaveLength(2);
  });
});
