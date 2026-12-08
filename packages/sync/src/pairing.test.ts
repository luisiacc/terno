import { ristretto255 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256, sha512 } from "@noble/hashes/sha2.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { frame, PAIR_MSG_MAX_BYTES, PAIR_STEP_SENDER, PAIR_STEPS } from "@terno/cloud-protocol";
import { describe, expect, it } from "vitest";
import kemVectors from "./__vectors__/acvp-ml-kem-768.json";
import { concat, deriveIsk, transcriptIr } from "./cpace";
import { hkdf32, newRoot } from "./keys";
import { PairingError, PairJoiner, PairOpener, session, type PairContext } from "./pairing";

const ctx = (over: Partial<PairContext> = {}): PairContext => ({
  code: "482913",
  accountId: "acct_12345678",
  installO: "inst_oooooooo",
  installN: "inst_nnnnnnnn",
  pairingId: "pair_12345678",
  nO: new Uint8Array(16).fill(1),
  nN: new Uint8Array(16).fill(2),
  ...over,
});

const reason = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error instanceof PairingError ? error.reason : error;
  }
  return "no error";
};
const reasonAsync = async (p: Promise<unknown>) => p.then(() => "no error", (error) => (error instanceof PairingError ? error.reason : error));

/** runs O and N through the object's relay as the plan orders it, through both confirmations (N's first) */
function confirmUpTo(o: PairOpener, n: PairJoiner) {
  const ya = n.start();
  const [yb, ...rest] = o.receive(ya.step, ya.data);
  expect(rest).toEqual([]);
  const confirmN = n.receive(yb!.step, yb!.data)!;
  const [confirmO, ...more] = o.receive(confirmN.step, confirmN.data);
  expect(more).toEqual([]);
  expect(n.receive(confirmO!.step, confirmO!.data)).toBeNull();
}

/** N's confirmation for whatever `yb` it was given, handed to O: what O makes of it */
const oTakesN = (o: PairOpener, n: PairJoiner, yb: Uint8Array) => {
  const confirmN = n.receive("yb", yb)!;
  return reason(() => o.receive(confirmN.step, confirmN.data));
};

/** a private field, to see it was wiped */
const field = <T>(o: object, name: string) => (o as Record<string, T>)[name]!;
const zero = (b: Uint8Array) => b.every((x) => x === 0);

const SHARE = 32;
const EK = 1184;
const CT = 1088;
const cat = (a: Uint8Array, b: Uint8Array) => new Uint8Array([...a, ...b]);

describe("plan 320 §4.3: pairing with a 6-digit code (hybrid CPace + ML-KEM-768)", () => {
  it("the right code pairs: both confirmations check out and N gets O's epoch and R", async () => {
    const o = new PairOpener(ctx());
    const n = new PairJoiner(ctx());
    confirmUpTo(o, n);
    const root = newRoot();
    const sealed = await o.sealCommit(3, root);
    expect(await n.openCommit(3, sealed)).toEqual({ epoch: 3, root });
    expect(o.ended && n.ended).toBe(true);
    // single-use: nothing more on either side
    expect(await reasonAsync(o.sealCommit(3, root))).toBe("used");
    expect(reason(() => o.receive("ya", new Uint8Array(32)))).toBe("used");
  });

  it("N's first message is its share and an ML-KEM-768 key, O's its share and a ciphertext to that key, within the wire's bound", () => {
    const o = new PairOpener(ctx());
    const n = new PairJoiner(ctx());
    const ya = n.start();
    expect(ya.data).toHaveLength(SHARE + EK);
    expect(ya.data.length).toBeLessThanOrEqual(PAIR_MSG_MAX_BYTES);
    const [yb] = o.receive(ya.step, ya.data);
    expect(yb!.data.length).toBe(SHARE + CT);
    const confirmN = n.receive(yb!.step, yb!.data)!;
    expect([confirmN.step, confirmN.data.length]).toEqual(["confirmN", 32]);
    expect(o.receive(confirmN.step, confirmN.data).map((m) => [m.step, m.data.length])).toEqual([["confirmO", 32]]);
    // a fresh KEM key per pairing
    expect(new PairJoiner(ctx()).start().data.subarray(SHARE)).not.toEqual(ya.data.subarray(SHARE));
  });

  it("a relay that swaps N's ML-KEM key for its own (to read the KEM secret) is caught by the confirmations", () => {
    const o = new PairOpener(ctx());
    const n = new PairJoiner(ctx());
    const ya = n.start();
    const relay = ml_kem768.keygen();
    const [yb] = o.receive("ya", cat(ya.data.subarray(0, SHARE), relay.publicKey));
    // the relay can open O's ciphertext, but N's transcript has N's own key
    expect(() => ml_kem768.decapsulate(yb!.data.subarray(SHARE), relay.secretKey)).not.toThrow();
    expect(oTakesN(o, n, yb!.data)).toBe("mismatch");
  });

  it("a ciphertext the relay replaced with its own encapsulation, or flipped, is caught by the confirmations", () => {
    for (const forge of [
      (ct: Uint8Array, ek: Uint8Array) => ml_kem768.encapsulate(ek).cipherText,
      (ct: Uint8Array) => {
        const flipped = ct.slice();
        flipped[0]! ^= 1;
        return flipped;
      },
    ]) {
      const o = new PairOpener(ctx());
      const n = new PairJoiner(ctx());
      const ya = n.start();
      const [yb] = o.receive(ya.step, ya.data);
      const forged = cat(yb!.data.subarray(0, SHARE), forge(yb!.data.subarray(SHARE), ya.data.subarray(SHARE)));
      expect(oTakesN(o, n, forged)).toBe("mismatch");
      expect(o.ended).toBe(true);
    }
  });

  it("a malformed ML-KEM key (FIPS 203's modulus check) or a message of the wrong size ends the pairing", () => {
    const bad = kemVectors.encapsulationKeyCheck.tests.find((t) => !t.testPassed)!;
    const badEk = Uint8Array.from(bad.ek.match(/../g)!, (b) => parseInt(b, 16));
    const ya = new PairJoiner(ctx()).start();
    const o = new PairOpener(ctx());
    expect(reason(() => o.receive("ya", cat(ya.data.subarray(0, SHARE), badEk)))).toBe("identity");
    expect(o.ended).toBe(true);
    expect(reason(() => new PairOpener(ctx()).receive("ya", ya.data.subarray(0, SHARE)))).toBe("identity");
    expect(reason(() => new PairOpener(ctx()).receive("ya", cat(ya.data, new Uint8Array(1))))).toBe("identity");
    const n = new PairJoiner(ctx());
    const ya2 = n.start();
    const [yb] = new PairOpener(ctx()).receive(ya2.step, ya2.data);
    expect(reason(() => n.receive("yb", yb!.data.subarray(0, SHARE + CT - 1)))).toBe("identity");
    expect(n.ended).toBe(true);
  });

  it("a wrong code fails at O, which never sends its own confirmation; N refuses one O couldn't make", () => {
    const o = new PairOpener(ctx());
    const n = new PairJoiner(ctx({ code: "482914" }));
    const ya = n.start();
    const [yb] = o.receive(ya.step, ya.data);
    expect(oTakesN(o, n, yb!.data)).toBe("mismatch");
    expect(o.ended).toBe(true);
    // N, its confirmation sent, refuses anything O could send without the code
    expect(reason(() => n.receive("confirmO", new Uint8Array(32)))).toBe("mismatch");
    expect(n.ended).toBe(true);
  });

  it("the post-quantum review, A1/G1: O answers N's share with its own and the ciphertext only; its MAC goes to a joiner that proved the code", () => {
    // the relay's order: N confirms first, O second
    expect(PAIR_STEPS.map((step) => [step, PAIR_STEP_SENDER[step]])).toEqual([
      ["ya", "joiner"],
      ["yb", "opener"],
      ["confirmN", "joiner"],
      ["confirmO", "opener"],
    ]);
    // a lone joiner guessing the code (a stolen session): nothing keyed on K comes back to test other codes against
    const o = new PairOpener(ctx());
    const guess = new PairJoiner(ctx({ code: "000000" }));
    const out = o.receive("ya", guess.start().data);
    expect(out.map((m) => m.step)).toEqual(["yb"]);
    const confirmN = guess.receive("yb", out[0]!.data)!;
    expect(reason(() => o.receive(confirmN.step, confirmN.data))).toBe("mismatch");
    // and O sends nothing more for it: the code is spent
    expect(reason(() => o.receive("confirmN", confirmN.data))).toBe("used");
  });

  it("a share the server substituted, or another pairing's inputs, is caught by the confirmations", async () => {
    // the server swaps N's Ya for its own guess at the code
    const o = new PairOpener(ctx());
    const n = new PairJoiner(ctx());
    n.start();
    const attacker = new PairJoiner(ctx({ code: "111111" }));
    const forged = attacker.start();
    const [yb] = o.receive(forged.step, forged.data);
    expect(oTakesN(o, n, yb!.data)).toBe("mismatch");
    // the same code, but N's view of the installs differs (a relay into another account's pairing)
    const o2 = new PairOpener(ctx());
    const n2 = new PairJoiner(ctx({ installN: "inst_mmmmmmmm" }));
    const ya2 = n2.start();
    const [yb2] = o2.receive(ya2.step, ya2.data);
    expect(oTakesN(o2, n2, yb2!.data)).toBe("mismatch");
    // a commit tampered with on its way doesn't open
    const o3 = new PairOpener(ctx());
    const n3 = new PairJoiner(ctx());
    confirmUpTo(o3, n3);
    const sealed = await o3.sealCommit(1, newRoot());
    sealed[sealed.length - 1]! ^= 1;
    expect(await reasonAsync(n3.openCommit(1, sealed))).toBe("mismatch");
  });

  it("a commit naming another epoch than the sealed one is refused", async () => {
    const o = new PairOpener(ctx());
    const n = new PairJoiner(ctx());
    confirmUpTo(o, n);
    expect(await reasonAsync(n.openCommit(2, await o.sealCommit(1, newRoot())))).toBe("mismatch");
  });

  it("refuses messages out of order and replays, and ends the pairing for good", async () => {
    const o = new PairOpener(ctx());
    expect(reason(() => o.receive("confirmN", new Uint8Array(32)))).toBe("order");
    expect(reason(() => o.receive("ya", new Uint8Array(32)))).toBe("used");

    const o2 = new PairOpener(ctx());
    const n2 = new PairJoiner(ctx());
    const ya = n2.start();
    o2.receive(ya.step, ya.data);
    // the relay replays N's share
    expect(reason(() => o2.receive(ya.step, ya.data))).toBe("order");
    expect(o2.ended).toBe(true);

    const n3 = new PairJoiner(ctx());
    expect(reason(() => n3.receive("yb", new Uint8Array(32)))).toBe("order");
    const n4 = new PairJoiner(ctx());
    n4.start();
    expect(reason(() => n4.start())).toBe("order");
    expect(reason(() => n4.receive("confirmO", new Uint8Array(32)))).toBe("order");
    // O's confirmation can't come before N's
    const o6 = new PairOpener(ctx());
    const n6 = new PairJoiner(ctx());
    const [yb6] = o6.receive("ya", n6.start().data);
    n6.receive("yb", yb6!.data);
    expect(reason(() => o6.receive("confirmO", new Uint8Array(32)))).toBe("order");
    // a commit before the confirmations
    const o5 = new PairOpener(ctx());
    expect(await reasonAsync(o5.sealCommit(1, newRoot()))).toBe("order");
  });

  it("aborts on the identity point and on a share that doesn't decode, on either side, the KEM part well formed", () => {
    const identity = ristretto255.Point.ZERO.toBytes();
    const ek = new PairJoiner(ctx()).start().data.subarray(SHARE);
    const o = new PairOpener(ctx());
    expect(reason(() => o.receive("ya", cat(identity, ek)))).toBe("identity");
    const o2 = new PairOpener(ctx());
    expect(reason(() => o2.receive("ya", cat(new Uint8Array(32).fill(0xff), ek)))).toBe("identity");
    const n = new PairJoiner(ctx());
    const ya = n.start();
    const ct = ml_kem768.encapsulate(ya.data.subarray(SHARE)).cipherText;
    expect(reason(() => n.receive("yb", cat(identity, ct)))).toBe("identity");
    expect(n.ended).toBe(true);
  });

  it("the post-quantum review, G3: K, both confirmations and the commit bind CI and sid themselves, not only through CPace's generator", () => {
    const bytes = (n: number, fill: number) => new Uint8Array(n).fill(fill);
    const [sid, ci, k, ss, ya, ek, yb, ct] = [frame("pair_1", "nO", "nN"), frame("acct", "inst_o", "inst_n"), bytes(32, 3), bytes(32, 4), bytes(32, 5), bytes(1184, 6), bytes(32, 7), bytes(1088, 8)];
    const run = (sidX: Uint8Array, ciX: Uint8Array) => session(sidX, ciX, k.slice(), ss.slice(), ya, ek, yb, ct);
    // the construction, computed apart: ctx = frame(sid, CI, transcript); K = HKDF-SHA-256(ISK ‖ ss, salt SHA-512(ctx))
    const transcript = transcriptIr(ya, ek, yb, ct);
    const ctxBytes = frame(sid, ci, transcript);
    const key = hkdf(sha256, concat(deriveIsk(sid, k, transcript), ss), sha512(ctxBytes), new TextEncoder().encode("terno/pair/v2/session"), 32);
    const s = run(sid, ci);
    expect(s.ctx).toEqual(ctxBytes);
    expect(s.tagO).toEqual(hmac(sha256, hkdf32(key, "terno/pair/v2/confirm-O"), ctxBytes));
    expect(s.tagN).toEqual(hmac(sha256, hkdf32(key, "terno/pair/v2/confirm-N"), ctxBytes));
    expect(s.commitKey).toEqual(hkdf32(key, "terno/pair/v2/commit"));
    // the same point, KEM secret and transcript under another CI or sid: nothing alike
    for (const other of [run(sid, frame("acct", "inst_o", "inst_x")), run(frame("pair_2", "nO", "nN"), ci)]) {
      expect(other.tagO).not.toEqual(s.tagO);
      expect(other.tagN).not.toEqual(s.tagN);
      expect(other.commitKey).not.toEqual(s.commitKey);
    }
  });

  it("the post-quantum review, G6: the joiner's KEM secret is wiped on a failure, and the commit key once the commit is sealed or opened", async () => {
    // a message out of turn before N had used its KEM key
    const n = new PairJoiner(ctx());
    n.start();
    const kem = field<{ secretKey: Uint8Array }>(n, "kem");
    expect(zero(kem.secretKey)).toBe(false);
    expect(reason(() => n.receive("confirmO", new Uint8Array(32)))).toBe("order");
    expect(zero(kem.secretKey)).toBe(true);
    // a share that doesn't decode
    const n2 = new PairJoiner(ctx());
    n2.start();
    const kem2 = field<{ secretKey: Uint8Array }>(n2, "kem");
    expect(reason(() => n2.receive("yb", new Uint8Array(SHARE + CT)))).toBe("identity");
    expect(zero(kem2.secretKey)).toBe(true);
    // a commit sealed and opened: neither side keeps its key; a failed confirmation drops O's
    const o = new PairOpener(ctx());
    const n3 = new PairJoiner(ctx());
    confirmUpTo(o, n3);
    const [keyO, keyN] = [field<{ commitKey: Uint8Array }>(o, "s").commitKey, field<{ commitKey: Uint8Array }>(n3, "s").commitKey];
    const root = newRoot();
    await n3.openCommit(1, await o.sealCommit(1, root));
    expect([zero(keyO), zero(keyN)]).toEqual([true, true]);
    const o4 = new PairOpener(ctx());
    const n4 = new PairJoiner(ctx({ code: "000000" }));
    const [yb4] = o4.receive("ya", n4.start().data);
    const confirmN = n4.receive("yb", yb4!.data)!;
    const keyO4 = field<{ commitKey: Uint8Array }>(o4, "s").commitKey;
    expect(reason(() => o4.receive(confirmN.step, confirmN.data))).toBe("mismatch");
    expect(zero(keyO4)).toBe(true);
  });
});
