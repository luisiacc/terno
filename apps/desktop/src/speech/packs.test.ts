import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SPEECH_PACKS, speechPackFile, speechPackUrl, type SpeechPack } from "@terno/core/speech";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpeechPacks, type SpeechPacksDeps } from "./packs";

const BODY = new Uint8Array(5000).map((_, i) => i % 251);
const pack = SPEECH_PACKS[0]! as { -readonly [K in keyof SpeechPack]: SpeechPack[K] };
const real = { bytes: pack.bytes, sha256: pack.sha256 };
let dir: string;

beforeEach(async () => {
  dir = join(await mkdtemp(join(tmpdir(), "terno-packs-")), "speech");
  // the catalogue's first pack, small
  Object.assign(pack, { bytes: BODY.length, sha256: createHash("sha256").update(BODY).digest("hex") });
});
afterEach(async () => {
  Object.assign(pack, real);
  await rm(join(dir, ".."), { recursive: true, force: true });
});

/** a server that sends these pieces, then ends, breaks off, or goes quiet */
function served(pieces: Uint8Array[], then: "end" | "break" | "quiet" = "end", status = 200): SpeechPacksDeps["fetch"] {
  return async (_url, { signal }) => {
    const left = [...pieces];
    const body = new ReadableStream<Uint8Array>({
      start: (c) => signal.addEventListener("abort", () => c.error(new Error("aborted"))),
      pull(c) {
        const next = left.shift();
        if (next) return c.enqueue(next);
        if (then === "end") c.close();
        else if (then === "break") c.error(new Error("reset"));
        else return new Promise(() => {});
      },
    });
    return new Response(body, { status });
  };
}
const packs = (fetch: SpeechPacksDeps["fetch"], more: Partial<SpeechPacksDeps> = {}) => new SpeechPacks({ dir, fetch, onProgress: () => {}, ...more });
const halves = [BODY.slice(0, 2000), BODY.slice(2000)];

describe("SpeechPacks (plan 587)", () => {
  it("gets a pack from its fixed address, says how far it is, keeps it whole and reads it back; removed, it's gone", async () => {
    const onProgress = vi.fn(), fetch = vi.fn(served(halves));
    const p = packs(fetch, { onProgress });
    expect(await p.list()).toEqual([]);
    const both = [p.get(pack.id), p.get(pack.id)];
    expect(await Promise.all(both)).toEqual(["done", "done"]);
    // asked twice, one download, and nothing of the user's goes along
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(speechPackUrl(pack), expect.objectContaining({ credentials: "omit" }));
    expect(onProgress).toHaveBeenLastCalledWith(pack.id, BODY.length);
    expect(await p.list()).toEqual([pack.id]);
    expect(new Uint8Array((await p.read(pack.id))!)).toEqual(BODY);
    expect(await p.remove(pack.id)).toBe(true);
    expect(await p.list()).toEqual([]);
    expect(await p.read(pack.id)).toBeNull();
  });

  it.each([
    ["another file of the same size", served([BODY.map((b) => b ^ 1)]), "damaged"],
    ["more than its size", served([...halves, BODY]), "damaged"],
    ["less than its size", served([halves[0]!]), "offline"],
    ["a connection cut off", served([halves[0]!], "break"), "offline"],
    ["a server's refusal", served([], "end", 503), "offline"],
    ["no connection", async () => { throw new Error("offline"); }, "offline"],
  ] as const)("%s is never kept", async (_name, fetch, result) => {
    expect(await packs(fetch).get(pack.id)).toBe(result);
    expect(await readdir(dir)).toEqual([]);
  });

  it("cancelled, or gone quiet, it ends and leaves nothing; it can be asked again", async () => {
    const p = packs(served([halves[0]!], "quiet"));
    const cancelled = p.get(pack.id);
    await vi.waitFor(async () => expect((await readdir(dir)).length).toBe(1));
    p.cancel(pack.id);
    expect(await cancelled).toBe("cancelled");
    expect(await readdir(dir)).toEqual([]);
    expect(await packs(served([halves[0]!], "quiet"), { stallMs: 30 }).get(pack.id)).toBe("offline");
    expect(await packs(served(halves)).get(pack.id)).toBe("done");
  });

  it("a pack that isn't in the catalogue is neither fetched, read nor removed", async () => {
    const fetch = vi.fn(served(halves));
    const p = packs(fetch);
    expect([await p.get("../../etc"), await p.read("../../etc"), await p.remove("../../etc")]).toEqual(["failed", null, false]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("clears what a crash left half-written, and doesn't read a file cut short", async () => {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "en-x.part"), "half");
    await writeFile(join(dir, speechPackFile(pack)), BODY.slice(0, 10));
    const p = packs(served(halves));
    await p.list();
    await vi.waitFor(async () => expect(await readdir(dir)).toEqual([speechPackFile(pack)]));
    expect(await p.read(pack.id)).toBeNull();
    // got again, the whole file takes its place
    expect(await p.get(pack.id)).toBe("done");
    expect(new Uint8Array(await readFile(join(dir, speechPackFile(pack))))).toEqual(BODY);
  });
});
