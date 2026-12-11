import { describe, expect, it } from "vitest";
import type { RpcMessage } from "./envelope";
import { createMemoryTransportPair } from "./memory";

const msg = (id: number) => ({ id, method: "m", params: {} }) as unknown as RpcMessage;
const tick = () => new Promise((r) => setTimeout(r, 0));
/** Node's process, as the test runs there (core has no Node types: it runs on the phone too) */
type Listener = (e: unknown) => void;
const process = (globalThis as unknown as { process: { on(e: string, l: Listener): void; off(e: string, l: Listener): void; listeners(e: string): Listener[] } }).process;

describe("the in-memory transport", () => {
  it("plan 376: holds what arrives before anything listens, then hands it over in order, ahead of later messages", async () => {
    const [client, server] = createMemoryTransportPair();
    client.send(msg(1));
    client.send(msg(2));
    await tick();
    const got: number[] = [];
    server.onMessage((m) => got.push((m as unknown as { id: number }).id));
    client.send(msg(3));
    await tick();
    expect(got).toEqual([1, 2, 3]);
  });

  it("plan 376: a message sent just before the first listener still comes in order", async () => {
    const [client, server] = createMemoryTransportPair();
    client.send(msg(1));
    await tick();
    client.send(msg(2));
    const got: number[] = [];
    server.onMessage((m) => got.push((m as unknown as { id: number }).id));
    await tick();
    expect(got).toEqual([1, 2]);
  });

  it("drops what was held when it closes, and copies each message", async () => {
    const [client, server] = createMemoryTransportPair();
    const sent = msg(1);
    client.send(sent);
    await tick();
    server.close();
    const got: RpcMessage[] = [];
    server.onMessage((m) => got.push(m));
    await tick();
    expect(got).toEqual([]);
    const [a, b] = createMemoryTransportPair();
    b.onMessage((m) => got.push(m));
    a.send(sent);
    await tick();
    expect(got[0]).toEqual(sent);
    expect(got[0]).not.toBe(sent);
  });

  it("Astra's review of step 3 (7): once started, nothing is held for a later listener, so nothing grows or is replayed", async () => {
    const [client, server] = createMemoryTransportPair();
    const first: number[] = [];
    const off = server.onMessage((m) => first.push((m as unknown as { id: number }).id));
    client.send(msg(1));
    await tick();
    off();
    client.send(msg(2));
    await tick();
    const later: number[] = [];
    server.onMessage((m) => later.push((m as unknown as { id: number }).id));
    client.send(msg(3));
    await tick();
    expect(first).toEqual([1]);
    expect(later).toEqual([3]);
  });

  it("Astra's review of step 3 (8): a listener that throws on a held message is reported, and the rest still come", async () => {
    const thrown: unknown[] = [];
    const onError = (e: unknown) => thrown.push(e);
    process.on("uncaughtException", onError);
    const listeners = process.listeners("uncaughtException").filter((l) => l !== onError);
    for (const l of listeners) process.off("uncaughtException", l);
    try {
      const [client, server] = createMemoryTransportPair();
      client.send(msg(1));
      client.send(msg(2));
      await tick();
      const got: number[] = [];
      server.onMessage((m) => {
        const id = (m as unknown as { id: number }).id;
        got.push(id);
        if (id === 1) throw new Error("listener failed");
      });
      await tick();
      client.send(msg(3));
      await tick();
      await tick();
      expect(got).toEqual([1, 2, 3]);
      expect(thrown).toHaveLength(1);
    } finally {
      process.off("uncaughtException", onError);
      for (const l of listeners) process.on("uncaughtException", l);
    }
  });
});
