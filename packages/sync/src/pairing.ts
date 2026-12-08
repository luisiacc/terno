import { hkdf } from "@noble/hashes/hkdf.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { frame, type PairStep } from "@terno/cloud-protocol";
import { calculateGenerator, concat, deriveIsk, sampleScalar, scalarMult, scalarMultVfy, transcriptIr } from "./cpace";
import { hkdf32, ROOT_BYTES } from "./keys";

/**
 * Plan 320 §4.3 steps 3–5: adding a device with a 6-digit code over hybrid CPace + ML-KEM-768, relayed by the object. N
 * (the joiner) is CPace's initiator: N → Ya with an ML-KEM encapsulation key `ek`; O → Yb with a ciphertext `ct` to
 * `ek`, then O's confirmation; N → its confirmation; O → the commit, `{ epoch, R }` sealed under a key from K. `ek` and
 * `ct` are CPace's associated data, so ISK covers them, and K = HKDF(ISK ‖ ss): someone who recorded the pairing and later
 * has a quantum computer (discrete logs, then all 10⁶ codes offline) still needs ML-KEM's `ss` to reach R (2026-12-08).
 * Each side is a single-use object that takes exactly one step per message it receives and fixes its transcript before it
 * answers; anything out of order, a replay, the identity point, a malformed key or ciphertext, or a confirmation that
 * doesn't match ends it for good (the code is spent after one attempt).
 */

export type PairContext = {
  /** the code O shows and N types, the CPace password */
  code: string;
  accountId: string;
  installO: string;
  installN: string;
  pairingId: string;
  nO: Uint8Array;
  nN: Uint8Array;
};

/** `mismatch`: the code (or a share, key or ciphertext) differed; `identity`: a share was the identity or didn't decode, or a message wasn't its step's shape; `order`: a message out of turn; `used`: the object already ended */
export type PairFailure = "mismatch" | "identity" | "order" | "used";
export class PairingError extends Error {
  constructor(readonly reason: PairFailure) {
    super(`pairing failed: ${reason}`);
    this.name = "PairingError";
  }
}

export type Outgoing = { step: PairStep; data: Uint8Array };
export type Committed = { epoch: number; root: Uint8Array };

const utf8 = new TextEncoder();
const IV_BYTES = 12;
const SHARE_BYTES = 32;
/** `ya` and `yb`: a CPace share, then ML-KEM-768's encapsulation key or ciphertext */
const YA_BYTES = SHARE_BYTES + ml_kem768.lengths.publicKey!;
const YB_BYTES = SHARE_BYTES + ml_kem768.lengths.cipherText!;

/** CI binds the account and both installs; sid the pairing and both nonces (`frame`'s length prefixes keep them apart) */
const cpaceInputs = (c: PairContext) => ({
  prs: utf8.encode(c.code),
  ci: frame(c.accountId, c.installO, c.installN),
  sid: frame(c.pairingId, c.nO, c.nN),
});

/** what both sides hold once the shares are exchanged: the confirmation tags and the commit key */
type Session = { transcript: Uint8Array; tagO: Uint8Array; tagN: Uint8Array; commitKey: Uint8Array };

/**
 * `k` is CPace's point, `ss` ML-KEM's shared secret; the transcript carries `ek` and `ct` as each share's associated data.
 * K = HKDF-SHA-256(ISK ‖ ss, salt SHA-256(transcript)), and every key after it comes from K, so the confirmations catch a
 * substituted `ek` or `ct` as they catch a substituted share.
 */
function session(sid: Uint8Array, k: Uint8Array, ss: Uint8Array, ya: Uint8Array, ek: Uint8Array, yb: Uint8Array, ct: Uint8Array): Session {
  const transcript = transcriptIr(ya, ek, yb, ct);
  const isk = deriveIsk(sid, k, transcript);
  const ikm = concat(isk, ss);
  const key = hkdf(sha256, ikm, sha256(transcript), utf8.encode("terno/pair/v2/session"), 32);
  const s = {
    transcript,
    tagO: hmac(sha256, hkdf32(key, "terno/pair/v2/confirm-O"), transcript),
    tagN: hmac(sha256, hkdf32(key, "terno/pair/v2/confirm-N"), transcript),
    commitKey: hkdf32(key, "terno/pair/v2/commit"),
  };
  for (const secret of [isk, ss, ikm, key]) secret.fill(0);
  return s;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

const own = (u: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(u);
const aesKey = (raw: Uint8Array, use: "encrypt" | "decrypt") => crypto.subtle.importKey("raw", own(raw), { name: "AES-GCM" }, false, [use]);

/** a pairing side's shared machinery: a state, and ending for good on any failure */
abstract class Side<S extends string> {
  protected abstract state: S | "failed" | "done";

  protected fail(reason: PairFailure): never {
    this.state = "failed";
    throw new PairingError(reason);
  }

  protected expect(state: S, step: PairStep, got: PairStep) {
    if (this.state === "failed" || this.state === "done") throw new PairingError("used");
    if (this.state !== state || step !== got) this.fail("order");
  }

  /** ended, either way: a new pairing needs a new object (and a new code) */
  get ended(): boolean {
    return this.state === "failed" || this.state === "done";
  }
}

/** N, the device being added: `start` once, then each message from O through `receive`, then `openCommit`. */
export class PairJoiner extends Side<"new" | "sentYa" | "haveSession" | "confirmed"> {
  protected state: "new" | "sentYa" | "haveSession" | "confirmed" | "failed" | "done" = "new";
  private ctx: PairContext | null;
  private y: bigint | null = null;
  private ya: Uint8Array | null = null;
  /** ML-KEM-768's pair, made for this pairing alone */
  private kem: { publicKey: Uint8Array; secretKey: Uint8Array } | null = null;
  private s: Session | null = null;

  constructor(ctx: PairContext) {
    super();
    this.ctx = ctx;
  }

  start(): Outgoing {
    if (this.state !== "new" || !this.ctx) throw new PairingError(this.ended ? "used" : "order");
    const { prs, ci, sid } = cpaceInputs(this.ctx);
    this.y = sampleScalar();
    this.ya = scalarMult(this.y, calculateGenerator(prs, ci, sid));
    this.kem = ml_kem768.keygen();
    this.state = "sentYa";
    return { step: "ya", data: concat(this.ya, this.kem.publicKey) };
  }

  /** O's `yb` (nothing to send back), then O's `confirmO` (answered with N's confirmation) */
  receive(step: PairStep, data: Uint8Array): Outgoing | null {
    if (this.state === "sentYa") {
      this.expect("sentYa", "yb", step);
      const kem = this.kem!;
      this.kem = null;
      const k = data.length === YB_BYTES ? scalarMultVfy(this.y!, data.subarray(0, SHARE_BYTES)) : null;
      this.y = null;
      if (!k) {
        kem.secretKey.fill(0);
        this.fail("identity");
      }
      const ct = data.slice(SHARE_BYTES);
      // a ciphertext someone changed decapsulates to an unrelated secret (implicit rejection): the confirmations catch it
      const ss = ml_kem768.decapsulate(ct, kem.secretKey);
      kem.secretKey.fill(0);
      this.s = session(cpaceInputs(this.ctx!).sid, k, ss, this.ya!, kem.publicKey, data.slice(0, SHARE_BYTES), ct);
      this.ctx = null;
      this.state = "haveSession";
      return null;
    }
    this.expect("haveSession", "confirmO", step);
    if (!sameBytes(data, this.s!.tagO)) this.fail("mismatch");
    this.state = "confirmed";
    return { step: "confirmN", data: this.s!.tagN };
  }

  /** the account key O sealed, once both confirmations checked out; `epoch` is the one the commit names */
  async openCommit(epoch: number, sealed: Uint8Array): Promise<Committed> {
    if (this.state !== "confirmed") throw new PairingError(this.ended ? "used" : "order");
    const s = this.s!;
    this.state = "done";
    this.s = null;
    try {
      const key = await aesKey(s.commitKey, "decrypt");
      const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: own(sealed.subarray(0, IV_BYTES)), additionalData: own(s.transcript) }, key, own(sealed.subarray(IV_BYTES))));
      const committed = readCommit(plain);
      if (committed && committed.epoch === epoch) return committed;
    } catch {
      // falls through: a commit that doesn't open is a mismatch
    }
    throw new PairingError("mismatch");
  }
}

/** O, the device that has R: N's `ya` (answered with `yb` and O's confirmation), N's `confirmN`, then `sealCommit`. */
export class PairOpener extends Side<"open" | "sentConfirm" | "confirmed"> {
  protected state: "open" | "sentConfirm" | "confirmed" | "failed" | "done" = "open";
  private ctx: PairContext | null;
  private s: Session | null = null;

  constructor(ctx: PairContext) {
    super();
    this.ctx = ctx;
  }

  receive(step: PairStep, data: Uint8Array): Outgoing[] {
    if (this.state === "open") {
      this.expect("open", "ya", step);
      const { prs, ci, sid } = cpaceInputs(this.ctx!);
      this.ctx = null;
      if (data.length !== YA_BYTES) this.fail("identity");
      const ya = data.slice(0, SHARE_BYTES);
      const ek = data.slice(SHARE_BYTES);
      const y = sampleScalar();
      const yb = scalarMult(y, calculateGenerator(prs, ci, sid));
      const k = scalarMultVfy(y, ya);
      if (!k) this.fail("identity");
      let encapsulated: { cipherText: Uint8Array; sharedSecret: Uint8Array };
      try {
        // FIPS 203's input check: a key whose coefficients aren't reduced is refused
        encapsulated = ml_kem768.encapsulate(ek);
      } catch {
        this.fail("identity");
      }
      this.s = session(sid, k, encapsulated.sharedSecret, ya, ek, yb, encapsulated.cipherText);
      this.state = "sentConfirm";
      return [
        { step: "yb", data: concat(yb, encapsulated.cipherText) },
        { step: "confirmO", data: this.s.tagO },
      ];
    }
    this.expect("sentConfirm", "confirmN", step);
    if (!sameBytes(data, this.s!.tagN)) this.fail("mismatch");
    this.state = "confirmed";
    return [];
  }

  /** only after N's confirmation checked out (and O's seeding push, §5.4): the commit `pair/commit` carries */
  async sealCommit(epoch: number, root: Uint8Array): Promise<Uint8Array> {
    if (this.state !== "confirmed") throw new PairingError(this.ended ? "used" : "order");
    if (root.length !== ROOT_BYTES) throw new RangeError("the account key is 32 bytes");
    const s = this.s!;
    this.state = "done";
    this.s = null;
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: own(s.transcript) }, await aesKey(s.commitKey, "encrypt"), own(frame(epoch, root))));
    const out = new Uint8Array(IV_BYTES + ct.length);
    out.set(iv);
    out.set(ct, IV_BYTES);
    return out;
  }
}

/** frame(epoch, R) back into its parts */
function readCommit(plain: Uint8Array): Committed | null {
  const view = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
  if (plain.length < 4) return null;
  const epochLen = view.getUint32(0);
  if (plain.length !== 4 + epochLen + 4 + ROOT_BYTES || view.getUint32(4 + epochLen) !== ROOT_BYTES) return null;
  const epochText = new TextDecoder().decode(plain.subarray(4, 4 + epochLen));
  if (!/^[1-9]\d{0,15}$/.test(epochText)) return null;
  return { epoch: Number(epochText), root: plain.slice(8 + epochLen) };
}
