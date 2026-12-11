import { describe, expect, it, vi } from "vitest";
import { dataUrl, resolveCidSources } from "./cid";

const png = new Uint8Array(24);
png.set([137, 80, 78, 71, 13, 10, 26, 10]);
new DataView(png.buffer).setUint32(16, 1);
new DataView(png.buffer).setUint32(20, 1);
const part = { id: 1, assetId: "00000000-0000-4000-8000-000000000001", filename: "photo.png", mime: "image/png", size: 24, contentId: "Photo@Test" };
const now = () => Promise.resolve();

describe("a message's own pictures (plan 397: the phone hands them to its WebView)", () => {
  it("each source in order: this message's unambiguous parts as data, read once; anything else null", async () => {
    const read = vi.fn(async () => png);
    const out = await resolveCidSources(["CID:photo%40test", "https://pixel.invalid/a", "cid:photo@test", "cid:other@x"], [part], read, () => true, now);
    expect(out!.map((d) => d && dataUrl(d).slice(0, 22))).toEqual(["data:image/png;base64,", null, "data:image/png;base64,", null]);
    expect(read).toHaveBeenCalledTimes(1);
    // two parts claiming one identity: neither
    expect(await resolveCidSources(["cid:photo@test"], [part, { ...part, id: 2, contentId: "photo@test" }], read, () => true, now)).toEqual([null]);
  });

  it("refuses a picture whose size or raster is wrong, and stops when it's no longer wanted", async () => {
    const huge = new Uint8Array(png);
    new DataView(huge.buffer).setUint32(16, 100_000);
    expect(await resolveCidSources(["cid:photo@test"], [part], async () => huge, () => true, now)).toEqual([null]);
    expect(await resolveCidSources(["cid:photo@test"], [part], async () => png.slice(0, 20), () => true, now)).toEqual([null]);
    const read = vi.fn(async () => png);
    expect(await resolveCidSources(["cid:photo@test"], [part], read, () => false, now)).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });
});
