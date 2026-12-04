import { describe, expect, it } from "vitest";
import { base64Bytes, base64Size, bytesBase64 } from "./attachments";
import { base64Codecs, canonicalBase64Size, encodeBase64 } from "./base64";

declare function btoa(value: string): string;
declare function atob(value: string): string;

// the helpers as they were before plan 338: the reference every answer must match
const oldEncode = (bytes: Uint8Array) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
};
const oldDecode = (value: string, limit = 48 * 1024): Uint8Array | "throws" => {
  if (value.length > Math.ceil(limit / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return "throws";
  const bytes = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
  return bytes.length > limit || oldEncode(bytes) !== value ? "throws" : bytes;
};
const attempt = <T,>(run: () => T): T | "throws" => { try { return run(); } catch { return "throws"; } };

let seed = 7;
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const randomBytes = (n: number) => Uint8Array.from({ length: n }, () => Math.floor(random() * 256));

// odd texts: whitespace, url-safe symbols, missing or extra padding, non-zero padding bits, non-ASCII
const TEXTS = ["", "QQ==", "QR==", "QUI=", "QUJ=", "QUJD", "QUJD\n", " QUJD", "QUJ", "QQ", "QQ=", "QQ===", "Q===", "====", "-_-_", "QUJD====", "QU=D", "Ã©Ã©", "QUJDRA==", "QUJDRB==", "AAAA".repeat(16384), "AAAA".repeat(16385), "/+/+"];

describe.each(Object.entries(base64Codecs))("the %s codec", (name, codec) => {
  it.runIf(codec.available())("encodes as the old helper did, every length up to 3 chunks of three", () => {
    for (let n = 0; n < 40; n++) {
      const bytes = randomBytes(n);
      expect(codec.encode(bytes), `${n} bytes`).toBe(oldEncode(bytes));
    }
    const big = randomBytes(48 * 1024 + 7);
    expect(codec.encode(big)).toBe(oldEncode(big));
    // a view into a larger buffer encodes only its own bytes
    expect(codec.encode(big.subarray(5, 50))).toBe(oldEncode(big.subarray(5, 50)));
  });

  it.runIf(codec.available())("decodes canonical text to the old helper's bytes", () => {
    for (let n = 0; n < 40; n++) {
      const text = oldEncode(randomBytes(n));
      expect(codec.decode(text), name).toEqual(oldDecode(text));
    }
  });
});

describe("attachment chunks (base64Bytes, base64Size)", () => {
  it("accept and refuse exactly the texts the old helper did, and size them without decoding", () => {
    const texts = [...TEXTS, ...Array.from({ length: 300 }, () => {
      const text = oldEncode(randomBytes(Math.floor(random() * 20)));
      // flip one symbol now and then: some flips land in the padding bits
      if (!text.length || random() < 0.5) return text;
      const i = Math.floor(random() * text.length);
      return text.slice(0, i) + "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/="[Math.floor(random() * 65)] + text.slice(i + 1);
    })];
    for (const text of texts) {
      const old = oldDecode(text);
      expect(attempt(() => base64Bytes(text)), JSON.stringify(text.slice(0, 20))).toEqual(old);
      expect(attempt(() => base64Size(text)), JSON.stringify(text.slice(0, 20))).toBe(old === "throws" ? "throws" : old.length);
    }
    // a smaller limit, as callers pass
    for (const text of ["QUJD", "QUJDRA==", "QUI="]) {
      expect(attempt(() => base64Bytes(text, 3))).toEqual(oldDecode(text, 3));
      const old = oldDecode(text, 3);
      expect(attempt(() => base64Size(text, 3))).toBe(old === "throws" ? "throws" : old.length);
    }
  });

  it("a view whose buffer went elsewhere encodes as empty, as the old helper did (Codex review #8)", () => {
    // core declares only the globals every runtime has: these two are Node's and current browsers'
    const transfer = structuredClone as unknown as (value: unknown, options: { transfer: ArrayBuffer[] }) => unknown;
    const bytes = new Uint8Array([1, 2, 3]);
    transfer(bytes.buffer, { transfer: [bytes.buffer] });
    expect(bytes.length).toBe(0);
    expect(bytesBase64(bytes)).toBe(oldEncode(bytes));
    const Resizable = ArrayBuffer as unknown as new (length: number, options: { maxByteLength: number }) => ArrayBuffer & { resize(length: number): void };
    const resizable = new Resizable(8, { maxByteLength: 16 });
    const view = new Uint8Array(resizable, 0, 8);
    resizable.resize(4);
    expect(bytesBase64(view)).toBe("");
    // the guard itself, whichever codec this runtime picked: Electron's native one throws on such a view
    const throwsOnEmpty = { encode: (b: Uint8Array) => { if (!b.length) throw new TypeError("detached"); return base64Codecs.portable.encode(b); } };
    expect(encodeBase64(bytes, throwsOnEmpty)).toBe("");
    expect(encodeBase64(new Uint8Array([65]), throwsOnEmpty)).toBe("QQ==");
  });

  it("a chunk round-trips", () => {
    const bytes = randomBytes(48 * 1024);
    expect(base64Bytes(bytesBase64(bytes))).toEqual(bytes);
    expect(base64Size(bytesBase64(bytes))).toBe(48 * 1024);
  });

  it("padding bits decide: the one canonical text per byte string", () => {
    expect(canonicalBase64Size("QQ==")).toBe(1);
    for (const text of ["QR==", "QW==", "Qf=="]) expect(canonicalBase64Size(text)).toBeNull();
    expect(canonicalBase64Size("QUI=")).toBe(2);
    for (const text of ["QUJ=", "QUL="]) expect(canonicalBase64Size(text)).toBeNull();
  });
});
