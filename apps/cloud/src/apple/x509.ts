import { bits, children, DerError, oid, only, sameBytes, TAG, tagged, time, unsigned, type Tlv } from "./der";

/**
 * Plan 372 revision 4: an X.509 certificate as far as Apple's signed transactions need it, and the check of one link of
 * a chain (the issuer's key over the child's signed part), over WebCrypto. Only the elliptic curves Apple uses (P-256,
 * P-384) with ECDSA over SHA-256 or SHA-384.
 */

export const OID = {
  ecPublicKey: "1.2.840.10045.2.1",
  p256: "1.2.840.10045.3.1.7",
  p384: "1.3.132.0.34",
  ecdsaSha256: "1.2.840.10045.4.3.2",
  ecdsaSha384: "1.2.840.10045.4.3.3",
  basicConstraints: "2.5.29.19",
} as const;

const CURVES: Readonly<Record<string, { name: "P-256" | "P-384"; size: number }>> = {
  [OID.p256]: { name: "P-256", size: 32 },
  [OID.p384]: { name: "P-384", size: 48 },
};
const HASHES: Readonly<Record<string, "SHA-256" | "SHA-384">> = { [OID.ecdsaSha256]: "SHA-256", [OID.ecdsaSha384]: "SHA-384" };

export interface Certificate {
  /** the signed part, exactly as signed */
  tbs: Uint8Array;
  /** the issuer's signature algorithm (an OID) and its DER signature */
  sigAlg: string;
  signature: Uint8Array;
  /** the Names, as encoded: a child's issuer is its parent's subject, byte for byte */
  issuer: Uint8Array;
  subject: Uint8Array;
  notBefore: number;
  notAfter: number;
  /** SubjectPublicKeyInfo as encoded, and its curve (null: not an EC key on a curve this reads) */
  spki: Uint8Array;
  curve: string | null;
  /** every extension's OID */
  extensions: Set<string>;
  /** BasicConstraints says it's a certificate authority */
  ca: boolean;
}

/** Reads one certificate; malformed DER throws `DerError`. */
export function parseCertificate(der: Uint8Array): Certificate {
  const [tbsTlv, algTlv, sigTlv, ...rest] = children(only(der, TAG.sequence));
  if (rest.length || !tbsTlv || !algTlv || !sigTlv) throw new DerError("certificate shape");
  const tbs = children(tagged(tbsTlv, TAG.sequence));
  // [0] EXPLICIT version is there for v3 (extensions need it)
  let at = tbs[0]?.tag === 0xa0 ? 1 : 0;
  const serial = tbs[at++];
  const innerAlg = tbs[at++];
  const issuer = tbs[at++];
  const validity = tbs[at++];
  const subject = tbs[at++];
  const spki = tbs[at++];
  tagged(serial, TAG.integer);
  if (!innerAlg || !issuer || !validity || !subject || !spki) throw new DerError("tbs shape");
  const sigAlg = algorithmOf(algTlv);
  // RFC 5280 §4.1.1.2: the algorithm inside the signed part is the one outside it
  if (algorithmOf(innerAlg) !== sigAlg) throw new DerError("algorithm mismatch");
  const [notBefore, notAfter] = children(tagged(validity, TAG.sequence)).map(time);
  if (notBefore === undefined || notAfter === undefined) throw new DerError("validity shape");
  const [keyAlg] = children(tagged(spki, TAG.sequence));
  const keyParams = children(tagged(keyAlg, TAG.sequence));
  const curve = keyParams[0] && oid(keyParams[0]) === OID.ecPublicKey && keyParams[1]?.tag === TAG.oid ? oid(keyParams[1]) : null;
  const extensions = new Set<string>();
  let ca = false;
  for (const field of tbs.slice(at)) {
    // [1] and [2] (unique ids) are skipped; [3] EXPLICIT holds the extensions
    if (field.tag !== 0xa3) continue;
    for (const ext of children(tagged(children(field)[0], TAG.sequence))) {
      const parts = children(tagged(ext, TAG.sequence));
      const id = oid(parts[0]!);
      if (extensions.has(id)) throw new DerError("extension twice");
      extensions.add(id);
      if (id === OID.basicConstraints) {
        const value = parts[parts.length - 1]!;
        const constraints = children(only(tagged(value, TAG.octetString).value, TAG.sequence));
        ca = constraints[0]?.tag === TAG.boolean && constraints[0].value[0] === 0xff;
      }
    }
  }
  return { tbs: tbsTlv.raw, sigAlg, signature: bits(sigTlv), issuer: issuer.raw, subject: subject.raw, notBefore, notAfter, spki: spki.raw, curve, extensions, ca };
}

function algorithmOf(tlv: Tlv): string {
  const [id] = children(tagged(tlv, TAG.sequence));
  return oid(id!);
}

/** An ECDSA signature in DER (SEQUENCE of r and s) as WebCrypto wants it: r and s, each `size` bytes. */
export function derToP1363(der: Uint8Array, size: number): Uint8Array {
  const [r, s, ...rest] = children(only(der, TAG.sequence));
  if (rest.length || !r || !s) throw new DerError("signature shape");
  const out = new Uint8Array(size * 2);
  for (const [i, part] of [unsigned(r), unsigned(s)].entries()) {
    if (part.length > size) throw new DerError("signature too long");
    out.set(part, (i + 1) * size - part.length);
  }
  return out;
}

/** WebCrypto wants bytes on an ArrayBuffer of their own */
const own = (u: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(u);

/** The certificate's public key, for ECDSA verification; null when it isn't one this reads. */
export async function publicKeyOf(cert: Certificate): Promise<{ key: CryptoKey; size: number } | null> {
  const curve = cert.curve ? CURVES[cert.curve] : undefined;
  if (!curve) return null;
  try {
    const key = await crypto.subtle.importKey("spki", own(cert.spki), { name: "ECDSA", namedCurve: curve.name }, false, ["verify"]);
    return { key, size: curve.size };
  } catch {
    return null;
  }
}

/** `child` was issued by `parent`: its issuer is the parent's subject, and the parent's key signed its signed part. */
export async function issuedBy(child: Certificate, parent: Certificate): Promise<boolean> {
  if (!sameBytes(child.issuer, parent.subject)) return false;
  const hash = HASHES[child.sigAlg];
  const signer = await publicKeyOf(parent);
  if (!hash || !signer) return false;
  let signature: Uint8Array;
  try {
    signature = derToP1363(child.signature, signer.size);
  } catch {
    return false;
  }
  return crypto.subtle.verify({ name: "ECDSA", hash }, signer.key, own(signature), own(child.tbs));
}

/** the certificate was valid at `at` (ms) */
export const validAt = (cert: Certificate, at: number): boolean => cert.notBefore <= at && at <= cert.notAfter;
