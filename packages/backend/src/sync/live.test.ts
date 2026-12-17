import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CloudClient } from "../cloud/client";
import { createNetworkPolicy } from "../net-policy";
import { RecordListener } from "./live";

const ticket = "T".repeat(43);

class Peer {
  onmessage?: (event: { data: string }) => void;
  onclose?: () => void;
  onerror?: () => void;
  close = vi.fn(() => this.onclose?.());

  send(seq: number) { this.onmessage?.({ data: String(seq) }); }
}

function setup(answer = async () => Response.json({ ticket })) {
  const send = vi.fn(answer);
  const client = new CloudClient("https://cloud.example.test", send);
  const access = { client, session: "test-session", accountId: "a", installId: "b", email: "a@example.com", pro: true };
  const engine = { stopped: false, pullThrough: vi.fn(async (_seq: number) => true) };
  const peers: Peer[] = [];
  const open = vi.fn(async () => {
    const peer = new Peer();
    peers.push(peer);
    return peer as unknown as WebSocket;
  });
  const listener = new RecordListener(engine, access, open);
  listener.start();
  return { listener, peers, open, send, engine };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("uses a fixed, policy-checked cloud socket with only the protocol and ticket, never a session in the URL", async () => {
  const observe = vi.fn();
  const made = vi.fn();
  vi.stubGlobal("WebSocket", class extends Peer {
    constructor(url: string, protocols: string[]) { super(); made(url, protocols); }
  });
  const net = createNetworkPolicy({ observe });
  const abort = new AbortController();
  const url = "wss://cloud.example.test/v1/share/live";
  await net.recordsSocket!("https://cloud.example.test", ticket, abort.signal);
  expect(observe).toHaveBeenCalledWith({ purpose: "cloud", url, allowed: true });
  expect(made).toHaveBeenCalledWith(url, ["terno-live-v1", ticket]);
  await net.recordsSocket!("http://cloud.example.test", ticket, abort.signal);
  abort.abort();
  await net.recordsSocket!("https://cloud.example.test", ticket, abort.signal);
  expect(made).toHaveBeenCalledTimes(1);
});

it("coalesces a burst, retries the newest hint after a failed pull and then stays idle", async () => {
  const { listener, peers, engine } = setup();
  await vi.advanceTimersByTimeAsync(0);
  engine.pullThrough.mockResolvedValueOnce(false);
  const peer = peers[0]!;
  for (const seq of [2, 4, 3, 4]) peer.send(seq);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(engine.pullThrough.mock.calls.map(([seq]) => seq)).toEqual([2, 4]);
  peer.send(4);
  expect(engine.pullThrough).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
  listener.stop();
});

it("reconnects once for an error followed by a close, checks the gap and ignores a retired socket", async () => {
  const { listener, peers, engine, send } = setup();
  await vi.advanceTimersByTimeAsync(0);
  const first = peers[0]!;
  first.send(1);
  first.onerror!();
  first.onclose!();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(send).toHaveBeenCalledTimes(2);
  first.send(20);
  peers[1]!.send(5);
  await vi.advanceTimersByTimeAsync(0);
  listener.stop();
  peers[1]!.send(6);
  expect(peers[1]!.close).toHaveBeenCalledOnce();
  expect(engine.pullThrough.mock.calls.map(([seq]) => seq)).toEqual([1, 5]);
  expect(vi.getTimerCount()).toBe(0);
});

it("an interrupted subscription opens nothing and an old server is not polled", async () => {
  const stopped = setup();
  stopped.listener.stop();
  const old = setup(async () => Response.json({ error: "not_found" }, { status: 404 }));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(stopped.open).not.toHaveBeenCalled();
  expect(old.send).toHaveBeenCalledOnce();
  expect(old.open).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
  old.listener.stop();
});
