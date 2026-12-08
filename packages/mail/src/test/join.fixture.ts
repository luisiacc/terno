// Plan 320 §4.7 item 6: a hidden join message's bytes, as `@terno/sync` would have core build one.
import { buildJoinMessage, type JoinKind } from "@terno/core";

const enc = new TextEncoder();

function frame(...parts: (string | Uint8Array)[]): Uint8Array {
  const bytes = parts.map((p) => (typeof p === "string" ? enc.encode(p) : p));
  const out = new Uint8Array(bytes.reduce((n, b) => n + 4 + b.length, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const b of bytes) {
    view.setUint32(at, b.length);
    out.set(b, at + 4);
    at += 4 + b.length;
  }
  return out;
}

/** a join message from and to `address`; `n` tells joins apart (its joinId's bytes) */
export function joinRaw(address: string, o: { n?: number; kind?: JoinKind; date?: number; from?: string } = {}): Uint8Array {
  const joinId = new Uint8Array(16).fill(o.n ?? 7);
  const kind = o.kind ?? "request";
  const data = frame("terno/join/v1", kind, joinId, new Uint8Array(32).fill(1), new Uint8Array(32).fill(2), "1800000000000");
  const raw = buildJoinMessage({ address, kind, joinId, data, subject: "Terno: adding a device to your account", body: "Terno wrote this message to add a device you signed in on to your Terno account.", date: o.date ?? Date.UTC(2026, 11, 8, 12) });
  if (!o.from) return raw;
  // the same message, sent by someone else (a copied header): never one
  return enc.encode(new TextDecoder().decode(raw).replace(`From: <${address}>`, `From: <${o.from}>`));
}
