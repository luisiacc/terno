import { createServer as httpServer } from "node:http";
import { createServer } from "node:net";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script, no types
import { devPort, holdIpv6, portFree } from "../scripts/dev-port.mjs";

const ipv6 = await new Promise<boolean>((resolve) => {
  const s = createServer();
  s.once("error", () => resolve(false));
  s.listen(0, "::1", () => s.close(() => resolve(true)));
});

// The local Worker's port: never one another program holds, on either loopback (localhost is ::1 first on macOS).
describe("the dev Worker's port", () => {
  it.skipIf(!ipv6)("is not free while another program holds it on ::1 only", async () => {
    const other = createServer();
    const port = await new Promise<number>((resolve) => other.listen(0, "::1", () => resolve((other.address() as { port: number }).port)));
    try {
      expect(await portFree(port)).toBe(false);
    } finally {
      await new Promise((r) => other.close(r));
    }
    expect(await portFree(port)).toBe(true);
  });

  it.skipIf(!ipv6)("holds ::1 while the Worker runs, passing the browser's return on to the Worker on 127.0.0.1", async () => {
    const worker = httpServer((_req, res) => res.end("the worker"));
    const port = await new Promise<number>((resolve) => worker.listen(0, "127.0.0.1", () => resolve((worker.address() as { port: number }).port)));
    const held = await holdIpv6(port);
    try {
      expect(await (await fetch(`http://[::1]:${port}/v1/return`)).text()).toBe("the worker");
      // nothing else can take ::1 there meanwhile
      await expect(holdIpv6(port)).rejects.toMatchObject({ code: "EADDRINUSE" });
    } finally {
      await new Promise((r) => held.close(r));
      worker.closeAllConnections();
      await new Promise((r) => worker.close(r));
    }
  });

  it("moves past taken ports to the first free one, and gives up after its tries", async () => {
    const taken = new Set([8789, 8790]);
    expect(await devPort({ free: async (p: number) => !taken.has(p) })).toBe(8791);
    await expect(devPort({ tries: 2, free: async (p: number) => !taken.has(p) })).rejects.toThrow("no free port in 8789–8790");
  });
});
