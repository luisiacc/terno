import { writeFileSync } from "node:fs";
import { ml_kem768_x25519 } from "@noble/post-quantum/hybrid.js";
import { isJoinEnvelope, parseJoinHeader } from "@terno/core";
import { describe, expect, it } from "vitest";
import vectors from "./__vectors__/join-v1.json";
import xwing from "./__vectors__/xwing-draft10.json";
import { answerBind, joinContext, joinData, JoinError, joinProof, joinPublicKey, openHandover, requestBind, sealHandover, type JoinContext } from "./join";
import { checkJoinVectors, computeJoinVectors, fromBase64, toBase64, toHex, type JoinVectors } from "./join-vectors";

/**
 * Plan 320 §4.7 item 3 and item 10: the join's handover against X-Wing's own vectors and Terno's canonical ones
 * (`__vectors__/join-v1.json`, language-neutral: a phone client's tests read the same file). `WRITE_JOIN_VECTORS=1`
 * rewrites that file from its fixed inputs (only when the protocol changes on purpose).
 */

const hex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (b) => parseInt(b, 16));
const fill = (n: number, v: number) => new Uint8Array(n).fill(v);

describe("X-Wing (draft-connolly-cfrg-xwing-kem-10, Appendix C) in @noble/post-quantum 0.7.1", () => {
  it("keygen, encapsulation and decapsulation give the draft's answers", () => {
    expect(xwing.vectors).toHaveLength(3);
    for (const v of xwing.vectors) {
      const keys = ml_kem768_x25519.keygen(hex(v.seed));
      expect(toHex(keys.secretKey)).toBe(v.sk);
      expect(toHex(keys.publicKey)).toBe(v.pk);
      const enc = ml_kem768_x25519.encapsulate(hex(v.pk), hex(v.eseed));
      expect(toHex(enc.cipherText)).toBe(v.ct);
      expect(toHex(enc.sharedSecret)).toBe(v.ss);
      expect(toHex(ml_kem768_x25519.decapsulate(hex(v.ct), hex(v.sk)))).toBe(v.ss);
    }
  });
});

/** the canonical inputs, as the file keeps them */
const inputs = {
  accountId: "acct_join_vectors",
  installO: "inst_member_o",
  installN: "inst_joiner_n",
  address: "alice@example.com",
  joinId: fill(16, 0x11),
  nN: fill(16, 0x22),
  nO: fill(16, 0x33),
  seed: fill(32, 0x44),
  eseed: fill(64, 0x55),
  cN: fill(32, 0x66),
  m: fill(32, 0x77),
  root: fill(32, 0x88),
  iv: fill(12, 0x99),
  epoch: 3,
  expiresAt: 1_812_345_678_000,
  date: 1_812_259_278_000,
};
const hexInputs = Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, v instanceof Uint8Array ? toHex(v) : v])) as JoinVectors["inputs"];

describe("the join's canonical vectors (join-v1.json)", () => {
  // plan 384 §3: computed by the same runner the phone runs in Hermes (join-vectors.ts), no Node in it
  it("every value from the fixed inputs, byte for byte", async () => {
    const out = await computeJoinVectors(hexInputs);
    if (process.env.WRITE_JOIN_VECTORS === "1") writeFileSync(new URL("./__vectors__/join-v1.json", import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
    expect(out).toEqual(vectors);
  });

  it("the runner's own check passes here: both messages parse to the fields the vectors list, only for the account's own address, and N opens what O sealed", async () => {
    expect(await checkJoinVectors(vectors as JoinVectors)).toEqual([]);
    // it does notice: one changed output, one changed parse
    const wrong = structuredClone(vectors) as JoinVectors;
    wrong.outputs.proof = wrong.outputs.proof.replace(/^../, "00");
    wrong.parsed.answer.expiresAt += 1;
    expect(await checkJoinVectors(wrong)).toEqual(["output proof", "parse answer"]);
  });

  it("its base64 is Node's", () => {
    for (const n of [0, 1, 2, 3, 4, 5, 64, 1000]) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) & 255);
      expect(toBase64(b)).toBe(Buffer.from(b).toString("base64"));
      expect(fromBase64(toBase64(b))).toEqual(b);
    }
  });
});

describe("the handover's checks", () => {
  const i = inputs;
  const setup = async () => {
    const ek = joinPublicKey(i.seed);
    const bindN = requestBind(i.accountId, i.installN, i.joinId, i.nN, ek);
    const base = { accountId: i.accountId, installO: i.installO, installN: i.installN, joinId: i.joinId, epoch: i.epoch, nN: i.nN, nO: i.nO, ek };
    const s = await sealHandover(base, { cN: i.cN, bindN, m: i.m, root: i.root });
    return { ek, bindN, base, ...s, c: { ...base, ct: s.ct } as JoinContext };
  };
  const open = (c: JoinContext, o: Partial<{ seed: Uint8Array; cN: Uint8Array; m: Uint8Array; bindO: Uint8Array; sealed: Uint8Array }>, s: { bindO: Uint8Array; sealed: Uint8Array }) =>
    openHandover(c, { seed: i.seed, cN: i.cN, m: i.m, bindO: s.bindO, sealed: s.sealed, ...o });

  it("ctx changes with each of its fields", () => {
    const base: JoinContext = { accountId: "a", installO: "o", installN: "n", joinId: fill(16, 1), epoch: 1, nN: fill(16, 2), nO: fill(16, 3), ek: fill(4, 4), ct: fill(4, 5) };
    const seen = new Set([toHex(joinContext(base))]);
    const changes: Partial<JoinContext>[] = [{ accountId: "b" }, { installO: "p" }, { installN: "m" }, { joinId: fill(16, 9) }, { epoch: 2 }, { nN: fill(16, 9) }, { nO: fill(16, 9) }, { ek: fill(4, 9) }, { ct: fill(4, 9) }];
    for (const c of changes) seen.add(toHex(joinContext({ ...base, ...c })));
    expect(seen.size).toBe(changes.length + 1);
  });

  it("each mailbox secret, and the KEM's, is needed: one wrong or missing fails the open", async () => {
    const s = await setup();
    await expect(open(s.c, { cN: fill(32, 1) }, s)).rejects.toMatchObject({ reason: "open" });
    await expect(open(s.c, { m: fill(32, 1) }, s)).rejects.toMatchObject({ reason: "open" });
    await expect(open(s.c, { seed: fill(32, 1) }, s)).rejects.toMatchObject({ reason: "open" });
    expect((await open(s.c, {}, s)).root).toEqual(i.root);
  });

  it("a swapped ek is caught by bindN before O answers; a swapped ct, install or epoch by N", async () => {
    const s = await setup();
    const other = joinPublicKey(fill(32, 0xab));
    await expect(sealHandover({ ...s.base, ek: other }, { cN: i.cN, bindN: s.bindN, m: i.m, root: i.root })).rejects.toMatchObject({ reason: "bind" });
    const forged = await sealHandover({ ...s.base, ek: other }, { cN: i.cN, bindN: requestBind(i.accountId, i.installN, i.joinId, i.nN, other), m: i.m, root: i.root });
    // the relay's own ciphertext, toward N: bindO names O's
    await expect(open({ ...s.c, ct: forged.ct }, {}, s)).rejects.toMatchObject({ reason: "bind" });
    await expect(open({ ...s.c, installO: "inst_relay" }, {}, s)).rejects.toMatchObject({ reason: "bind" });
    await expect(open({ ...s.c, epoch: 4 }, {}, s)).rejects.toMatchObject({ reason: "open" });
    // a planted answer (Terno's own M′ mailed in, its own sealed): bindO it can forge, the open it can't without cN
    const planted = await sealHandover(s.base, { cN: fill(32, 0xee), bindN: s.bindN, m: fill(32, 0xef), root: fill(32, 1) });
    await expect(open({ ...s.c, ct: planted.ct }, { bindO: planted.bindO, sealed: planted.sealed, m: fill(32, 0xef) }, planted)).rejects.toMatchObject({ reason: "open" });
  });

  it("an answer from another join never opens (a fresh ek per join)", async () => {
    const s = await setup();
    const other = await sealHandover({ ...s.base, joinId: fill(16, 0x12) }, { cN: i.cN, bindN: requestBind(i.accountId, i.installN, fill(16, 0x12), i.nN, s.ek), m: i.m, root: i.root });
    await expect(open(s.c, { bindO: s.bindO, sealed: other.sealed }, s)).rejects.toBeInstanceOf(JoinError);
  });

  it("the proof is a one-way value of cN under its own label, never K's input", () => {
    expect(toHex(joinProof(i.cN, i.joinId))).not.toBe(toHex(joinProof(i.cN, fill(16, 0x12))));
    expect(answerBind("a", "o", i.joinId, i.nO, fill(4, 1))).toHaveLength(32);
    expect(() => joinProof(fill(31, 1), i.joinId)).toThrow(JoinError);
  });

  it("the header core parses is the one the data frames", () => {
    const data = joinData("request", i.joinId, i.cN, fill(32, 2), i.expiresAt);
    expect(parseJoinHeader(`v1; kind=request; id=${Buffer.from(i.joinId).toString("base64url")}; data=${Buffer.from(data).toString("base64url")}`)?.expiresAt).toBe(i.expiresAt);
    expect(isJoinEnvelope({ joinHeader: null, from: { name: "", email: i.address }, to: [{ name: "", email: i.address }] }, i.address)).toBe(false);
  });
});
