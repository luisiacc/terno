import { describe, expect, it } from "vitest";
import { buildJoinMessage, isJoinEnvelope, joinHeaderValue, parseJoinHeader, readJoinMessage, toB64url, unframe } from "./join-mark";

const enc = new TextEncoder();
function frame(...parts: (string | Uint8Array | number)[]): Uint8Array {
  const bytes = parts.map((p) => (p instanceof Uint8Array ? p : enc.encode(String(p))));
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

const id = new Uint8Array(16).fill(7);
const secret = new Uint8Array(32).fill(1);
const bind = new Uint8Array(32).fill(2);
const data = (o: { kind?: string; joinId?: Uint8Array; secret?: Uint8Array; label?: string } = {}) => frame(o.label ?? "terno/join/v1", o.kind ?? "request", o.joinId ?? id, o.secret ?? secret, bind, 1_800_000_000_000);
const me = "alice@example.com";

describe("join messages' header (plan 320 §4.7 item 6)", () => {
  it("parses a v1 header and what it frames", () => {
    const h = parseJoinHeader(joinHeaderValue("request", id, data()));
    expect(h).toMatchObject({ kind: "request", expiresAt: 1_800_000_000_000 });
    expect(h!.joinId).toEqual(id);
    expect(h!.secret).toEqual(secret);
    expect(h!.bind).toEqual(bind);
  });

  it("refuses a plain id that isn't the framed one (A11), another kind, another label, a short secret, junk", () => {
    expect(parseJoinHeader(`v1; kind=request; id=${toB64url(new Uint8Array(16).fill(9))}; data=${toB64url(data())}`)).toBeNull();
    expect(parseJoinHeader(joinHeaderValue("answer", id, data()))).toBeNull();
    expect(parseJoinHeader(joinHeaderValue("request", id, data({ label: "terno/join/v2" })))).toBeNull();
    expect(parseJoinHeader(joinHeaderValue("request", id, data({ secret: new Uint8Array(31) })))).toBeNull();
    expect(parseJoinHeader("v2; kind=request")).toBeNull();
    expect(parseJoinHeader("v1; kind=request; kind=answer")).toBeNull();
    expect(parseJoinHeader(null)).toBeNull();
    expect(unframe(new Uint8Array([0, 0, 0, 9, 1]))).toBeNull();
  });

  it("is a join message only for the whole envelope: from and to the account's address alone (A10)", () => {
    const joinHeader = joinHeaderValue("request", id, data());
    const own = { name: "", email: "Alice@Example.com" };
    expect(isJoinEnvelope({ joinHeader, from: own, to: [own] }, me)).toBe(true);
    // a copied header in someone else's mail stays mail
    expect(isJoinEnvelope({ joinHeader, from: { name: "", email: "bob@example.com" }, to: [own] }, me)).toBe(false);
    expect(isJoinEnvelope({ joinHeader, from: own, to: [own, { name: "", email: "bob@example.com" }] }, me)).toBe(false);
    expect(isJoinEnvelope({ joinHeader: "v1; kind=request", from: own, to: [own] }, me)).toBe(false);
  });

  it("builds the one MIME message every provider writes, and reads it back", () => {
    const raw = buildJoinMessage({ address: me, kind: "request", joinId: id, data: data(), subject: "Terno: añadiendo un dispositivo a tu cuenta", body: "Terno escribió este mensaje.", date: Date.UTC(2026, 11, 8, 9, 30) });
    const text = new TextDecoder().decode(raw);
    expect(text).toContain("Date: Tue, 08 Dec 2026 09:30:00 +0000\r\n");
    expect(text).toContain("Subject: =?UTF-8?B?");
    expect(text).toContain(`Message-ID: <join.request.${"07".repeat(16)}@terno.invalid>`);
    expect(text).not.toMatch(/Auto-Submitted|X-Auto-Response-Suppress/i);
    expect(raw.length).toBeLessThan(2048);
    expect(readJoinMessage(raw, me)?.kind).toBe("request");
    expect(readJoinMessage(raw, "bob@example.com")).toBeNull();
    // delivered, not written: a request mailed in (a spoofed From, then filed to Trash by a rule) is never read as one
    const delivered = new Uint8Array([...new TextEncoder().encode("Received: from mx.example.net by mail.example.com\r\n"), ...raw]);
    expect(readJoinMessage(delivered, me)).toBeNull();
    // a provider's own stamp on a message it was handed (Gmail's API) isn't a delivery
    const stamped = new Uint8Array([...new TextEncoder().encode("Received: by 2002:a05:6a10:1 with HTTPREST; Tue, 8 Dec 2026 09:30:00 -0800\r\n"), ...raw]);
    expect(readJoinMessage(stamped, me)?.kind).toBe("request");
    // the stamp Gmail's messages.insert really writes (the real-mailbox run: refused as a delivery, every Gmail join failed)
    const inserted = new Uint8Array([...new TextEncoder().encode("Received: from 616504883804\r\n named unknown\r\n by gmailapi.google.com\r\n with HTTPREST;\r\n Tue, 8 Dec 2026 13:20:41 -0800\r\n"), ...raw]);
    expect(readJoinMessage(inserted, me)?.kind).toBe("request");
    // …but sent from another Gmail and delivered here: its receiving hop is a delivery
    const relayed = new Uint8Array([...new TextEncoder().encode("Received: from mail-sor-f41.google.com (mail-sor-f41.google.com. [209.85.220.41]) by mx.google.com with SMTPS id x; Tue, 8 Dec 2026 13:20:42 -0800\r\nReceived: from 616504883804 named unknown by gmailapi.google.com with HTTPREST; Tue, 8 Dec 2026 13:20:41 -0800\r\n"), ...raw]);
    expect(readJoinMessage(relayed, me)).toBeNull();
    // the stamp's words anywhere but its own place don't pass
    expect(readJoinMessage(new Uint8Array([...new TextEncoder().encode("Received: from evil.example by mx.example.com (via gmailapi.google.com with HTTPREST); x\r\n"), ...raw]), me)).toBeNull();
  });

  it("reads the delivery trace unfolded, and refuses every field only delivery adds (the code review, A12, G7)", () => {
    const raw = buildJoinMessage({ address: me, kind: "request", joinId: id, data: data(), subject: "Terno", body: "x", date: 0 });
    const withHead = (h: string) => new Uint8Array([...new TextEncoder().encode(h), ...raw]);
    // a folded trace: its `from` on the continuation line
    expect(readJoinMessage(withHead("Received:\r\n from mx.example.net by mail.example.com\r\n"), me)).toBeNull();
    expect(readJoinMessage(withHead("Received:\r\n\tfrom mx.example.net\r\n\tby mail.example.com\r\n"), me)).toBeNull();
    expect(readJoinMessage(withHead("Return-Path: <alice@example.com>\r\n"), me)).toBeNull();
    expect(readJoinMessage(withHead("Delivered-To: alice@example.com\r\n"), me)).toBeNull();
    expect(readJoinMessage(withHead("Authentication-Results: mx.example.com;\r\n spf=pass\r\n"), me)).toBeNull();
    // Gmail's own stamp, folded, still isn't a delivery
    expect(readJoinMessage(withHead("Received: by 2002:a05:6a10:1\r\n with HTTPREST; Tue, 8 Dec 2026 09:30:00 -0800\r\n"), me)?.kind).toBe("request");
  });
});
