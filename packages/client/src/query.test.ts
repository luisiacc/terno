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
    const { stop } = watchRpc(rpc, "threads.get", { threadId: 4 }, [threadsChanged([4]), "todayChanged"], (a) => seen.push(a));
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

  // plan 400, Astra's review 12: What matters' pull stays until its answer, and says a failure
  it("says when the answer a refresh asked for has come, or failed", async () => {
    const replies: ((v: unknown) => void)[] = [];
    let fail = false;
    const { server, rpc } = pair({
      "counts.get": () => {
        if (fail) throw new Error("down");
        return new Promise((r) => replies.push(r)) as never;
      },
    });
    const seen: Answer<"counts.get">[] = [];
    const watch = watchRpc(rpc, "counts.get", {}, ["counts"], (a) => seen.push(a));
    await settle();
    let got: boolean | null = null;
    void watch.refresh().then((ok) => (got = ok));
    await settle();
    replies[0]!({ inbox: 1 }); // asked before the refresh: not its answer
    await settle();
    expect(got).toBeNull();
    // an event's ask overtakes it: the newer answer is the refresh's
    server.emit("counts", {} as never);
    await settle();
    replies[2]!({ inbox: 3 });
    await settle();
    expect(got).toBe(true);
    expect(seen.at(-1)).toEqual({ data: { inbox: 3 }, error: null });
    fail = true;
    expect(await watch.refresh()).toBe(false);
    expect(seen.at(-1)).toEqual({ data: { inbox: 3 }, error: "down" });
    fail = false;
    const pending = watch.refresh();
    watch.stop();
    expect(await pending).toBe(false);
  });
});
