import { ristretto255, ristretto255_hasher } from "@noble/curves/ed25519.js";
import { bytesToNumberLE } from "@noble/curves/utils.js";
import { sha512 } from "@noble/hashes/sha2.js";

/**
 * draft-irtf-cfrg-cpace (checked against -21), the ristretto255-SHA-512 suite: the generator is RFC 9496's element
 * derivation of SHA-512 over the draft's generator string (not RFC 9380's hash_to_curve), scalars are 252-bit
 * little-endian, and a share that doesn't decode or makes the identity aborts. The draft's test vectors are in
 * cpace.test.ts. Plan 320 §4.3 builds pairing on these (pairing.ts).
 */

export type RistrettoPoint = InstanceType<typeof ristretto255.Point>;

const utf8 = new TextEncoder();
export const CPACE_DSI = utf8.encode("CPaceRistretto255");
const DSI_ISK = utf8.encode("CPaceRistretto255_ISK");
/** SHA-512's input block */
const SHA512_BLOCK = 128;

/** LEB128 length, then the bytes (A.1.1) */
export function prependLen(data: Uint8Array): Uint8Array {
  const len: number[] = [];
  let n = data.length;
  do {
    len.push(n < 128 ? n : (n & 0x7f) | 0x80);
    n = Math.floor(n / 128);
  } while (n > 0);
  const out = new Uint8Array(len.length + data.length);
  out.set(len);
  out.set(data, len.length);
  return out;
}

export const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

export const lvCat = (...parts: Uint8Array[]): Uint8Array => concat(...parts.map(prependLen));

/** A.2: DSI and PRS zero-padded to fill the hash's first block, then CI and sid */
export function generatorString(dsi: Uint8Array, prs: Uint8Array, ci: Uint8Array, sid: Uint8Array, sInBytes = SHA512_BLOCK): Uint8Array {
  const zpad = Math.max(0, sInBytes - 1 - prependLen(prs).length - prependLen(dsi).length);
  return lvCat(dsi, prs, new Uint8Array(zpad), ci, sid);
}

/** §8.3: the generator for a password (PRS), channel identifier (CI) and session id */
export function calculateGenerator(prs: Uint8Array, ci: Uint8Array, sid: Uint8Array): RistrettoPoint {
  return ristretto255_hasher.deriveToCurve!(sha512(generatorString(CPACE_DSI, prs, ci, sid)));
}

/** §8.3's recommended sampling: 32 random bytes with the bits above 252 cleared, little-endian (never zero) */
export function sampleScalar(): bigint {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    bytes[31] = bytes[31]! & 0x0f;
    const y = bytesToNumberLE(bytes);
    if (y !== 0n) return y;
  }
}

export const scalarFromBytes = (le: Uint8Array): bigint => bytesToNumberLE(le);

export const scalarMult = (y: bigint, g: RistrettoPoint): Uint8Array => g.multiply(y).toBytes();

/** y·X for an encoded X, or null (the draft's G.I) when X doesn't decode or the result is the identity */
export function scalarMultVfy(y: bigint, encoded: Uint8Array): Uint8Array | null {
  let point: RistrettoPoint;
  try {
    point = ristretto255.Point.fromBytes(encoded);
  } catch {
    return null;
  }
  if (point.is0()) return null;
  const k = point.multiply(y);
  return k.is0() ? null : k.toBytes();
}

/** the initiator-responder transcript (A.3.4) */
export const transcriptIr = (ya: Uint8Array, adA: Uint8Array, yb: Uint8Array, adB: Uint8Array): Uint8Array => concat(lvCat(ya, adA), lvCat(yb, adB));

/** §7.2: ISK = SHA-512(lv_cat(DSI ‖ "_ISK", sid, K) ‖ transcript) */
export const deriveIsk = (sid: Uint8Array, k: Uint8Array, transcript: Uint8Array): Uint8Array => sha512(concat(lvCat(DSI_ISK, sid, k), transcript));
