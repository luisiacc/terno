/** Plan 379 §8: a draft's files staged the same way on every host. */
import { ATTACHMENT_CHUNK, MAX_ATTACHMENT_BYTES, bytesBase64 } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { describe, expect, it } from "vitest";
import { fileTooLarge, gmailRefusal, incomingRef, stageFiles, type FileSource } from "./attachment-stage";
import type { RpcLike } from "./rpc";

setLocale("en", en);

const source = (name: string, bytes: Uint8Array, mime = ""): FileSource & { reads: [number, number][] } => {
  const reads: [number, number][] = [];
  return { name, mime, size: bytes.length, reads, slice: async (start, end) => { reads.push([start, end]); return bytes.slice(start, end); } };
};

function engine(fail?: (method: string, n: number) => boolean) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  let assets = 0;
  const rpc = {
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (fail?.(method, calls.filter((c) => c.method === method).length)) throw new Error(`${method} failed`);
      if (method === "attachments.create") return { assetId: `a${++assets}`, filename: params.filename, mime: params.mime, size: params.size, contentId: params.contentId ?? null };
      return null;
    },
    on: () => () => {},
  } as unknown as RpcLike;
  return { rpc, calls, of: (m: string) => calls.filter((c) => c.method === m) };
}

describe("stageFiles", () => {
  it("stores each file a chunk at a time, in order, and gives the refs", async () => {
    const big = new Uint8Array(ATTACHMENT_CHUNK * 2 + 5).map((_, i) => i % 251);
    const a = source("a.bin", big, "application/x-a"), b = source("b.png", new Uint8Array([1, 2, 3]), "image/png");
    const e = engine();
    const refs = await stageFiles(e.rpc, 7, [a, b], { contentIds: [null, "cid-b"] });
    expect(refs.map((r) => r.assetId)).toEqual(["a1", "a2"]);
    expect(e.of("attachments.create").map((c) => c.params)).toEqual([
      { accountId: 7, filename: "a.bin", mime: "application/x-a", size: big.length },
      { accountId: 7, filename: "b.png", mime: "image/png", size: 3, contentId: "cid-b" },
    ]);
    const appends = e.of("attachments.append").filter((c) => c.params.assetId === "a1");
    expect(appends.map((c) => c.params.index)).toEqual([0, 1, 2]);
    expect(appends.map((c) => c.params.dataBase64).join("|")).toBe([big.slice(0, ATTACHMENT_CHUNK), big.slice(ATTACHMENT_CHUNK, 2 * ATTACHMENT_CHUNK), big.slice(2 * ATTACHMENT_CHUNK)].map(bytesBase64).join("|"));
    // a range never reaches past the file (a host reading from disk would fail there)
    expect(a.reads.at(-1)).toEqual([2 * ATTACHMENT_CHUNK, big.length]);
    expect(e.of("attachments.seal").map((c) => c.params.assetId)).toEqual(["a1", "a2"]);
  });

  it("a type the host doesn't know is stored as octet-stream", async () => {
    const e = engine();
    await stageFiles(e.rpc, 1, [source("x", new Uint8Array([1]))]);
    expect(e.of("attachments.create")[0]!.params.mime).toBe("application/octet-stream");
  });

  it("a failure part way discards what it stored and throws", async () => {
    const e = engine((m, n) => m === "attachments.append" && n === 2);
    await expect(stageFiles(e.rpc, 3, [source("a", new Uint8Array([1])), source("b", new Uint8Array([2]))])).rejects.toThrow("append failed");
    expect(e.of("attachments.discard").map((c) => c.params)).toEqual([{ accountId: 3, assetId: "a1" }, { accountId: 3, assetId: "a2" }]);
  });

  it("a check that throws stops it before the next call, and discards", async () => {
    const e = engine();
    let stop = false;
    const file = source("a", new Uint8Array(ATTACHMENT_CHUNK + 1));
    const run = stageFiles(e.rpc, 3, [file], { check: () => { if (stop) throw new Error("gone"); if (e.of("attachments.append").length === 1) stop = true; } });
    await expect(run).rejects.toThrow("gone");
    expect(e.of("attachments.append")).toHaveLength(1);
    expect(e.of("attachments.seal")).toHaveLength(0);
    expect(e.of("attachments.discard")).toHaveLength(1);
  });
});

describe("stageFiles keeps what it must (Astra's plan 379 review)", () => {
  it("never discards a file a draft holds already", async () => {
    const e = engine((m) => m === "attachments.seal");
    await expect(stageFiles(e.rpc, 3, [source("a", new Uint8Array([1]))], { held: (ref) => ref.assetId === "a1" })).rejects.toThrow();
    expect(e.of("attachments.discard")).toHaveLength(0);
  });
  it("a read short of what it asked for stops it, and what was stored goes", async () => {
    const e = engine();
    const short: FileSource = { name: "photo.jpg", mime: "", size: 10, slice: async () => new Uint8Array(0) };
    await expect(stageFiles(e.rpc, 3, [short])).rejects.toThrow(/photo\.jpg changed/);
    expect(e.of("attachments.append")).toHaveLength(0);
    expect(e.of("attachments.discard")).toHaveLength(1);
  });
});

describe("what mail can't carry", () => {
  it("a file past the limit is named with its size and the limit", () => {
    expect(fileTooLarge([{ name: "ok", size: 10 }])).toBeNull();
    expect(fileTooLarge([{ name: "ok", size: 10 }, { name: "huge.mov", size: MAX_ATTACHMENT_BYTES + 1 }])).toMatch(/huge\.mov/);
  });
  it("Gmail refuses a program by its name, reading only the file's head", async () => {
    const exe = source("setup.exe", new Uint8Array(200_000));
    expect(await gmailRefusal(exe)).toMatch(/setup\.exe/);
    expect(exe.reads[0]![1]).toBeLessThan(200_000);
    expect(await gmailRefusal(source("notes.txt", new TextEncoder().encode("hello")))).toBeNull();
  });
  it("incomingRef is how the budget counts a file before it's stored", () => {
    expect(incomingRef({ name: "a", mime: "", size: 4 }, "c")).toEqual({ assetId: "", filename: "a", mime: "application/octet-stream", size: 4, contentId: "c" });
  });
});
