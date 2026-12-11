/** Plan 372 revision 4: the App Store's signatures, verified offline (the verifier alone, in Node's WebCrypto). */
import { beforeAll, describe, expect, it } from "vitest";
import { derToP1363, issuedBy, OID, parseCertificate } from "../src/apple/x509";
import { AppleJwsError, rootDer, verifyAppleJws } from "../src/apple/jws";
import { APPLE_ROOT_CA_G3 } from "../src/apple/root";
import { appleStore, INTERMEDIATE_OID, LEAF_OID, transaction, type Store } from "./apple-kit";

const DAY = 86_400_000;
let store: Store;
let root: Uint8Array;
beforeAll(async () => {
  store = await appleStore();
  root = rootDer(APPLE_ROOT_CA_G3, store.root, "dev");
});

const refused = async (jws: string, reason: string, against = root) => {
  const error = await verifyAppleJws(jws, against).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AppleJwsError);
  expect((error as AppleJwsError).reason).toBe(reason);
};

describe("plan 372: Apple Root CA G3, pinned", () => {
  it("is Apple's real root: a self-signed P-384 CA valid 2014–2039, read by the same parser", async () => {
    const der = rootDer(APPLE_ROOT_CA_G3, undefined, "production");
    const cert = parseCertificate(der);
    expect(cert.curve).toBe(OID.p384);
    expect(cert.ca).toBe(true);
    expect(cert.sigAlg).toBe(OID.ecdsaSha384);
    expect(new Date(cert.notBefore).toISOString()).toBe("2014-04-30T18:19:06.000Z");
    expect(new Date(cert.notAfter).toISOString()).toBe("2039-04-30T18:19:06.000Z");
    expect(await issuedBy(cert, cert)).toBe(true);
    const digest = Buffer.from(await crypto.subtle.digest("SHA-256", new Uint8Array(der))).toString("hex").toUpperCase();
    expect(digest).toBe("63343ABFB89A6A03EBB57E9B3F5FA7BE7C4F5C756F3017B3A8C488C3653E9179");
  });

  it("a test root is taken in dev alone", () => {
    expect(rootDer(APPLE_ROOT_CA_G3, store.root, "production")).toEqual(rootDer(APPLE_ROOT_CA_G3, undefined, "dev"));
    expect(rootDer(APPLE_ROOT_CA_G3, store.root, "staging")).toEqual(rootDer(APPLE_ROOT_CA_G3, undefined, "dev"));
  });
});

describe("plan 372: a signed transaction", () => {
  it("verifies through leaf, intermediate and the pinned root, and gives its payload", async () => {
    const payload = transaction({ otx: "2000000001" });
    expect(await verifyAppleJws(await store.sign(payload), root)).toEqual(payload);
  });

  it("is refused signed by another key, tampered, or under another algorithm", async () => {
    const other = await store.chainWith({});
    await refused(await store.sign(transaction({ otx: "1" }), { key: other.key }), "signature");
    await refused(await store.sign(transaction({ otx: "1" }), { tamper: true }), "signature");
    await refused(await store.sign(transaction({ otx: "1" }), { alg: "HS256" }), "algorithm");
    await refused(await store.sign(transaction({ otx: "1" }), { alg: "none" }), "algorithm");
  });

  it("is refused on another root (Apple's real one is not this chain's), or with a chain that isn't three", async () => {
    await refused(await store.sign(transaction({ otx: "1" })), "root", rootDer(APPLE_ROOT_CA_G3, undefined, "production"));
    const theirs = await appleStore();
    await refused(await theirs.sign(transaction({ otx: "1" })), "root");
    await refused(await store.sign(transaction({ otx: "1" }), { chain: store.chain.slice(0, 2) }), "chain");
    await refused(await store.sign(transaction({ otx: "1" }), { chain: [store.chain[0]!, store.chain[0]!, store.chain[2]!] }), "oid");
  });

  it("revision 12: an intermediate or leaf without Apple's marker, or an intermediate that isn't a CA, is refused", async () => {
    const noLeafOid = await store.chainWith({ leaf: { oids: [] } });
    await refused(await store.sign(transaction({ otx: "1" }), noLeafOid), "oid");
    const swapped = await store.chainWith({ leaf: { oids: [INTERMEDIATE_OID] }, intermediate: { oids: [LEAF_OID] } });
    await refused(await store.sign(transaction({ otx: "1" }), swapped), "oid");
    const notCa = await store.chainWith({ intermediate: { ca: false } });
    await refused(await store.sign(transaction({ otx: "1" }), notCa), "chain");
  });

  it("revision 12: a leaf valid when Apple signed it verifies after it expired; one signed outside its dates doesn't", async () => {
    const old = await store.chainWith({ leaf: { notBefore: Date.now() - 400 * DAY, notAfter: Date.now() - 100 * DAY } });
    const signedThen = transaction({ otx: "1", signed: Date.now() - 200 * DAY });
    expect(await verifyAppleJws(await store.sign(signedThen, old), root)).toEqual(signedThen);
    await refused(await store.sign(transaction({ otx: "1" }), old), "expired");
    const future = transaction({ otx: "1", signed: Date.now() + 400 * DAY });
    await refused(await store.sign(future), "expired");
  });

  it("a payload with no signedDate, or bytes that aren't a JWS, are refused", async () => {
    const { signedDate: _, ...undated } = transaction({ otx: "1" });
    await refused(await store.sign(undated), "malformed");
    await refused("a.b", "malformed");
    await refused("x".repeat(40_000), "malformed");
    await refused("eyJhbGciOiJFUzI1NiJ9.e30.AA", "chain");
  });

  it("a DER signature turns into r‖s at the curve's size, short integers padded", () => {
    const der = Uint8Array.from([0x30, 0x07, 0x02, 0x02, 0x00, 0x81, 0x02, 0x01, 0x05]);
    expect([...derToP1363(der, 4)]).toEqual([0, 0, 0, 0x81, 0, 0, 0, 5]);
    expect(() => derToP1363(Uint8Array.from([0x30, 0x03, 0x02, 0x01, 0x80]), 4)).toThrow();
  });
});
