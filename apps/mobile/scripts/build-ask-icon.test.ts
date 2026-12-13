import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ASK_ICON, ASK_ICON_PNGS } from "../src/lib/ask-icon";

const icons = join(import.meta.dirname, "../assets/icons");

describe("Ask's tab images (plan 431)", () => {
  it("are drawn from the shape as it is: an edited shape is redrawn (`pnpm --filter @terno/mobile ask-icon`)", () => {
    expect(readFileSync(join(icons, "ask.shape.sha256"), "utf8").trim()).toBe(createHash("sha256").update(JSON.stringify(ASK_ICON)).digest("hex"));
  });
  it("are 28 pt at each scale", () => {
    for (const [file, size] of Object.entries(ASK_ICON_PNGS)) {
      const png = readFileSync(join(icons, file));
      // a PNG's IHDR: width and height, big-endian, at bytes 16 and 20
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], file).toEqual([size, size]);
    }
  });
});
