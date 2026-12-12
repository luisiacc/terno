import { readdirSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { secure } from "./headers";
import { serveFilm } from "./media";

const url = new URL("https://terno.app/shots/flow-light-uhd.mp4?v=2");
const read = (range: string, extra = {}, length = true) => serveFilm(
  new Request(url, { headers: { range, ...extra } }),
  new Response("abcdef", { headers: { "content-type": "video/mp4", etag: '"a"', ...(length && { "content-length": "6" }) } }),
  url.pathname,
);

describe("site media", () => {
  it("keeps the random-access fallback bounded for every deployed clip", () => {
    const shots = new URL("../../public/shots/", import.meta.url);
    for (const file of readdirSync(shots).filter(f => f.endsWith(".mp4"))) {
      expect(statSync(new URL(file, shots)).size, file).toBeLessThan(4 * 1024 * 1024);
    }
  });
  it.each([
    ["bytes=0-", "abcdef", "0-5"], ["bytes=1-2", "bc", "1-2"], ["bytes=-3", "def", "3-5"],
    ["bytes=4-99", "ef", "4-5"], ["bytes=6-", "", "*"], ["bytes=-0", "", "*"],
  ])("serves %s with or without a known size", async (range, body, span) => {
    for (const length of [true, false]) {
      const res = await read(range, { "if-range": '"a"' }, length);
      expect(res.status).toBe(body ? 206 : 416);
      expect(res.headers.get("content-range")).toBe(`bytes ${span}/6`);
      expect(res.headers.get("etag")).toBe('"a"');
      expect(await res.text()).toBe(body);
    }
  });
  it("returns the full representation for unsupported ranges and changed validators", async () => {
    for (const res of [await read("bytes=1-2,4-5"), await read("bytes=1-", { "if-range": '"old"' })]) {
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("abcdef");
    }
  });
  it("only extends caching for published versions on successful responses", () => {
    const cache = (path: string, status = 200) => secure(new Response(null, { status }), new URL(path, url)).headers.get("cache-control");
    for (const file of ["flow-light-uhd.mp4?v=2", "demo-draft-dark.mp4?v=3", "flow-light%402x.webp?v=3", "demo-draft-dark.webp?v=2"]) {
      expect(cache(file, 206)).toContain("immutable");
      expect(cache(file, 304)).toContain("immutable");
      expect(cache(file, 404)).toBeNull();
    }
    for (const file of ["flow-light.webp?v=2", "flow-light.mp4", "inbox-dark.webp?v=3"]) expect(cache(file)).toContain("max-age=86400");
  });
});
