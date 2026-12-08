import { SIGNATURE_IMAGE_MAX, type SignatureImage } from "@terno/core";
import type { SyncRecord } from "@terno/store";
import { expect, it } from "vitest";
import { partKey, PART_CHARS, pictureParts, SIG_IMAGE_KIND, signatureImageEdits } from "./signatures";

const img = (chars: number): SignatureImage => ({ mime: "image/png", data: "A".repeat(chars) });

it("the largest picture goes in four parts, each inside a record, that join back to its bytes", () => {
  const big = img(Math.ceil(SIGNATURE_IMAGE_MAX / 3) * 4);
  const parts = pictureParts("a".repeat(32), big);
  expect(parts.map((p) => [p.key, p.value.n])).toEqual([0, 1, 2, 3].map((i) => [partKey("a".repeat(32), i), 4]));
  expect(parts.every((p) => p.value.data.length <= PART_CHARS && JSON.stringify(p.value).length < 100 * 1024)).toBe(true);
  expect(parts.map((p) => p.value.data).join("")).toBe(big.data);
});

it("a picture the person's store dropped goes off the account, part by part; one never sent sends nothing", async () => {
  const [up, never] = ["b".repeat(32), "c".repeat(32)];
  const live = new Set([partKey(up, 0), partKey(up, 1)]);
  const mirrored = async (kind: string, key: string) => (kind === SIG_IMAGE_KIND && live.has(key) ? ({ deleted: false } as SyncRecord) : null);
  const kept = img(10);
  const edits = await signatureImageEdits({ mirrored }, { [up]: img(PART_CHARS + 4), [never]: img(10), ["d".repeat(32)]: kept }, { ["d".repeat(32)]: kept });
  expect(edits).toEqual([0, 1].map((i) => ({ kind: SIG_IMAGE_KIND, key: partKey(up, i), deleted: true })));
});
