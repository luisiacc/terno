import { ristretto255 } from "@noble/curves/ed25519.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { PAIR_MSG_MAX_BYTES } from "@terno/cloud-protocol";
import { describe, expect, it } from "vitest";
import kemVectors from "./__vectors__/acvp-ml-kem-768.json";
import { newRoot } from "./keys";
import { PairingError, PairJoiner, PairOpener, type PairContext } from "./pairing";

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

/** runs O and N through the object's relay as the plan orders it, up to N's confirmation */
function confirmUpTo(o: PairOpener, n: PairJoiner) {
  const ya = n.start();
  const [yb, confirmO] = o.receive(ya.step, ya.data);
  expect(n.receive(yb!.step, yb!.data)).toBeNull();
  const confirmN = n.receive(confirmO!.step, confirmO!.data)!;
  expect(o.receive(confirmN.step, confirmN.data)).toEqual([]);
}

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
    const [yb, confirmO] = o.receive(ya.step, ya.data);
    expect([yb!.data.length, confirmO!.data.length]).toEqual([SHARE + CT, 32]);
    // a fresh KEM key per pairing
    expect(new PairJoiner(ctx()).start().data.subarray(SHARE)).not.toEqual(ya.data.subarray(SHARE));
  });

  it("a relay that swaps N's ML-KEM key for its own (to read the KEM secret) is caught by the confirmations", () => {
    const o = new PairOpener(ctx());
    const n = new PairJoiner(ctx());
    const ya = n.start();
    const relay = ml_kem768.keygen();
    const [yb, confirmO] = o.receive("ya", cat(ya.data.subarray(0, SHARE), relay.publicKey));
    // the relay can open O's ciphertext, but N's transcript has N's own key
    expect(() => ml_kem768.decapsulate(yb!.data.subarray(SHARE), relay.secretKey)).not.toThrow();
    n.receive(yb!.step, yb!.data);
    expect(reason(() => n.receive(confirmO!.step, confirmO!.data))).toBe("mismatch");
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
      const [yb, confirmO] = o.receive(ya.step, ya.data);
      const forged = cat(yb!.data.subarray(0, SHARE), forge(yb!.data.subarray(SHARE), ya.data.subarray(SHARE)));
      expect(n.receive("yb", forged)).toBeNull();
      expect(reason(() => n.receive(confirmO!.step, confirmO!.data))).toBe("mismatch");
      expect(n.ended).toBe(true);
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

  it("a wrong code fails both confirmations: N refuses O's, and O refuses one N couldn't make", () => {
    const o = new PairOpener(ctx());
    const n = new PairJoiner(ctx({ code: "482914" }));
    const ya = n.start();
    const [yb, confirmO] = o.receive(ya.step, ya.data);
    n.receive(yb!.step, yb!.data);
    expect(reason(() => n.receive(confirmO!.step, confirmO!.data))).toBe("mismatch");
    expect(n.ended).toBe(true);
    // what N would have sent with its own key: a pairing N2 with the wrong code, against O2
    const o2 = new PairOpener(ctx());
    const n2 = new PairJoiner(ctx({ code: "000000" }));
    const ya2 = n2.start();
    const [yb2, confirmO2] = o2.receive(ya2.step, ya2.data);
    n2.receive(yb2!.step, yb2!.data);
    expect(reason(() => n2.receive(confirmO2!.step, confirmO2!.data))).toBe("mismatch");
    expect(reason(() => o2.receive("confirmN", new Uint8Array(32)))).toBe("mismatch");
  });

  it("a share the server substituted, or another pairing's inputs, is caught by the confirmations", async () => {
    // the server swaps N's Ya for its own guess at the code
    const o = new PairOpener(ctx());
    const n = new PairJoiner(ctx());
    n.start();
    const attacker = new PairJoiner(ctx({ code: "111111" }));
    const forged = attacker.start();
    const [yb, confirmO] = o.receive(forged.step, forged.data);
    n.receive(yb!.step, yb!.data);
    expect(reason(() => n.receive(confirmO!.step, confirmO!.data))).toBe("mismatch");
    // the same code, but N's view of the installs differs (a relay into another account's pairing)
    const o2 = new PairOpener(ctx());
    const n2 = new PairJoiner(ctx({ installN: "inst_mmmmmmmm" }));
    const ya2 = n2.start();
    const [yb2, confirmO2] = o2.receive(ya2.step, ya2.data);
    n2.receive(yb2!.step, yb2!.data);
    expect(reason(() => n2.receive(confirmO2!.step, confirmO2!.data))).toBe("mismatch");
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
});
