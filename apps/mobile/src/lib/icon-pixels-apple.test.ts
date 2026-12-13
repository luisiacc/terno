import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { classify, FIT_PX } from "@terno/client/icon-fit";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { icoBytes, pngBytes, shapedPngBytes } from "../../../../packages/backend/src/test/icons-fixtures";

/**
 * Plan 445: terno-image's iOS side (IconPixels, ImageIO, which macOS runs too) gives the pixels plan 252's `classify`
 * reads as the desktop's canvas does: a round icon fills the disc, a wide one is a mark, an ICO draws its widest entry,
 * and what isn't an image is null. Macs only.
 */
const image = join(dirname(fileURLToPath(import.meta.url)), "../../modules/terno-image");

describe.runIf(process.platform === "darwin")("terno-image on iOS: an icon's pixels", () => {
  const dir = mkdtempSync(join(tmpdir(), "terno-image-"));
  const harness = join(dir, "harness");
  beforeAll(() => {
    execFileSync("swiftc", ["-O", "-swift-version", "5", "-o", harness, join(image, "ios/IconPixels.swift"), join(image, "test/main.swift")], { stdio: "pipe" });
  }, 180_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("draws icons as the canvas does, and gives nothing for what isn't one", () => {
    const files = {
      circle: shapedPngBytes(96, "circle", [229, 9, 20, 255]),
      wide: pngBytes(64, 16, [20, 20, 20, 255]),
      ico: icoBytes([{ px: 16, bytes: pngBytes(16) }, { px: 64, bytes: shapedPngBytes(64, "circle", [0, 120, 255, 255]) }]),
      junk: new TextEncoder().encode("<html>not an image</html>"),
    };
    const paths = Object.entries(files).map(([name, bytes]) => {
      const path = join(dir, name);
      writeFileSync(path, bytes);
      return path;
    });
    const lines = execFileSync(harness, paths, { encoding: "utf8" }).trim().split("\n");
    const rgba = (hex: string) => Uint8Array.from(hex.match(/../g)!.map((h) => Number.parseInt(h, 16)));
    const [circle, wide, ico, junk] = lines;
    expect(rgba(circle!)).toHaveLength(FIT_PX * FIT_PX * 4);
    expect(classify(rgba(circle!), FIT_PX).fill).toBe(true);
    const mark = classify(rgba(wide!), FIT_PX);
    expect(mark.fill).toBe(false);
    // 64 × 16 drawn contain: the full width, a quarter of the height, centred
    expect(mark.box[2]).toBeCloseTo(1, 1);
    expect(mark.box[3]).toBeCloseTo(0.25, 1);
    expect(mark.box[1]).toBeCloseTo(0.375, 1);
    // the 64 px blue circle, not the 16 px red square
    const px = rgba(ico!);
    const centre = ((FIT_PX / 2) * FIT_PX + FIT_PX / 2) * 4;
    expect([px[centre], px[centre + 2]]).toEqual([0, 255]);
    expect(junk).toBe("null");
  });
});
