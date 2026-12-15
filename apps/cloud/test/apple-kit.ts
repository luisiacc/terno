/**
 * Plan 372's tests: an App Store of our own. A generated chain shaped as Apple's (a P-384 root, an intermediate with
 * Apple's WWDR marker and a CA's BasicConstraints, a P-256 leaf with the App Store's marker), its root handed to the
 * Worker as APPLE_TEST_ROOT (dev only), and signed transactions, renewal infos and notifications made with it.
 */
import { toBase64Url } from "@terno/cloud-protocol";

const subtle = globalThis.crypto.subtle;

// ───────────── DER, just enough to write certificates ─────────────

function len(n: number): number[] {
  if (n < 0x80) return [n];
  const out: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) out.unshift(v & 0xff);
  return [0x80 | out.length, ...out];
}
const cat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const tlv = (tag: number, ...content: Uint8Array[]) => {
  const body = cat(...content);
  return cat(new Uint8Array([tag, ...len(body.length)]), body);
};
const seq = (...c: Uint8Array[]) => tlv(0x30, ...c);
const set = (...c: Uint8Array[]) => tlv(0x31, ...c);
const explicit = (n: number, ...c: Uint8Array[]) => tlv(0xa0 + n, ...c);
const bool = (v: boolean) => tlv(0x01, new Uint8Array([v ? 0xff : 0]));
const octets = (b: Uint8Array) => tlv(0x04, b);
const bitString = (b: Uint8Array) => tlv(0x03, new Uint8Array([0]), b);
const utf8 = (s: string) => tlv(0x0c, new TextEncoder().encode(s));
function integer(bytes: Uint8Array): Uint8Array {
  let at = 0;
  while (at < bytes.length - 1 && bytes[at] === 0) at++;
  const v = bytes.subarray(at);
  return tlv(0x02, v[0]! & 0x80 ? cat(new Uint8Array([0]), v) : v);
}
function oid(dotted: string): Uint8Array {
  const [a, b, ...rest] = dotted.split(".").map(Number);
  const out = [a! * 40 + b!];
  for (const n of rest) {
    const chunk: number[] = [];
    let v = n;
    do {
      chunk.unshift((v & 0x7f) | (chunk.length ? 0x80 : 0));
      v = Math.floor(v / 128);
    } while (v > 0);
    out.push(...chunk);
  }
  return tlv(0x06, new Uint8Array(out));
}
function utcTime(ms: number): Uint8Array {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return tlv(0x17, new TextEncoder().encode(`${p(d.getUTCFullYear() % 100)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`));
}
const name = (cn: string) => seq(set(seq(oid("2.5.4.3"), utf8(cn))));
const algorithm = (hash: "SHA-256" | "SHA-384") => seq(oid(hash === "SHA-256" ? "1.2.840.10045.4.3.2" : "1.2.840.10045.4.3.3"));
const extension = (id: string, value: Uint8Array, critical = false) => seq(oid(id), ...(critical ? [bool(true)] : []), octets(value));

/** WebCrypto's r‖s as DER's SEQUENCE of two INTEGERs */
function p1363ToDer(sig: Uint8Array): Uint8Array {
  const half = sig.length / 2;
  return seq(integer(sig.subarray(0, half)), integer(sig.subarray(half)));
}

type Curve = "P-256" | "P-384";
interface Key {
  curve: Curve;
  pair: CryptoKeyPair;
  spki: Uint8Array;
}

async function newKey(curve: Curve): Promise<Key> {
  const pair = (await subtle.generateKey({ name: "ECDSA", namedCurve: curve }, true, ["sign", "verify"])) as CryptoKeyPair;
  return { curve, pair, spki: new Uint8Array(await subtle.exportKey("spki", pair.publicKey)) };
}

const DAY = 86_400_000;

export interface CertSpec {
  subject: string;
  key: Key;
  issuer: { name: string; key: Key };
  notBefore?: number;
  notAfter?: number;
  ca?: boolean;
  oids?: string[];
  hash?: "SHA-256" | "SHA-384";
}

let serial = 1;
async function certificate(s: CertSpec): Promise<Uint8Array> {
  const hash = s.hash ?? "SHA-384";
  const extensions = [
    extension("2.5.29.19", seq(...(s.ca ? [bool(true)] : [])), true),
    // Apple's markers carry a NULL
    ...(s.oids ?? []).map((id) => extension(id, new Uint8Array([0x05, 0x00]))),
  ];
  const tbs = seq(
    explicit(0, integer(new Uint8Array([2]))),
    integer(new Uint8Array([0x10, serial++])),
    algorithm(hash),
    name(s.issuer.name),
    seq(utcTime(s.notBefore ?? Date.now() - 365 * DAY), utcTime(s.notAfter ?? Date.now() + 365 * DAY)),
    name(s.subject),
    s.key.spki,
    explicit(3, seq(...extensions)),
  );
  const sig = new Uint8Array(await subtle.sign({ name: "ECDSA", hash }, s.issuer.key.pair.privateKey, new Uint8Array(tbs)));
  return seq(tbs, algorithm(hash), bitString(p1363ToDer(sig)));
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

export const LEAF_OID = "1.2.840.113635.100.6.11.1";
export const INTERMEDIATE_OID = "1.2.840.113635.100.6.2.1";

export interface Store {
  /** the root's DER as base64: APPLE_TEST_ROOT */
  root: string;
  /** a JWS of `payload`, signed by the leaf (or as `o` bends it) */
  sign(payload: Record<string, unknown>, o?: { chain?: string[]; alg?: string; key?: CryptoKey; tamper?: boolean }): Promise<string>;
  /** the chain as x5c, for a test that builds another */
  chain: string[];
  /** make a chain on this store's root with other leaf or intermediate settings */
  chainWith(o: { leaf?: Partial<CertSpec>; intermediate?: Partial<CertSpec> }): Promise<{ chain: string[]; key: CryptoKey }>;
}

/** A root, an intermediate and a leaf as Apple's are made, valid a year either side of now. */
export async function appleStore(): Promise<Store> {
  const rootKey = await newKey("P-384");
  const rootName = "Test Root CA - G3";
  const root = await certificate({ subject: rootName, key: rootKey, issuer: { name: rootName, key: rootKey }, ca: true });
  const make = async (o: { leaf?: Partial<CertSpec>; intermediate?: Partial<CertSpec> } = {}) => {
    const middleKey = await newKey("P-384");
    const leafKey = await newKey("P-256");
    const middleName = o.intermediate?.subject ?? "Test WWDR CA G6";
    const middle = await certificate({ subject: middleName, key: middleKey, issuer: { name: rootName, key: rootKey }, ca: true, oids: [INTERMEDIATE_OID], ...o.intermediate });
    const leaf = await certificate({ subject: "Test App Store Signing", key: leafKey, issuer: { name: middleName, key: middleKey }, oids: [LEAF_OID], ...o.leaf });
    return { chain: [b64(leaf), b64(middle), b64(root)], key: leafKey.pair.privateKey };
  };
  const main = await make();
  return {
    root: b64(root),
    chain: main.chain,
    chainWith: make,
    async sign(payload, o = {}) {
      const enc = (v: unknown) => toBase64Url(new TextEncoder().encode(JSON.stringify(v)));
      const input = `${enc({ alg: o.alg ?? "ES256", x5c: o.chain ?? main.chain })}.${enc(payload)}`;
      const sig = new Uint8Array(await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, o.key ?? main.key, new TextEncoder().encode(input)));
      if (o.tamper) sig[5] = sig[5]! ^ 1;
      return `${input}.${toBase64Url(sig)}`;
    },
  };
}

export const BUNDLE = "dev.terno.mobile";
export const PRODUCT = "app.terno.pro.monthly";

/** a signed transaction's payload as the App Store writes it (JWSTransactionDecodedPayload) */
export function transaction(o: { otx: string; tx?: string; token?: string; purchase?: number; expires?: number; signed?: number; env?: "Sandbox" | "Production"; product?: string; bundle?: string; revoked?: number; reason?: number }): Record<string, unknown> {
  const now = Date.now();
  const purchase = o.purchase ?? now;
  return {
    transactionId: o.tx ?? o.otx,
    originalTransactionId: o.otx,
    bundleId: o.bundle ?? BUNDLE,
    productId: o.product ?? PRODUCT,
    subscriptionGroupIdentifier: "21500000",
    purchaseDate: purchase,
    originalPurchaseDate: purchase,
    expiresDate: o.expires ?? purchase + 30 * DAY,
    quantity: 1,
    type: "Auto-Renewable Subscription",
    ...(o.token ? { appAccountToken: o.token } : {}),
    inAppOwnershipType: "PURCHASED",
    signedDate: o.signed ?? now,
    environment: o.env ?? "Sandbox",
    transactionReason: "PURCHASE",
    storefront: "USA",
    price: 17990,
    currency: "USD",
    ...(o.revoked ? { revocationDate: o.revoked, revocationReason: o.reason ?? 0 } : {}),
  };
}

export function renewal(o: { otx: string; autoRenew?: boolean; grace?: number; signed?: number; env?: "Sandbox" | "Production"; product?: string; next?: string }): Record<string, unknown> {
  return {
    originalTransactionId: o.otx,
    // plan 461: what renews next (a crossgrade changes it before the renewal) and what's held now
    autoRenewProductId: o.next ?? o.product ?? PRODUCT,
    productId: o.product ?? PRODUCT,
    autoRenewStatus: o.autoRenew === false ? 0 : 1,
    ...(o.grace ? { gracePeriodExpiresDate: o.grace } : {}),
    signedDate: o.signed ?? Date.now(),
    environment: o.env ?? "Sandbox",
  };
}

/** a notification V2 (responseBodyV2DecodedPayload), its transaction and renewal info signed inside it */
export async function notification(store: Store, o: { type: string; subtype?: string; uuid?: string; tx?: Record<string, unknown>; renewal?: Record<string, unknown>; signed?: number; env?: "Sandbox" | "Production"; bundle?: string }): Promise<string> {
  return store.sign({
    notificationType: o.type,
    ...(o.subtype ? { subtype: o.subtype } : {}),
    notificationUUID: o.uuid ?? crypto.randomUUID(),
    version: "2.0",
    signedDate: o.signed ?? Date.now(),
    data: {
      bundleId: o.bundle ?? BUNDLE,
      environment: o.env ?? "Sandbox",
      ...(o.tx ? { signedTransactionInfo: await store.sign(o.tx) } : {}),
      ...(o.renewal ? { signedRenewalInfo: await store.sign(o.renewal) } : {}),
    },
  });
}
