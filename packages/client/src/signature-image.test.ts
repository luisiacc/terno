import { SIGNATURE_IMAGE_MAX } from "@terno/core";
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { fitsSignature, keptAsIs, signatureEncodings, signaturePictureHash, signatureSizes } from "./signature-image";

describe("a signature's picture, as numbers (plan 351 revision 8, shared with the phone: plan 385 §5)", () => {
  it("goes as it is only as PNG, JPEG or GIF, small enough and not huge; WebP is always drawn again", () => {
    const small = { bytes: 40_000, width: 600, height: 200 };
    expect(keptAsIs({ type: "image/png", ...small })).toBe(true);
    expect(keptAsIs({ type: "image/GIF", ...small })).toBe(true);
    expect(keptAsIs({ type: "image/webp", ...small })).toBe(false);
    expect(keptAsIs({ type: "image/heic", ...small })).toBe(false);
    expect(keptAsIs({ type: "image/jpeg", ...small, bytes: SIGNATURE_IMAGE_MAX + 1 })).toBe(false);
    expect(keptAsIs({ type: "image/jpeg", ...small, width: 1601 })).toBe(false);
  });

  it("is drawn at 800 on its long side, then three quarters smaller each time, down to 100; never larger than it is", () => {
    const sizes = signatureSizes(4000, 3000);
    expect(sizes.map((s) => s.width)).toEqual([800, 600, 450, 337, 252, 189, 141, 105]);
    expect(sizes[0]).toEqual({ width: 800, height: 600 });
    // a tall one by its height
    expect(signatureSizes(300, 1200)[0]).toEqual({ width: 200, height: 800 });
    // a small one is tried at its own size, once, then smaller
    expect(signatureSizes(320, 100).map((s) => s.width)).toEqual([320, 252, 189, 141, 105]);
  });

  it("keeps transparency as PNG; an opaque one may go as JPEG", () => {
    expect(signatureEncodings(true)).toEqual([{ type: "image/png" }]);
    expect(signatureEncodings(false).map((e) => e.type)).toEqual(["image/png", "image/jpeg", "image/jpeg"]);
    expect(fitsSignature(SIGNATURE_IMAGE_MAX)).toBe(true);
    expect(fitsSignature(SIGNATURE_IMAGE_MAX + 1)).toBe(false);
  });

  it("is known by the backend's hash before it's kept (Astra's code review of plan 385 §5, 7)", async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    expect(await signaturePictureHash(bytes)).toBe(createHash("sha256").update(bytes).digest("hex").slice(0, 32));
  });
});
