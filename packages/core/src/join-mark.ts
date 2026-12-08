/**
 * Plan 320 §4.7 item 6: the hidden join messages' one MIME format, built and recognised here so every provider, both
 * stores and the backend agree on it. `X-Terno-Join: v1; kind=<request|answer>; id=<base64url joinId>; data=<base64url
 * frame("terno/join/v1", kind, joinId, secret, bind, expiresAt)>`: the plain `id` is what IMAP's `SEARCH HEADER` finds
 * and must equal the framed one. No cryptography here: `@terno/sync` makes `data` and checks what it binds.
 *
 * A message is a join message only when **the whole envelope** is one (the design review, A10): the header parses, and
 * `From` and `To` are the account's own address, alone. Mail anyone else sends with a copied header isn't one.
 */
import { parseAddressHeader } from "./address";
import type { Address } from "./types";

declare function btoa(value: string): string;
declare function atob(value: string): string;

export const JOIN_HEADER = "x-terno-join";
export const JOIN_LABEL = "terno/join/v1";
export const JOIN_ID_BYTES = 16;
export const JOIN_SECRET_BYTES = 32;
export const JOIN_BIND_BYTES = 32;
/** the message is far below this; a header past it isn't ours */
const HEADER_MAX = 512;

export type JoinKind = "request" | "answer";

export interface JoinHeader {
  kind: JoinKind;
  joinId: Uint8Array;
  /** the request's `cN` or the answer's `M` */
  secret: Uint8Array;
  /** `bindN` or `bindO` */
  bind: Uint8Array;
  /** when the join ends (ms) */
  expiresAt: number;
}

const B64URL = /^[A-Za-z0-9_-]+$/;

export function toB64url(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(text: string): Uint8Array | null {
  if (!B64URL.test(text) || text.length % 4 === 1) return null;
  try {
    const s = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return toB64url(out) === text ? out : null;
  } catch {
    return null;
  }
}

/** `frame`'s inverse: each part a 4-byte big-endian length then its bytes; null if the bytes aren't exactly that */
export function unframe(bytes: Uint8Array): Uint8Array[] | null {
  const parts: Uint8Array[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  while (at < bytes.length) {
    if (at + 4 > bytes.length) return null;
    const n = view.getUint32(at);
    if (at + 4 + n > bytes.length) return null;
    parts.push(bytes.subarray(at + 4, at + 4 + n));
    at += 4 + n;
  }
  return parts;
}

const text = (b: Uint8Array) => new TextDecoder().decode(b);
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/** the header's value, as any MIME parser hands it (unfolded); null: not a v1 join header */
export function parseJoinHeader(value: string | null | undefined): JoinHeader | null {
  if (!value || value.length > HEADER_MAX) return null;
  const [version, ...params] = value.replace(/\s+/g, " ").trim().split(";").map((p) => p.trim());
  if (version !== "v1") return null;
  const map = new Map<string, string>();
  for (const p of params) {
    const eq = p.indexOf("=");
    if (eq < 1 || map.has(p.slice(0, eq))) return null;
    map.set(p.slice(0, eq), p.slice(eq + 1));
  }
  const kind = map.get("kind");
  const id = fromB64url(map.get("id") ?? "");
  const data = fromB64url(map.get("data") ?? "");
  if ((kind !== "request" && kind !== "answer") || !id || id.length !== JOIN_ID_BYTES || !data) return null;
  const parts = unframe(data);
  if (!parts || parts.length !== 6) return null;
  const [label, framedKind, joinId, secret, bind, expires] = parts as [Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array];
  const expiresText = text(expires);
  if (text(label) !== JOIN_LABEL || text(framedKind) !== kind || !same(joinId, id) || secret.length !== JOIN_SECRET_BYTES || bind.length !== JOIN_BIND_BYTES || !/^[0-9]{1,16}$/.test(expiresText)) return null;
  return { kind, joinId: id, secret: secret.slice(), bind: bind.slice(), expiresAt: Number(expiresText) };
}

const norm = (email: string) => email.trim().toLowerCase();

/**
 * The whole envelope (A10): the header parses and the message is from the account's own address to it alone. What a
 * provider marks `ternoJoin`, and what the stores drop at ingest.
 */
export function isJoinEnvelope(m: { joinHeader: string | null | undefined; from: Address | null | undefined; to: readonly Address[] }, accountEmail: string): boolean {
  const own = norm(accountEmail);
  if (!own || !m.from || norm(m.from.email) !== own || m.to.length !== 1 || norm(m.to[0]!.email) !== own) return false;
  return parseJoinHeader(m.joinHeader) !== null;
}

/** the header's value for a message (what `data` holds is `@terno/sync`'s `joinData`) */
export function joinHeaderValue(kind: JoinKind, joinId: Uint8Array, data: Uint8Array): string {
  return `v1; kind=${kind}; id=${toB64url(joinId)}; data=${toB64url(data)}`;
}

/** RFC 5322's date, in UTC (fixed for the vectors) */
function mailDate(ms: number): string {
  const d = new Date(ms);
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const p = (n: number) => String(n).padStart(2, "0");
  return `${days[d.getUTCDay()]}, ${p(d.getUTCDate())} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000`;
}

function utf8B64(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

/**
 * The message, byte for byte (CRLF, a base64 body wrapped at 76): the same bytes for Gmail's insert, IMAP's APPEND and
 * Graph's MIME create. The subject is an RFC 2047 word when it isn't ASCII.
 */
export function buildJoinMessage(m: { address: string; kind: JoinKind; joinId: Uint8Array; data: Uint8Array; subject: string; body: string; date: number }): Uint8Array {
  const subject = /^[\x20-\x7e]*$/.test(m.subject) ? m.subject : `=?UTF-8?B?${utf8B64(m.subject)}?=`;
  const idHex = Array.from(m.joinId, (b) => b.toString(16).padStart(2, "0")).join("");
  const body = utf8B64(m.body).replace(/.{1,76}/g, "$&\r\n");
  const head = [
    `From: <${m.address}>`,
    `To: <${m.address}>`,
    `Date: ${mailDate(m.date)}`,
    `Message-ID: <join.${m.kind}.${idHex}@terno.invalid>`,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    `X-Terno-Join: ${joinHeaderValue(m.kind, m.joinId, m.data)}`,
  ];
  return new TextEncoder().encode(`${head.join("\r\n")}\r\n\r\n${body}`);
}

/** one header's unfolded value in a header block; null: none, or more than one */
function headerIn(lines: readonly string[], name: string): string | null {
  const re = new RegExp(`^${name}:(.*)$`, "i");
  let found: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i]!);
    if (!m) continue;
    if (found !== null) return null;
    let v = m[1]!;
    while (i + 1 < lines.length && /^[ \t]/.test(lines[i + 1]!)) v += lines[++i]!;
    found = v.trim();
  }
  return found;
}

/** Gmail's stamp on a message its API wrote (`messages.insert`): "… by gmailapi.google.com with HTTPREST;" */
const GMAIL_INSERT = /\sby\s+gmailapi\.google\.com\s+with\s+HTTPREST\s*;/i;

/** fields delivery adds and a written message never carries (RFC 5321 §4.4, RFC 8601; an LDA's Delivered-To) */
const DELIVERY_ONLY = /^(?:return-path|delivered-to|authentication-results)$/i;

/**
 * Whether the header block shows a delivery, read field by field once unfolded (the code review, A12: a folded
 * `Received:` with its `from` on the next line passed a line-by-line check). A delivery hop names the host it came
 * from; a provider's own stamp on a written message doesn't count. Gmail's `messages.insert` stamps "Received: from
 * <number> named unknown by gmailapi.google.com with HTTPREST" (seen on the real-mailbox run, where it refused every
 * Gmail join): that one alone is the insert's. A message that really arrived carries its receiving server's hop too
 * (mx.google.com, SMTP), so it still reads as delivered.
 */
function delivered(lines: readonly string[]): boolean {
  const fields: string[] = [];
  for (const l of lines) {
    if (/^[ \t]/.test(l) && fields.length) fields[fields.length - 1] += l;
    else fields.push(l);
  }
  return fields.some((f) => {
    const colon = f.indexOf(":");
    if (colon <= 0) return false;
    const name = f.slice(0, colon).trim();
    const value = f.slice(colon + 1);
    return DELIVERY_ONLY.test(name) || (/^received$/i.test(name) && /^\s*from\b/i.test(value) && !GMAIL_INSERT.test(value));
  });
}

/**
 * A whole message's bytes, as a member reads it back at its pointer: its join header when the whole envelope is one
 * (A10, A11) and it was written into the mailbox, never delivered (no `Received: from` hop, Return-Path, Delivered-To
 * or Authentication-Results: receiving servers add them; Gmail's insert, IMAP's APPEND and Graph's create don't), else
 * null. The join simulation: a request mailed in with
 * a spoofed From and filed to Trash by the person's own rule sat in the hidden place, and O answered it. Only the
 * header block is read.
 */
export function readJoinMessage(raw: Uint8Array, accountEmail: string): JoinHeader | null {
  const head = new TextDecoder("latin1").decode(raw.subarray(0, 65_536));
  const end = head.search(/\r?\n\r?\n/);
  if (end < 0) return null;
  const lines = head.slice(0, end).split(/\r?\n/);
  if (delivered(lines)) return null;
  const header = headerIn(lines, "x-terno-join");
  const from = parseAddressHeader(headerIn(lines, "from") ?? "", { single: true })[0] ?? null;
  const to = parseAddressHeader(headerIn(lines, "to") ?? "");
  return isJoinEnvelope({ joinHeader: header, from, to }, accountEmail) ? parseJoinHeader(header) : null;
}
