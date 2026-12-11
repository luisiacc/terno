import { createMemoryTransportPair, RpcClient, RpcServer } from "@terno/core/rpc";
import { describe, expect, it } from "vitest";
import { threadsChanged, watchRpc, type Answer } from "./query";

function pair(handlers: ConstructorParameters<typeof RpcServer>[0]) {
  const server = new RpcServer(handlers);
  const [c, s] = createMemoryTransportPair();
  server.connect(s, { clientId: "t", origin: "renderer" });
  return { server, rpc: new RpcClient(c, { defaultTimeoutMs: 500 }) };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("watchRpc (plan 375)", () => {
  it("asks again on its events only, narrowed by payload, and stops", async () => {
    let asked = 0;
    const { server, rpc } = pair({ "threads.get": ({ threadId }) => ({ thread: { id: threadId, n: ++asked }, messages: [] }) as never });
    const seen: Answer<"threads.get">[] = [];
    const stop = watchRpc(rpc, "threads.get", { threadId: 4 }, [threadsChanged([4]), "todayChanged"], (a) => seen.push(a));
    await settle();
    server.emit("changed", { threadIds: [9], views: true });
    await settle();
    expect(asked).toBe(1);
    server.emit("changed", { threadIds: [9, 4], views: false });
    await settle();
    server.emit("changed", { threadIds: [], views: true });
    await settle();
    server.emit("todayChanged", {});
    await settle();
    expect(asked).toBe(4);
    stop();
    server.emit("todayChanged", {});
    await settle();
    expect(asked).toBe(4);
    expect(seen.map((a) => (a.data!.thread as unknown as { n: number }).n)).toEqual([1, 2, 3, 4]);
  });

  it("drops an answer a newer ask overtook, and keeps its own last answer beside a failure", async () => {
    const replies: ((v: unknown) => void)[] = [];
    let fail = false;
    const { server, rpc } = pair({
      "counts.get": () => {
        if (fail) throw new Error("down");
        return new Promise((r) => replies.push(r)) as never;
      },
    });
    const seen: Answer<"counts.get">[] = [];
    watchRpc(rpc, "counts.get", {}, ["counts"], (a) => seen.push(a));
    await settle();
    server.emit("counts", {} as never);
    await settle();
    replies[1]!({ inbox: 2 });
    await settle();
    replies[0]!({ inbox: 1 });
    await settle();
    expect(seen).toEqual([{ data: { inbox: 2 }, error: null }]);
    fail = true;
    server.emit("counts", {} as never);
    await settle();
    expect(seen.at(-1)).toEqual({ data: { inbox: 2 }, error: "down" });
  });
});
