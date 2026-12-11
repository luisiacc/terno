import { attachmentCidUri, bytesBase64, inlineImageAdmission, type AttachmentInfo } from "@terno/core";

/**
 * Plan 220, 351: a message's own pictures (`cid:`) as the reader shows them, for every host: only this message's
 * unambiguous parts, within the admission's budget, rasters of a size that can't exhaust memory, as data. The desktop
 * writes them into its frame; the phone hands them to its WebView.
 */

/** Raster dimensions before decoding: inline mail cannot allocate an unbounded bitmap. */
export function* rasterCheck(mime: string, bytes: Uint8Array): Generator<void, boolean> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0; let height = 0;
  if (mime === "image/png" && bytes.length >= 24 && bytes.slice(0, 8).join(",") === "137,80,78,71,13,10,26,10") {
    width = view.getUint32(16); height = view.getUint32(20);
  } else if (mime === "image/gif" && bytes.length >= 10 && String.fromCharCode(...bytes.slice(0, 6)).match(/^GIF8[79]a$/)) {
    width = view.getUint16(6, true); height = view.getUint16(8, true);
  } else if (mime === "image/jpeg" && bytes[0] === 255 && bytes[1] === 216) {
    for (let offset = 2, markers = 0; offset + 4 < bytes.length;) {
      if (bytes[offset] !== 255) break;
      const marker = bytes[offset + 1]!;
      const size = view.getUint16(offset + 2);
      if (size < 2 || offset + 2 + size > bytes.length) break;
      if ([192,193,194].includes(marker) && size >= 7) { height = view.getUint16(offset + 5); width = view.getUint16(offset + 7); break; }
      offset += size + 2;
      if (++markers % 4096 === 0) yield;
    }
  }
  return width > 0 && height > 0 && width <= 4096 && height <= 4096 && width * height <= 16_000_000;
}

export function inlineRaster(mime: string, bytes: Uint8Array): boolean {
  const check = rasterCheck(mime, bytes);
  for (;;) { const result = check.next(); if (result.done) return result.value; }
}

export async function rasterAllowed(mime: string, bytes: Uint8Array, current: () => boolean, yieldTo: () => Promise<void>): Promise<boolean> {
  const check = rasterCheck(mime, bytes);
  for (;;) {
    if (!current()) return false;
    const result = check.next();
    if (result.done) return result.value;
    await yieldTo();
  }
}

export type InlineData = { parts: string[]; length: number };
export async function inlineData(mime: string, bytes: Uint8Array, current: () => boolean, yieldTo: () => Promise<void>): Promise<InlineData | null> {
  const parts = [`data:${mime};base64,`];
  let length = parts[0]!.length;
  // Divisible by three, so every encoded slice except the last has no padding.
  for (let start = 0; start < bytes.length; start += 48 * 1024) {
    if (!current()) return null;
    const encoded = bytesBase64(bytes.subarray(start, start + 48 * 1024));
    parts.push(encoded); length += encoded.length;
    await yieldTo();
  }
  return { parts, length };
}

/** A picture's data as one URL */
export const dataUrl = (data: InlineData): string => data.parts.join("");

/**
 * Each picture's source, in order: the data it shows, or null (none, or not this message's own). `read` gives a part's
 * bytes. Null when it stopped being wanted (`current`) on the way.
 */
export async function resolveCidSources(srcs: readonly string[], attachments: readonly AttachmentInfo[], read: (part: AttachmentInfo & { assetId: string }) => Promise<Uint8Array>, current: () => boolean, yieldTo: () => Promise<void>): Promise<(InlineData | null)[] | null> {
  // plan 220: the same rule decides what the reader lists as files (messageParts)
  const admission = inlineImageAdmission(attachments);
  const resolved = new Map<string, InlineData | null>();
  const out: (InlineData | null)[] = [];
  for (const src of srcs) {
    out.push(null);
    if (!/^cid:/i.test(src) || !current()) continue;
    const a = admission.reserve(attachmentCidUri(src));
    const assetId = a?.assetId;
    if (!a || !assetId) continue;
    if (!resolved.has(assetId)) {
      // Failed and invalid reads keep their reservation, as successful ones do.
      resolved.set(assetId, null);
      try {
        const bytes = await read({ ...a, assetId });
        if (!current()) return null;
        if (bytes.length === a.size && await rasterAllowed(a.mime, bytes, current, yieldTo) && admission.fits(a)) resolved.set(assetId, await inlineData(a.mime, bytes, current, yieldTo));
      } catch { /* An unavailable inline image never replaces the readable message. */ }
    }
    const data = resolved.get(assetId);
    if (data && admission.place(a)) out[out.length - 1] = data;
  }
  return current() ? out : null;
}
