// @vitest-environment jsdom
import type { ThreadSummary } from "@terno/core";
import { RPC_VERSION, type Events, type RpcMessage } from "@terno/core/rpc";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.hoisted(() => {
  (globalThis as Record<string, unknown>).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
});

const { client, connectBackend } = await import("./connection");
const { refreshList } = await import("~/state/list");

const row = (id: number) => ({ id, lastDate: 1e9 - id }) as unknown as ThreadSummary;
/** the backend's end of a port main hands over: answers the list, counts how often it's asked */
let ports: { lists: number; changed(p: Events["changed"]): void; crash(): void }[] = [];
let heard: Events["changed"][] = [];

function handPort() {
  let crash = () => {};
  const port = {
    lists: 0,
    onmessage: null as ((e: { data: RpcMessage }) => void) | null,
    addEventListener: (type: string, run: () => void) => void (type === "close" && (crash = run)),
    start() {},
    close() {},
    postMessage(m: RpcMessage) {
      if (m.t !== "req") return;
      if (m.m === "threads.list") port.lists++;
      queueMicrotask(() => port.onmessage?.({ data: { v: RPC_VERSION, t: "res", id: m.id, ok: true, r: { items: [row(1), row(2)], nextCursor: null } } }));
    },
    changed: (p: Events["changed"]) => port.onmessage?.({ data: { v: RPC_VERSION, t: "evt", e: "changed", p } }),
    crash: () => crash(),
  };
  ports.push(port);
  window.dispatchEvent(Object.assign(new Event("message"), { source: window, data: "terno:backend-port", ports: [port] }));
}

let off = () => {};
beforeEach(async () => {
  vi.useFakeTimers();
  ports = [];
  heard = [];
  (window as { ternoDesktop?: unknown }).ternoDesktop = {};
  // main: a port each time the page asks for one
  vi.spyOn(window, "postMessage").mockImplementation(((m: unknown) => void (m === "terno:request-port" && queueMicrotask(handPort))) as typeof window.postMessage);
  await connectBackend();
  // as boot listens: the list again, once a frame
  let queued = false;
  off = client.on("changed", (e) => {
    heard.push(e);
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      refreshList(false, { arrived: e.arrived });
    });
  });
});
afterEach(() => {
  off();
  client.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (window as { ternoDesktop?: unknown }).ternoDesktop;
});

/** `n` bodies of a download, one conversation each, `gap` ms apart */
async function bodies(port: (typeof ports)[number], n: number, gap: number, from = 1) {
  for (let i = 0; i < n; i++) {
    port.changed({ threadIds: [from + i], views: false, background: true });
    await vi.advanceTimersByTimeAsync(gap);
  }
}

it("plan 547: 200 downloaded bodies ask for the list once a window, not once each, and every conversation is heard; so too after the backend restarts", async () => {
  for (const attached of [0, 1]) {
    if (attached) {
      ports[0]!.crash();
      await vi.advanceTimersByTimeAsync(1000);
      heard = [];
    }
    const port = ports[attached]!;
    port.lists = 0;
    await bodies(port, 200, 35);
    await vi.advanceTimersByTimeAsync(1000);
    // 7 s of bodies, a window each 250 ms: the first at once, then one a window
    expect(port.lists).toBeGreaterThan(1);
    expect(port.lists).toBeLessThanOrEqual(1 + Math.ceil((200 * 35) / 250));
    expect(new Set(heard.flatMap((e) => e.threadIds)).size).toBe(200);
    // and idle after: nothing left to ask, no timer waiting
    expect(vi.getTimerCount()).toBe(0);
  }
});

it("plan 547: a gathered change waits 250 ms at most, and is heard, with no timer left, when the backend stops first", async () => {
  const [port] = ports;
  await bodies(port!, 3, 10);
  await vi.advanceTimersByTimeAsync(219);
  expect(heard).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(heard.slice(1)).toEqual([{ threadIds: [2, 3], views: false }]);
  await vi.advanceTimersByTimeAsync(100);
  port!.changed({ threadIds: [4], views: false, background: true });
  expect(heard).toHaveLength(2);
  port!.crash();
  expect(heard.at(-1)).toEqual({ threadIds: [4], views: false });
  await vi.advanceTimersByTimeAsync(20);
  expect(vi.getTimerCount()).toBe(0);
});

it("plan 547: live mail and an act during a download come at once, with what was gathered and what arrived", async () => {
  const [port] = ports;
  await bodies(port!, 3, 10);
  expect(heard).toEqual([{ threadIds: [1], views: false }]);
  port!.changed({ threadIds: [90], views: true, arrived: [90] });
  expect(heard.at(-1)).toEqual({ threadIds: [2, 3, 90], views: true, arrived: [90] });
  await bodies(port!, 1, 10, 4);
  port!.changed({ threadIds: [7], views: true });
  expect(heard.at(-1)).toEqual({ threadIds: [4, 7], views: true });
  const before = port!.lists;
  await vi.advanceTimersByTimeAsync(20);
  expect(port!.lists).toBe(before + 1);
});
