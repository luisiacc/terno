import { deflateRawSync, deflateSync, gzipSync } from "node:zlib";
import { gmailBlocked } from "@terno/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installDecompression } from "./decompression";

// the phone's, installed into a scope without Node's own
const scope: { DecompressionStream?: unknown; TransformStream?: typeof TransformStream } = { TransformStream };
installDecompression(scope);
const Decompression = scope.DecompressionStream as typeof DecompressionStream;

async function read(data: Uint8Array, format: CompressionFormat, bound = Infinity): Promise<{ bytes: number; text: string }> {
  const reader = new Blob([data]).stream().pipeThrough(new Decompression(format)).getReader();
  const parts: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > bound) {
      await reader.cancel();
      break;
    }
    parts.push(value);
  }
  return { bytes, text: new TextDecoder().decode(Buffer.concat(parts)) };
}

/** a tar of empty files with these names */
function tar(names: string[]): Uint8Array {
  const blocks = names.map((name) => {
    const header = new Uint8Array(512);
    header.set(new TextEncoder().encode(name));
    header.set(new TextEncoder().encode("0000644\0"), 100);
    header.set(new TextEncoder().encode("00000000000\0"), 124);
    header[156] = 0x30;
    header.fill(0x20, 148, 156);
    const sum = header.reduce((a, b) => a + b, 0);
    header.set(new TextEncoder().encode(`${sum.toString(8).padStart(6, "0")}\0 `), 148);
    return header;
  });
  return Buffer.concat([...blocks, new Uint8Array(1024)]);
}

afterEach(() => vi.unstubAllGlobals());

describe("plan 376, Astra's review of step 2 (8): DecompressionStream for the phone", () => {
  it("decompresses gzip, zlib and raw deflate as Node made them", async () => {
    const text = "Terno ".repeat(50_000);
    expect((await read(gzipSync(text), "gzip")).text).toBe(text);
    expect((await read(deflateSync(text), "deflate")).text).toBe(text);
    expect((await read(deflateRawSync(text), "deflate-raw")).text).toBe(text);
  });

  it("fails on a stream cut short, on data that isn't compressed, and on an unknown format", async () => {
    const whole = gzipSync("Terno ".repeat(1000));
    await expect(read(whole.subarray(0, whole.length - 12), "gzip")).rejects.toThrow();
    await expect(read(new TextEncoder().encode("not gzip at all"), "gzip")).rejects.toThrow();
    expect(() => new Decompression("brotli" as CompressionFormat)).toThrow(TypeError);
  });

  it("stops a gzip bomb soon after its reader's bound, not after all of it", async () => {
    const bomb = gzipSync(new Uint8Array(256 * 1024 * 1024));
    const { bytes } = await read(bomb, "gzip", 4 * 1024 * 1024);
    expect(bytes).toBeLessThan(8 * 1024 * 1024);
  });

  it("lets the shared Gmail check look inside a .tgz", async () => {
    vi.stubGlobal("DecompressionStream", undefined);
    expect(await gmailBlocked("src.tgz", gzipSync(tar(["README.md", "x/hack.ps1"])))).toBeNull();
    vi.stubGlobal("DecompressionStream", Decompression);
    expect(await gmailBlocked("src.tgz", gzipSync(tar(["README.md", "x/hack.ps1"])))).toEqual({ reason: "archive", ext: "ps1" });
  });
});
