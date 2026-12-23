import { ANSWER_MAX_BYTES, RECORD_MAX_BYTES, frame } from "@terno/cloud-protocol";
import type { AesKey } from "./keys";

/**
 * Plan 320 §4.2, §5.1: AES-256-GCM under K_seal, a fresh 96-bit IV per seal, sealed = IV ‖ ciphertext ‖ tag. The
 * plaintext is length-prefixed (4 bytes, big-endian) and zero-padded to the next 64 bytes (records) or 512 (answers),
 * so the server learns sizes only in steps. Associated data binds what the server sees in clear: kind, id, epoch, and a
 * record's clock and `holds` token (so the server can't move a record to another mail account's cursor: plan 320's
 * substrate review, A6). Opening returns null for anything that doesn't open (a tamper, another key or epoch, bad padding):
 * such a record is ignored, never an error the person sees.
 */

export const RECORD_PAD = 64;
export const ANSWER_PAD = 512;
const IV_BYTES = 12;
const TAG_BYTES = 16;
/** the kind an answer's associated data names */
const ANSWER_KIND = "call";

export class SealTooLarge extends Error {
  constructor() {
    super("too large to sync");
    this.name = "SealTooLarge";
  }
}

/** `holds`: the record's mail account token as the wire carries it (base64url), "" for an account-wide record */
export type RecordAd = { kind: string; id: Uint8Array; epoch: number; hlc: string; holds: string };
export type AnswerAd = { key: Uint8Array; epoch: number };

const recordAd = (r: RecordAd) => frame("terno/share/v1", r.kind, r.id, r.epoch, r.hlc, r.holds);
const answerAd = (a: AnswerAd) => frame("terno/share/v1", ANSWER_KIND, a.key, a.epoch);

export const sealRecord = (kSeal: AesKey, ad: RecordAd, plain: Uint8Array) => seal(kSeal, recordAd(ad), plain, RECORD_PAD, RECORD_MAX_BYTES);
export const openRecord = (kSeal: AesKey, ad: RecordAd, sealed: Uint8Array) => open(kSeal, recordAd(ad), sealed);
export const sealAnswer = (kSeal: AesKey, ad: AnswerAd, plain: Uint8Array) => seal(kSeal, answerAd(ad), plain, ANSWER_PAD, ANSWER_MAX_BYTES);
export const openAnswer = (kSeal: AesKey, ad: AnswerAd, sealed: Uint8Array) => open(kSeal, answerAd(ad), sealed);

/** WebCrypto wants bytes on an ArrayBuffer of their own */
const own = (u: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(u);

export function pad(plain: Uint8Array, block: number): Uint8Array {
  const out = new Uint8Array(Math.ceil((4 + plain.length) / block) * block);
  new DataView(out.buffer).setUint32(0, plain.length);
  out.set(plain, 4);
  return out;
}

export function unpad(padded: Uint8Array): Uint8Array | null {
  if (padded.length < 4) return null;
  const length = new DataView(padded.buffer, padded.byteOffset, padded.byteLength).getUint32(0);
  if (4 + length > padded.length) return null;
  for (let i = 4 + length; i < padded.length; i++) if (padded[i] !== 0) return null;
  return padded.slice(4, 4 + length);
}

export async function seal(kSeal: AesKey, ad: Uint8Array, plain: Uint8Array, block: number, max: number): Promise<Uint8Array> {
  const padded = pad(plain, block);
  if (IV_BYTES + padded.length + TAG_BYTES > max) throw new SealTooLarge();
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: own(ad) }, kSeal, own(padded)));
  const out = new Uint8Array(IV_BYTES + ct.length);
  out.set(iv);
  out.set(ct, IV_BYTES);
  return out;
}

export async function open(kSeal: AesKey, ad: Uint8Array, sealed: Uint8Array): Promise<Uint8Array | null> {
  if (sealed.length < IV_BYTES + TAG_BYTES) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: own(sealed.subarray(0, IV_BYTES)), additionalData: own(ad) }, kSeal, own(sealed.subarray(IV_BYTES)));
    return unpad(new Uint8Array(plain));
  } catch {
    return null;
  }
}
