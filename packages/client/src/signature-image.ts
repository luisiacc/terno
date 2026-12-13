import { SIGNATURE_IMAGE_MAX } from "@terno/core";

/**
 * Plan 351 (revision 8), shared with the phone (plan 385 §5): how a picture is made ready for a signature, as numbers. At
 * most 800 px on its long side and SIGNATURE_IMAGE_MAX bytes once encoded. A small one of a type every reader shows goes
 * as it is (an animated GIF stays animated); another is drawn again, smaller each try until it fits. The drawing and
 * the encoding are the host's (a canvas on the desktop, the system's on the phone).
 */

export const SIGNATURE_LONG_SIDE = 800;
/** the smallest long side tried before a picture is refused */
const SMALLEST_SIDE = 100;
const SHRINK = 0.75;
/** what goes as it is: WebP is drawn again, since Terno's reader shows PNG, GIF and JPEG inline (Codex code review 13) */
const AS_IS = new Set(["image/png", "image/jpeg", "image/gif"]);

/** A picture that can go as it is: a type every reader shows, small enough, and not huge in pixels. */
export function keptAsIs(p: { type: string; bytes: number; width: number; height: number }): boolean {
  return AS_IS.has(p.type.toLowerCase()) && p.bytes <= SIGNATURE_IMAGE_MAX && Math.max(p.width, p.height) <= SIGNATURE_LONG_SIDE * 2;
}

/** The sizes to draw it at, largest first: its long side at 800, then three quarters of that each time, never above its own. */
export function signatureSizes(width: number, height: number): { width: number; height: number }[] {
  const long = Math.max(width, height);
  const out: { width: number; height: number }[] = [];
  for (let side = SIGNATURE_LONG_SIDE; side >= SMALLEST_SIDE; side = Math.floor(side * SHRINK)) {
    const scale = Math.min(1, side / long);
    const size = { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
    // a small picture comes out the same size at every step: tried once there
    if (!out.some((o) => o.width === size.width && o.height === size.height)) out.push(size);
  }
  return out;
}

export interface SignatureEncoding {
  type: "image/png" | "image/jpeg";
  /** JPEG's quality, 0–1 */
  quality?: number;
}

/**
 * The encodings to try at each size: PNG while it has transparency to keep; an opaque one (a photo, a screenshot) may go
 * as JPEG, drawn on white so nothing turns black (Gemini review: never a blurred thumbnail where a JPEG fits).
 */
export function signatureEncodings(transparent: boolean): SignatureEncoding[] {
  return transparent ? [{ type: "image/png" }] : [{ type: "image/png" }, { type: "image/jpeg", quality: 0.9 }, { type: "image/jpeg", quality: 0.8 }];
}

/** what a picture is drawn on before it goes as JPEG (no alpha: unfilled pixels turn black): part of the picture, never a theme's */
export const JPEG_BACKDROP = "#ffffff";

/** An encoded picture fits a signature. */
export const fitsSignature = (bytes: number): boolean => bytes <= SIGNATURE_IMAGE_MAX;

/**
 * A picture's hash, as the backend keeps it by (`signatures.putImage`): SHA-256 of its bytes, the first 32 hex
 * characters. Known before the upload, so the six-picture rule can tell a picture already in the signature from a new
 * one (Astra's code review of plan 385 §5, 7).
 */
export async function signaturePictureHash(bytes: Uint8Array): Promise<string> {
  const { subtle } = (globalThis as unknown as { crypto: { subtle: { digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer> } } }).crypto;
  const digest = new Uint8Array(await subtle.digest("SHA-256", bytes));
  return Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}
