import { describe, expect, it } from "vitest";
import type { RpcMessage } from "./envelope";
import { createMemoryTransportPair } from "./memory";

const msg = (id: number) => ({ id, method: "m", params: {} }) as unknown as RpcMessage;
const tick = () => new Promise((r) => setTimeout(r, 0));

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
});
