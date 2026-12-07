import { ristretto255 } from "@noble/curves/ed25519.js";
import { describe, expect, it } from "vitest";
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

describe("plan 320 §4.3: pairing with a 6-digit code", () => {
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
    o2.receive(ya2.step, ya2.data);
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

  it("aborts on the identity point and on a share that doesn't decode, on either side", () => {
    const identity = ristretto255.Point.ZERO.toBytes();
    const o = new PairOpener(ctx());
    expect(reason(() => o.receive("ya", identity))).toBe("identity");
    const o2 = new PairOpener(ctx());
    expect(reason(() => o2.receive("ya", new Uint8Array(32).fill(0xff)))).toBe("identity");
    const n = new PairJoiner(ctx());
    n.start();
    expect(reason(() => n.receive("yb", identity))).toBe("identity");
    expect(n.ended).toBe(true);
  });
});
