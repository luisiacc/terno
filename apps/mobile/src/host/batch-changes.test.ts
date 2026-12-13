import { createMemoryTransportPair, type RpcMessage } from "@terno/core/rpc";
import { describe, expect, it } from "vitest";
import { threadsChanged } from "@terno/client/query";
import { batchChanges } from "./batch-changes";

/** Plan 425: the screens hear a download's changes gathered; live mail and everything else at once. */
function setup() {
  let clock = 1000;
  const timers = new Map<number, () => void>();
  let next = 1;
  const timer = { set: (run: () => void) => (timers.set(next, run), next++), clear: (h: unknown) => void timers.delete(h as number) };
  const [client, server] = createMemoryTransportPair();
  const screens = batchChanges(client, 250, timer, () => clock);
  const heard: RpcMessage[] = [];
  screens.onMessage((m) => heard.push(m));
  const changed = (p: object) => server.send({ v: 1, t: "evt", e: "changed", p });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const fire = () => {
    const run = [...timers.values()];
    timers.clear();
    for (const r of run) r();
  };
  return { heard, changed, server, tick, fire, timers, advance: (ms: number) => (clock += ms) };
}
const payloads = (heard: RpcMessage[]) => heard.filter((m) => m.t === "evt" && m.e === "changed").map((m) => (m as { p: unknown }).p);

describe("a download's changes, gathered for the phone's screens (plan 425)", () => {
  it("a download's: the first at once, the rest of the window as one: the union of their conversations, views if any", async () => {
    const s = setup();
    s.changed({ threadIds: [1], views: false, background: true });
    await s.tick();
    expect(payloads(s.heard)).toEqual([{ threadIds: [1], views: false }]);
    s.advance(10);
    s.changed({ threadIds: [2, 3], views: false, background: true });
    s.changed({ threadIds: [3, 4], views: true, background: true });
    await s.tick();
    expect(payloads(s.heard)).toHaveLength(1);
    expect(s.timers.size).toBe(1);
    s.advance(240);
    s.fire();
    expect(payloads(s.heard)[1]).toEqual({ threadIds: [2, 3, 4], views: true });
    // quiet past the window: the next comes at once, and no timer waits meanwhile
    expect(s.timers.size).toBe(0);
    s.advance(400);
    s.changed({ threadIds: [9], views: false, background: true });
    await s.tick();
    expect(payloads(s.heard)).toHaveLength(3);
  });

  it("live mail comes at once, with what was gathered", async () => {
    const s = setup();
    s.changed({ threadIds: [1], views: false, background: true });
    s.advance(5);
    s.changed({ threadIds: [2], views: false, background: true });
    s.advance(5);
    s.changed({ threadIds: [3], views: false, arrived: [3] });
    await s.tick();
    expect(payloads(s.heard)).toEqual([
      { threadIds: [1], views: false },
      { threadIds: [2, 3], views: false, arrived: [3] },
    ]);
    expect(s.timers.size).toBe(0);
  });

  it("the user's own act comes at once, with what was gathered (code review, 3)", async () => {
    const s = setup();
    s.changed({ threadIds: [1], views: false, background: true });
    s.advance(5);
    s.changed({ threadIds: [2], views: false, background: true });
    s.advance(5);
    s.changed({ threadIds: [7], views: false });
    await s.tick();
    expect(payloads(s.heard)).toEqual([
      { threadIds: [1], views: false },
      { threadIds: [2, 7], views: false },
    ]);
    expect(s.timers.size).toBe(0);
  });

  it("no conversation named still means every one, whichever order it came in (code review, 1)", async () => {
    for (const order of [[[], [5]], [[5], []]]) {
      const s = setup();
      s.changed({ threadIds: [1], views: false, background: true });
      s.advance(5);
      s.changed({ threadIds: order[0], views: true, background: true });
      s.changed({ threadIds: order[1], views: false, background: true });
      await s.tick();
      s.fire();
      const last = payloads(s.heard).at(-1) as { threadIds: number[] };
      expect(last.threadIds).toEqual([]);
      // a reader of conversation 9 hears it
      expect(threadsChanged([9]).when(last as never)).toBe(true);
    }
  });

  it("answers and other events pass at once and in order", async () => {
    const s = setup();
    s.changed({ threadIds: [1], views: false, background: true });
    s.changed({ threadIds: [2], views: false, background: true });
    s.server.send({ v: 1, t: "evt", e: "counts", p: { inboxUnread: 1 } });
    s.server.send({ v: 1, t: "res", id: 7, ok: true, r: 1 });
    await s.tick();
    expect(s.heard.map((m) => (m.t === "evt" ? m.e : m.t))).toEqual(["changed", "counts", "res"]);
  });
});
