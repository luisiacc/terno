import { SIGNATURE_IMAGE_MAX } from "@terno/core";
import { describe, expect, it, vi } from "vitest";

vi.mock("expo-file-system", () => ({ File: class {}, Paths: { cache: { uri: "file:///cache/" } } }));
vi.mock("expo-image-manipulator", () => ({ ImageManipulator: {}, SaveFormat: { PNG: "png", JPEG: "jpeg" } }));
vi.mock("expo-image-picker", () => ({ launchImageLibraryAsync: vi.fn(), UIImagePickerPreferredAssetRepresentationMode: { Compatible: "compatible" } }));

import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
setLocale("en", en);
const { base64Size, readyPicture } = await import("./pick-picture");

/** base64 of `n` bytes */
const b64 = (n: number) => Buffer.alloc(n, 7).toString("base64");

function system(o: { size: number | null; drawn: (size: { width: number }, type: string) => number }) {
  const draws: [number, string][] = [];
  const reads: string[] = [];
  return {
    draws,
    reads,
    io: {
      size: () => o.size,
      read: async (uri: string) => (reads.push(uri), new Uint8Array(o.size ?? 0)),
      draw: async (_uri: string, size: { width: number; height: number }, e: { type: string }) => {
        draws.push([size.width, e.type]);
        return { base64: b64(o.drawn(size, e.type)), ...size };
      },
    },
  };
}

describe("plan 385 §5: a picture made ready for a signature on the phone", () => {
  it("counts a base64 string's bytes without decoding it", () => {
    for (const n of [0, 1, 2, 3, 4, 1000]) expect(base64Size(b64(n))).toBe(n);
  });

  it("a small PNG goes as it is, read once", async () => {
    const s = system({ size: 30_000, drawn: () => 1 });
    const out = await readyPicture({ uri: "file:///cache/a.png", mime: "image/png", width: 400, height: 100 }, s.io);
    expect(out).toMatchObject({ mime: "image/png", width: 400, height: 100 });
    expect(base64Size(out.base64)).toBe(30_000);
    expect(s.draws).toEqual([]);
  });

  it("a large photo is never read whole: drawn at 800, then smaller, until its real bytes fit; JPEG allowed for a photo", async () => {
    const s = system({ size: 9_000_000, drawn: (size, type) => (size.width >= 600 || type === "image/png" ? SIGNATURE_IMAGE_MAX + 1 : 200_000) });
    const out = await readyPicture({ uri: "u", mime: "image/jpeg", width: 4000, height: 3000 }, s.io);
    expect(s.reads).toEqual([]);
    expect(s.draws).toEqual([[800, "image/png"], [800, "image/jpeg"], [800, "image/jpeg"], [600, "image/png"], [600, "image/jpeg"], [600, "image/jpeg"], [450, "image/png"], [450, "image/jpeg"]]);
    expect(out).toMatchObject({ mime: "image/jpeg", width: 450, height: 338 });
  });

  it("a PNG keeps its transparency: drawn as PNG only; WebP is always drawn again", async () => {
    const s = system({ size: 10_000, drawn: () => 5_000 });
    expect((await readyPicture({ uri: "u", mime: "image/webp", width: 300, height: 300 }, s.io)).mime).toBe("image/png");
    expect(s.draws).toEqual([[300, "image/png"]]);
  });

  it("one that never fits, or isn't a picture, says so", async () => {
    const huge = system({ size: null, drawn: () => SIGNATURE_IMAGE_MAX + 1 });
    await expect(readyPicture({ uri: "u", mime: "image/png", width: 2000, height: 2000 }, huge.io)).rejects.toThrow(en["signatures.picture.tooLarge"]);
    await expect(readyPicture({ uri: "u", mime: "video/mp4", width: 10, height: 10 }, huge.io)).rejects.toThrow(en["signatures.error.imageType"]);
  });
});
