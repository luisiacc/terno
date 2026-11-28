import { createServer } from "node:net";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script, no types
import { devPort, portFree } from "../scripts/dev-port.mjs";

// The local Worker's port: never one another program holds, on either loopback (localhost is ::1 first on macOS).
describe("the dev Worker's port", () => {
  it("is not free while another program holds it on ::1 only", async () => {
    const other = createServer();
    const port = await new Promise<number>((resolve) => other.listen(0, "::1", () => resolve((other.address() as { port: number }).port)));
    try {
      expect(await portFree(port)).toBe(false);
    } finally {
      await new Promise((r) => other.close(r));
    }
    expect(await portFree(port)).toBe(true);
  });

  it("moves past taken ports to the first free one, and gives up after its tries", async () => {
    const taken = new Set([8789, 8790]);
    expect(await devPort({ free: async (p: number) => !taken.has(p) })).toBe(8791);
    await expect(devPort({ tries: 2, free: async (p: number) => !taken.has(p) })).rejects.toThrow("no free port in 8789–8790");
  });
});
