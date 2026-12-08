import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { describe, expect, it } from "vitest";
import dsa from "./__vectors__/acvp-ml-dsa-65.json";
import kem from "./__vectors__/acvp-ml-kem-768.json";

/**
 * Plan 320 §4.2–4.3 (post-quantum, 2026-12-08): the library against NIST's ACVP known answers for the two parameter sets
 * Terno uses, a few of each kind (each group's source is in the fixture, all from one ACVP-Server commit), and the
 * WebCrypto ML-DSA the devices sign with against the same answers. Pairing's and signing's own tests are in
 * pairing.test.ts and crypto.test.ts.
 */

const hex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (b) => parseInt(b, 16));
const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("").toUpperCase();
/** the post-quantum review, A6/G9: the answers' exact revisions (Wycheproof's only for z's norm bound, which ACVP lacks) */
const ACVP_COMMIT = "c719d09ba78c58c8a2083f0967c23fafb2e088bc";
const WYCHEPROOF_COMMIT = "c0cfeee0654850a5f407628a00381e6e685227cd";
/** WebCrypto's ML-DSA parameters with a context (absent: the empty one, as Terno signs) */
const dsaParams = (context: Uint8Array) => (context.length ? { name: "ML-DSA-65", context } : { name: "ML-DSA-65" }) as unknown as Parameters<typeof crypto.subtle.verify>[0];

it("every group comes from the one ACVP-Server commit the fixtures name (z's bound from one Wycheproof commit)", () => {
  for (const fixture of [dsa, kem]) {
    expect(fixture.provenance).toContain(ACVP_COMMIT);
    for (const [name, group] of Object.entries(fixture)) {
      if (name === "provenance") continue;
      const source = (group as { source: string }).source;
      expect(source, name).toContain(name === "zBound" ? `C2SP/wycheproof@${WYCHEPROOF_COMMIT.slice(0, 12)} ` : `usnistgov/ACVP-Server@${ACVP_COMMIT.slice(0, 12)} `);
    }
  }
  expect(dsa.provenance).toContain(WYCHEPROOF_COMMIT);
});

describe("ML-KEM-768 (FIPS 203), ACVP", () => {
  it("key generation from (d, z)", () => {
    for (const t of kem.keyGen.tests) {
      const { publicKey, secretKey } = ml_kem768.keygen(hex(t.d + t.z));
      expect([toHex(publicKey), toHex(secretKey)], `tcId ${t.tcId}`).toEqual([t.ek, t.dk]);
    }
  });

  it("encapsulation with a given m", () => {
    for (const t of kem.encapsulation.tests) {
      const { cipherText, sharedSecret } = ml_kem768.encapsulate(hex(t.ek), hex(t.m));
      expect([toHex(cipherText), toHex(sharedSecret)], `tcId ${t.tcId}`).toEqual([t.c, t.k]);
    }
  });

  it("decapsulation, a modified ciphertext giving the implicit-rejection secret", () => {
    expect(kem.decapsulation.tests.some((t) => !t.testPassed)).toBe(true);
    for (const t of kem.decapsulation.tests) expect(toHex(ml_kem768.decapsulate(hex(t.c), hex(t.dk))), `tcId ${t.tcId}`).toBe(t.k);
  });

  it("an encapsulation key that fails FIPS 203's modulus check is refused", () => {
    for (const t of kem.encapsulationKeyCheck.tests) {
      const run = () => ml_kem768.encapsulate(hex(t.ek));
      if (t.testPassed) expect(run, `tcId ${t.tcId}`).not.toThrow();
      else expect(run, `tcId ${t.tcId}`).toThrow();
    }
  });
});

describe("ML-DSA-65 (FIPS 204), ACVP", () => {
  it("key generation from a seed, in noble and in WebCrypto", async () => {
    for (const t of dsa.keyGen.tests) {
      const { publicKey, secretKey } = ml_dsa65.keygen(hex(t.seed));
      expect([toHex(publicKey), toHex(secretKey)], `tcId ${t.tcId}`).toEqual([t.pk, t.sk]);
      // WebCrypto's "raw-seed" import expands the same key: its signature verifies under the known public key
      const key = await crypto.subtle.importKey("raw-seed", hex(t.seed), { name: "ML-DSA-65" }, false, ["sign"]);
      const message = new TextEncoder().encode("terno");
      expect(ml_dsa65.verify(new Uint8Array(await crypto.subtle.sign({ name: "ML-DSA-65" }, key, message)), message, publicKey)).toBe(true);
    }
  });

  it("signing (pure, external interface), deterministic and hedged; each answer verifies in noble and WebCrypto", async () => {
    for (const t of dsa.sigGenDeterministic.tests) {
      expect(toHex(ml_dsa65.sign(hex(t.message), hex(t.sk), { context: hex(t.context), extraEntropy: false })), `tcId ${t.tcId}`).toBe(t.signature);
    }
    for (const t of dsa.sigGenHedged.tests) {
      expect(toHex(ml_dsa65.sign(hex(t.message), hex(t.sk), { context: hex(t.context), extraEntropy: hex(t.rnd) })), `tcId ${t.tcId}`).toBe(t.signature);
    }
    for (const t of [...dsa.sigGenDeterministic.tests, ...dsa.sigGenHedged.tests]) {
      const [sig, message, pk, context] = [hex(t.signature), hex(t.message), hex(t.pk), hex(t.context)];
      expect(ml_dsa65.verify(sig, message, pk, { context }), `tcId ${t.tcId}`).toBe(true);
      const key = await crypto.subtle.importKey("raw-public", pk, { name: "ML-DSA-65" }, false, ["verify"]);
      expect(await crypto.subtle.verify(dsaParams(context), key, sig, message), `tcId ${t.tcId} (WebCrypto)`).toBe(true);
    }
  });

  it("the post-quantum review, G9: the empty context Terno signs with, as noble and WebCrypto take it with no context given", async () => {
    const empty = [...dsa.sigGenDeterministic.tests, ...dsa.sigGenHedged.tests].filter((t) => t.context === "");
    expect(empty.map((t) => t.tcId)).toEqual([45, 223]);
    const [det, hedged] = [dsa.sigGenDeterministic.tests.find((t) => t.context === "")!, dsa.sigGenHedged.tests.find((t) => t.context === "")!];
    expect(toHex(ml_dsa65.sign(hex(det.message), hex(det.sk), { extraEntropy: false }))).toBe(det.signature);
    expect(toHex(ml_dsa65.sign(hex(hedged.message), hex(hedged.sk), { extraEntropy: hex(hedged.rnd) }))).toBe(hedged.signature);
    for (const t of empty) {
      const key = await crypto.subtle.importKey("raw-public", hex(t.pk), { name: "ML-DSA-65" }, false, ["verify"]);
      expect(ml_dsa65.verify(hex(t.signature), hex(t.message), hex(t.pk)), `tcId ${t.tcId}`).toBe(true);
      expect(await crypto.subtle.verify({ name: "ML-DSA-65" }, key, hex(t.signature), hex(t.message)), `tcId ${t.tcId} (WebCrypto)`).toBe(true);
    }
    // and a modified signature under the empty context is refused
    const refused = dsa.sigVer.tests.find((t) => t.context === "")!;
    expect(refused.testPassed).toBe(false);
    expect(ml_dsa65.verify(hex(refused.signature), hex(refused.message), hex(refused.pk))).toBe(false);
  });

  it("the post-quantum review, G9: z's norm bound (FIPS 204's ‖z‖∞ < γ1 − β): one coefficient under it verifies, one past it doesn't, in noble and WebCrypto", async () => {
    expect(dsa.zBound.tests.map((t) => t.testPassed)).toEqual([true, false]);
    for (const t of dsa.zBound.tests) {
      const [sig, message, pk] = [hex(t.signature), hex(t.message), hex(t.pk)];
      expect(ml_dsa65.verify(sig, message, pk), `tcId ${t.tcId}: ${t.reason}`).toBe(t.testPassed);
      const key = await crypto.subtle.importKey("raw-public", pk, { name: "ML-DSA-65" }, false, ["verify"]);
      expect(await crypto.subtle.verify({ name: "ML-DSA-65" }, key, sig, message), `tcId ${t.tcId} (WebCrypto)`).toBe(t.testPassed);
    }
  });

  it("verification: valid signatures pass, modified messages and signatures fail, in noble and in WebCrypto", async () => {
    expect(dsa.sigVer.tests.filter((t) => !t.testPassed).length).toBeGreaterThan(2);
    // a changed z (within its bound: ACVP's), hint and commitment
    expect(dsa.sigVer.tests.some((t) => !t.testPassed && t.reason === "modified signature - z")).toBe(true);
    for (const t of dsa.sigVer.tests) {
      const [sig, message, pk, context] = [hex(t.signature), hex(t.message), hex(t.pk), hex(t.context)];
      expect(ml_dsa65.verify(sig, message, pk, { context }), `tcId ${t.tcId}: ${t.reason}`).toBe(t.testPassed);
      const key = await crypto.subtle.importKey("raw-public", pk, { name: "ML-DSA-65" }, false, ["verify"]);
      expect(await crypto.subtle.verify(dsaParams(context), key, sig, message), `tcId ${t.tcId} (WebCrypto)`).toBe(t.testPassed);
    }
  });
});
