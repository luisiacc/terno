import { fromBase64Url } from "@terno/cloud-protocol";
import { sameBytes } from "./der";
import { issuedBy, parseCertificate, publicKeyOf, validAt, type Certificate } from "./x509";

/**
 * Plan 372 §3 and revision 4: an App Store signed payload (a transaction, a renewal's info, a notification) verified
 * offline, as Apple's own server library does without its online checks: the header's x5c chain is leaf, intermediate
 * and Apple Root CA G3 (pinned, byte for byte), each issued by the next and valid at the payload's `signedDate`; the
 * leaf and the intermediate carry Apple's marker extensions and the intermediate is a CA; the algorithm is ES256 and the
 * leaf's key signed the payload. Anything else is `AppleJwsError`: never trusted, whatever the payload says.
 */

/** Apple's marker extensions: the App Store's receipt-signing leaf, and the WWDR intermediate that issues it */
export const APPLE_OID = { leaf: "1.2.840.113635.100.6.11.1", intermediate: "1.2.840.113635.100.6.2.1" } as const;

/** a signed payload longer than this isn't one of Apple's (three certificates and a payload are a few kilobytes) */
export const JWS_MAX = 32_768;

export type JwsRefusal = "malformed" | "algorithm" | "chain" | "root" | "oid" | "expired" | "signature";

export class AppleJwsError extends Error {
  constructor(readonly reason: JwsRefusal) {
    super(`Apple's signature: ${reason}`);
    this.name = "AppleJwsError";
  }
}

/** standard base64 (x5c's), strictly */
function fromBase64(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) return null;
  return fromBase64Url(text.replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_"));
}

function json(bytes: Uint8Array | null): Record<string, unknown> {
  if (!bytes) throw new AppleJwsError("malformed");
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes));
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // below
  }
  throw new AppleJwsError("malformed");
}

const own = (u: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(u);

/** The payload of an App Store signed payload, once every check above has passed; `root` is the pinned root's DER. */
export async function verifyAppleJws(jws: string, root: Uint8Array): Promise<Record<string, unknown>> {
  if (typeof jws !== "string" || jws.length > JWS_MAX) throw new AppleJwsError("malformed");
  const parts = jws.split(".");
  if (parts.length !== 3) throw new AppleJwsError("malformed");
  const [head, body, sig] = parts as [string, string, string];
  const header = json(fromBase64Url(head));
  if (header.alg !== "ES256") throw new AppleJwsError("algorithm");
  const x5c = header.x5c;
  if (!Array.isArray(x5c) || x5c.length !== 3 || !x5c.every((c) => typeof c === "string")) throw new AppleJwsError("chain");
  const ders = x5c.map((c: string) => fromBase64(c));
  if (ders.some((d) => !d)) throw new AppleJwsError("chain");
  const [leafDer, middleDer, rootDer] = ders as [Uint8Array, Uint8Array, Uint8Array];
  // the root is Apple's, exactly: no other chain is looked at
  if (!sameBytes(rootDer, root)) throw new AppleJwsError("root");
  let leaf: Certificate, middle: Certificate, top: Certificate;
  try {
    [leaf, middle, top] = [parseCertificate(leafDer), parseCertificate(middleDer), parseCertificate(rootDer)];
  } catch {
    throw new AppleJwsError("chain");
  }
  const payload = json(fromBase64Url(body));
  if (!leaf.extensions.has(APPLE_OID.leaf) || !middle.extensions.has(APPLE_OID.intermediate)) throw new AppleJwsError("oid");
  if (!middle.ca) throw new AppleJwsError("chain");
  // revision 4: valid when Apple signed it (an old leaf on a payload signed while it was good still verifies)
  const signedDate = payload.signedDate;
  if (typeof signedDate !== "number" || !Number.isFinite(signedDate)) throw new AppleJwsError("malformed");
  if (![leaf, middle, top].every((c) => validAt(c, signedDate))) throw new AppleJwsError("expired");
  if (!(await issuedBy(leaf, middle)) || !(await issuedBy(middle, top))) throw new AppleJwsError("chain");
  // ES256: the leaf's P-256 key over `header.payload`, the signature r and s as they are (JWS's own form, never DER)
  const signer = await publicKeyOf(leaf);
  const raw = fromBase64Url(sig);
  if (!signer || signer.size !== 32 || !raw || raw.length !== 64) throw new AppleJwsError("signature");
  const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, signer.key, own(raw), own(new TextEncoder().encode(`${head}.${body}`)));
  if (!ok) throw new AppleJwsError("signature");
  return payload;
}

/** the root a Worker trusts: Apple's, or in dev alone (the Worker's tests) a generated one */
export function rootDer(pinned: string, testRoot: string | undefined, environment: string): Uint8Array {
  const chosen = environment === "dev" && testRoot ? testRoot : pinned;
  const der = fromBase64(chosen);
  if (!der) throw new Error("The pinned root isn't base64");
  return der;
}
