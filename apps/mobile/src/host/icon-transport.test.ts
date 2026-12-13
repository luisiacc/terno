import { describe, expect, it, vi } from "vitest";
import type { TernoSocketNative } from "../../modules/terno-socket";
import { phoneIconTransport } from "./icon-transport";

/** Plan 445: the phone's icon transport over terno-socket: none in a build from before it, and the native calls passed through. */
const base = (): TernoSocketNative => ({ open: vi.fn(), read: vi.fn(), write: vi.fn(), startTls: vi.fn(), close: vi.fn() });
const req = (url: string) => ({ url: new URL(url), accept: "image/png", maxBytes: 1024, timeoutMs: 2000, signal: new AbortController().signal });

describe("phoneIconTransport", () => {
  it("is none without the module, or with one from before plan 445", () => {
    expect(phoneIconTransport(null)).toBeNull();
    expect(phoneIconTransport(base())).toBeNull();
    expect(phoneIconTransport({ ...base(), resolve: vi.fn() })).toBeNull();
  });

  it("resolves, connects to the checked address with TLS for the name, and closes once", async () => {
    const answer = new TextEncoder().encode("HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok");
    const reads = [answer, null];
    const native: TernoSocketNative = {
      ...base(),
      resolve: vi.fn(async () => ["93.184.216.34"]),
      openPinned: vi.fn(async () => ({ id: 7, tls: { authorized: true } })),
      read: vi.fn(async () => reads.shift() ?? null),
      write: vi.fn(async () => {}),
    };
    const res = await phoneIconTransport(native)!.get(req("https://example.com/favicon.ico"));
    expect(new TextDecoder().decode(res.bytes!)).toBe("ok");
    expect(native.resolve).toHaveBeenCalledWith("example.com");
    expect(vi.mocked(native.openPinned!).mock.calls[0]!.slice(0, 3)).toEqual(["93.184.216.34", 443, "example.com"]);
    expect(native.close).toHaveBeenCalledTimes(1);
    expect(native.close).toHaveBeenCalledWith(7);
  });

  it("never connects to a name with a private answer", async () => {
    const native: TernoSocketNative = { ...base(), resolve: vi.fn(async () => ["93.184.216.34", "10.0.0.2"]), openPinned: vi.fn() };
    await expect(phoneIconTransport(native)!.get(req("https://example.com/"))).rejects.toMatchObject({ kind: "address" });
    expect(native.openPinned).not.toHaveBeenCalled();
  });
});
