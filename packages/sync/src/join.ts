import { hkdf } from "@noble/hashes/hkdf.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256, sha512 } from "@noble/hashes/sha2.js";
import { ml_kem768_x25519 } from "@noble/post-quantum/hybrid.js";
import { frame } from "@terno/cloud-protocol";
import { ROOT_BYTES } from "./keys";

/**
 * Plan 320 §4.7 item 3: the key handover when a device joins by signing in. N (the joiner) has an X-Wing key pair
 * (draft-connolly-cfrg-xwing-kem-10: ML-KEM-768 and X25519; `ml_kem768_x25519` in `@noble/post-quantum` 0.7.1) and a
 * mailbox secret `cN`; O (a member) encapsulates to N's key and picks its own mailbox secret `M`. `R` is sealed under
 * K = HKDF-SHA-256(ss ‖ cN ‖ M, salt SHA-512(ctx)): Terno's server relays `ek`, `ct` and `sealed` and never sees `cN` or
 * `M`, which travel only through the person's mailbox; the provider sees those and never `ss`. N's X-Wing secret is
 * wiped once `R` is kept, so neither store after the fact opens anything. Pure functions; every input a phone needs to
 * check against is in `__vectors__/join-v1.json`.
 */

export const JOIN_SEED_BYTES = 32;
export const JOIN_NONCE_BYTES = 16;
export const JOIN_ID_BYTES = 16;
export const JOIN_SECRET_BYTES = 32;
export const XWING_EK_BYTES = ml_kem768_x25519.lengths.publicKey!;
export const XWING_CT_BYTES = ml_kem768_x25519.lengths.cipherText!;
const IV_BYTES = 12;
const LABEL = "terno/join/v1";
const utf8 = new TextEncoder();

/** what both sides compute `ctx` from (the object gave each side the other's install, nonce and key or ciphertext) */
export type JoinContext = {
  accountId: string;
  installO: string;
  installN: string;
  joinId: Uint8Array;
  epoch: number;
  nN: Uint8Array;
  nO: Uint8Array;
  ek: Uint8Array;
  ct: Uint8Array;
};

export class JoinError extends Error {
  /** `bind`: a binding didn't match (a key or ciphertext swapped); `open`: `sealed` didn't open; `shape`: a field's size */
  constructor(readonly reason: "bind" | "open" | "shape") {
    super(`join failed: ${reason}`);
    this.name = "JoinError";
  }
}

const own = (u: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(u);

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

function need(b: Uint8Array, n: number): void {
  if (b.length !== n) throw new JoinError("shape");
}

/** N's encapsulation key from its 32-byte seed (the seed is X-Wing's decapsulation key) */
export function joinPublicKey(seed: Uint8Array): Uint8Array {
  need(seed, JOIN_SEED_BYTES);
  return ml_kem768_x25519.keygen(seed).publicKey;
}

/** `proof = HMAC-SHA-256(cN, frame("terno/join/v1/proof", joinId))`: the object keeps it and never sends it back (A3, G11) */
export function joinProof(cN: Uint8Array, joinId: Uint8Array): Uint8Array {
  need(cN, JOIN_SECRET_BYTES);
  return hmac(sha256, cN, frame(`${LABEL}/proof`, joinId));
}

/** `bindN`: N's request in the mailbox names the key, nonce and install the object relays */
export function requestBind(accountId: string, installN: string, joinId: Uint8Array, nN: Uint8Array, ek: Uint8Array): Uint8Array {
  return sha256(frame(`${LABEL}/request`, accountId, installN, joinId, nN, ek));
}

/** `bindO`: O's answer names the ciphertext, nonce and install the object relays */
export function answerBind(accountId: string, installO: string, joinId: Uint8Array, nO: Uint8Array, ct: Uint8Array): Uint8Array {
  return sha256(frame(`${LABEL}/answer`, accountId, installO, joinId, nO, ct));
}

/** a hidden message's `data` (its `X-Terno-Join` header, `@terno/core`'s join-mark) */
export function joinData(kind: "request" | "answer", joinId: Uint8Array, secret: Uint8Array, bind: Uint8Array, expiresAt: number): Uint8Array {
  return frame(LABEL, kind, joinId, secret, bind, expiresAt);
}

/** `ctx = frame("terno/join/v1", accountId, installO, installN, joinId, epoch, nN, nO, ek, ct)` */
export function joinContext(c: JoinContext): Uint8Array {
  return frame(LABEL, c.accountId, c.installO, c.installN, c.joinId, c.epoch, c.nN, c.nO, c.ek, c.ct);
}

/** K = HKDF-SHA-256(ss ‖ cN ‖ M, salt SHA-512(ctx), "terno/join/v1/key"); the inputs it concatenates are wiped */
export function joinKey(ss: Uint8Array, cN: Uint8Array, m: Uint8Array, ctx: Uint8Array): Uint8Array {
  const ikm = new Uint8Array(ss.length + cN.length + m.length);
  ikm.set(ss);
  ikm.set(cN, ss.length);
  ikm.set(m, ss.length + cN.length);
  try {
    return hkdf(sha256, ikm, sha512(ctx), utf8.encode(`${LABEL}/key`), 32);
  } finally {
    ikm.fill(0);
  }
}

async function aes(k: Uint8Array, use: "encrypt" | "decrypt") {
  const raw = own(k);
  k.fill(0);
  try {
    return await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, [use]);
  } finally {
    raw.fill(0);
  }
}

/** frame(epoch, R) back into its parts */
function readRoot(plain: Uint8Array): { epoch: number; root: Uint8Array } | null {
  if (plain.length < 4) return null;
  const view = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
  const epochLen = view.getUint32(0);
  if (plain.length !== 4 + epochLen + 4 + ROOT_BYTES || view.getUint32(4 + epochLen) !== ROOT_BYTES) return null;
  const epochText = new TextDecoder().decode(plain.subarray(4, 4 + epochLen));
  if (!/^[1-9]\d{0,15}$/.test(epochText)) return null;
  return { epoch: Number(epochText), root: plain.slice(8 + epochLen) };
}

/**
 * O's half (steps 5–7): checks `bindN` against what the object relayed (a mismatch means a key was swapped: nothing is
 * sent), encapsulates to `ek` and seals `{ epoch, R }`. `sealed = iv ‖ ciphertext ‖ tag`. `eseed` and `iv` are fixed only
 * by the known-answer test.
 */
export async function sealHandover(
  c: Omit<JoinContext, "ct">,
  o: { cN: Uint8Array; bindN: Uint8Array; m: Uint8Array; root: Uint8Array; eseed?: Uint8Array; iv?: Uint8Array },
): Promise<{ ct: Uint8Array; sealed: Uint8Array; bindO: Uint8Array }> {
  need(c.ek, XWING_EK_BYTES);
  need(c.nN, JOIN_NONCE_BYTES);
  need(c.nO, JOIN_NONCE_BYTES);
  need(c.joinId, JOIN_ID_BYTES);
  need(o.cN, JOIN_SECRET_BYTES);
  need(o.m, JOIN_SECRET_BYTES);
  need(o.root, ROOT_BYTES);
  if (!sameBytes(o.bindN, requestBind(c.accountId, c.installN, c.joinId, c.nN, c.ek))) throw new JoinError("bind");
  let enc: { cipherText: Uint8Array; sharedSecret: Uint8Array };
  try {
    enc = ml_kem768_x25519.encapsulate(c.ek, o.eseed);
  } catch {
    // FIPS 203's modulus check, or X25519's: not a key anyone could decapsulate
    throw new JoinError("shape");
  }
  const full: JoinContext = { ...c, ct: enc.cipherText };
  const ctx = joinContext(full);
  const key = await aes(joinKey(enc.sharedSecret, o.cN, o.m, ctx), "encrypt");
  enc.sharedSecret.fill(0);
  const iv = o.iv ?? crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const plain = own(frame(c.epoch, o.root));
  try {
    const sealedCt = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: own(iv), additionalData: own(ctx) }, key, plain));
    const sealed = new Uint8Array(IV_BYTES + sealedCt.length);
    sealed.set(iv);
    sealed.set(sealedCt, IV_BYTES);
    return { ct: enc.cipherText, sealed, bindO: answerBind(c.accountId, c.installO, c.joinId, c.nO, enc.cipherText) };
  } finally {
    plain.fill(0);
  }
}

/**
 * N's half (steps 8–9): checks `bindO` from O's message against the ciphertext and nonce the object relayed, then
 * decapsulates with its seed and opens `sealed`, which must name the epoch the object said. The caller wipes the seed only
 * once `R` is kept (A6).
 */
export async function openHandover(c: JoinContext, o: { seed: Uint8Array; cN: Uint8Array; m: Uint8Array; bindO: Uint8Array; sealed: Uint8Array }): Promise<{ epoch: number; root: Uint8Array }> {
  need(c.ct, XWING_CT_BYTES);
  need(o.seed, JOIN_SEED_BYTES);
  need(o.cN, JOIN_SECRET_BYTES);
  need(o.m, JOIN_SECRET_BYTES);
  if (!sameBytes(o.bindO, answerBind(c.accountId, c.installO, c.joinId, c.nO, c.ct))) throw new JoinError("bind");
  if (o.sealed.length <= IV_BYTES + 16) throw new JoinError("shape");
  const ss = ml_kem768_x25519.decapsulate(c.ct, o.seed);
  const ctx = joinContext(c);
  const key = await aes(joinKey(ss, o.cN, o.m, ctx), "decrypt");
  ss.fill(0);
  let plain: Uint8Array;
  try {
    plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: own(o.sealed.subarray(0, IV_BYTES)), additionalData: own(ctx) }, key, own(o.sealed.subarray(IV_BYTES))));
  } catch {
    throw new JoinError("open");
  }
  const got = readRoot(plain);
  plain.fill(0);
  if (!got || got.epoch !== c.epoch) {
    got?.root.fill(0);
    throw new JoinError("open");
  }
  return got;
}
