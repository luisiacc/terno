/**
 * Plan 372 revision 4: the little of DER that reading an X.509 certificate needs: a tag, a definite length and its
 * contents, read strictly (anything else throws `DerError`, which the verifier reads as "doesn't verify").
 */

export class DerError extends Error {
  constructor(what: string) {
    super(`DER: ${what}`);
    this.name = "DerError";
  }
}

/** One element: its tag, its whole encoding (`raw`) and its contents (`value`), views over the same bytes. */
export interface Tlv {
  tag: number;
  raw: Uint8Array;
  value: Uint8Array;
}

export const TAG = {
  boolean: 0x01,
  integer: 0x02,
  bitString: 0x03,
  octetString: 0x04,
  oid: 0x06,
  utcTime: 0x17,
  generalizedTime: 0x18,
  sequence: 0x30,
} as const;

/** The element starting at `at`. Low tag numbers only (X.509 needs no others) and definite lengths up to 4 bytes. */
export function readTlv(buf: Uint8Array, at = 0): Tlv {
  if (at + 2 > buf.length) throw new DerError("truncated");
  const tag = buf[at]!;
  if ((tag & 0x1f) === 0x1f) throw new DerError("high tag number");
  let len = buf[at + 1]!;
  let head = 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    // 0x80 is BER's indefinite length, never DER's; a length needs at least one byte and a minimal encoding
    if (n === 0 || n > 4 || at + 2 + n > buf.length) throw new DerError("bad length");
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[at + 2 + i]!;
    if (len < 0x80 || buf[at + 2] === 0) throw new DerError("length not minimal");
    head += n;
  }
  const end = at + head + len;
  if (end > buf.length) throw new DerError("truncated");
  return { tag, raw: buf.subarray(at, end), value: buf.subarray(at + head, end) };
}

/** The elements of a constructed element's contents, in order; nothing may be left over. */
export function children(tlv: Tlv): Tlv[] {
  const out: Tlv[] = [];
  let at = 0;
  while (at < tlv.value.length) {
    const child = readTlv(tlv.value, at);
    out.push(child);
    at += child.raw.length;
  }
  return out;
}

/** A whole buffer that is exactly one element of `tag`. */
export function only(buf: Uint8Array, tag: number): Tlv {
  const tlv = readTlv(buf);
  if (tlv.raw.length !== buf.length) throw new DerError("trailing bytes");
  return tagged(tlv, tag);
}

export function tagged(tlv: Tlv | undefined, tag: number): Tlv {
  if (!tlv || tlv.tag !== tag) throw new DerError(`expected tag ${tag}`);
  return tlv;
}

/** An OBJECT IDENTIFIER's dotted form. */
export function oid(tlv: Tlv): string {
  const v = tagged(tlv, TAG.oid).value;
  if (!v.length) throw new DerError("empty oid");
  const parts: number[] = [];
  let n = 0;
  for (const b of v) {
    n = n * 128 + (b & 0x7f);
    if (!(b & 0x80)) {
      parts.push(n);
      n = 0;
    }
  }
  if (v[v.length - 1]! & 0x80) throw new DerError("oid cut short");
  const first = parts.shift()!;
  const head = first < 40 ? [0, first] : first < 80 ? [1, first - 40] : [2, first - 80];
  return [...head, ...parts].join(".");
}

/** A UTCTime or GeneralizedTime (`Z` only, as DER requires) as ms since the epoch. */
export function time(tlv: Tlv): number {
  const text = new TextDecoder().decode(tlv.value);
  let m: RegExpExecArray | null;
  if (tlv.tag === TAG.utcTime && (m = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(text))) {
    // RFC 5280 §4.1.2.5.1: 50–99 are 19xx
    const yy = Number(m[1]);
    return Date.UTC(yy < 50 ? 2000 + yy : 1900 + yy, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  }
  if (tlv.tag === TAG.generalizedTime && (m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(text))) {
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  }
  throw new DerError("bad time");
}

/** A BIT STRING's bits, whole bytes only (keys and signatures). */
export function bits(tlv: Tlv): Uint8Array {
  const v = tagged(tlv, TAG.bitString).value;
  if (!v.length || v[0] !== 0) throw new DerError("bit string with unused bits");
  return v.subarray(1);
}

/** An INTEGER's magnitude, its sign byte dropped (r and s of a signature: always positive). */
export function unsigned(tlv: Tlv): Uint8Array {
  const v = tagged(tlv, TAG.integer).value;
  if (!v.length || v[0]! & 0x80) throw new DerError("negative integer");
  let at = 0;
  while (at < v.length - 1 && v[at] === 0) at++;
  return v.subarray(at);
}

export const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
