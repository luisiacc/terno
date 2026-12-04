/**
 * Plan 338: standard base64 (RFC 4648 §4, padded) without the garbage. Attachment chunks are stored as base64 text, so
 * every incoming file passes through here; the old helpers spread bytes into String.fromCharCode and decoded through
 * Uint8Array.from(string, callback), about 15 GB of short-lived allocations in a 150 s sync, which grew the engine's
 * heap. The native Uint8Array.fromBase64 / toBase64 (Electron 45's V8, current browsers) do it in one allocation; the
 * fallback, for Node 24 and older browsers, keeps to one string and one array.
 */
declare function btoa(value: string): string;
declare function atob(value: string): string;

interface NativeBase64 {
  fromBase64(text: string, options: { lastChunkHandling: "strict" }): Uint8Array;
}
type NativeEncoder = Uint8Array & { toBase64(): string };

const CANONICAL = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Implementations by name, so tests run both on any runtime. */
export const base64Codecs = {
  native: {
    available: () => typeof (Uint8Array as unknown as Partial<NativeBase64>).fromBase64 === "function" && typeof (Uint8Array.prototype as Partial<NativeEncoder>).toBase64 === "function",
    encode: (bytes: Uint8Array): string => (bytes as NativeEncoder).toBase64(),
    // canonical text only (checked first): strict also refuses non-zero padding bits, as a re-encode would
    decode: (text: string): Uint8Array => (Uint8Array as unknown as NativeBase64).fromBase64(text, { lastChunkHandling: "strict" }),
  },
  portable: {
    available: () => true,
    encode(bytes: Uint8Array): string {
      let binary = "";
      // apply over a plain array slice: no spread of a typed array's iterator, at most 8 KB of arguments
      for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode.apply(null, Array.prototype.slice.call(bytes, i, i + 8192) as number[]);
      return btoa(binary);
    },
    decode(text: string): Uint8Array {
      const binary = atob(text);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes;
    },
  },
};

const codec = base64Codecs.native.available() ? base64Codecs.native : base64Codecs.portable;

/** Bytes as padded standard base64 (`using`: which codec, for tests; the runtime's best otherwise). */
export function encodeBase64(bytes: Uint8Array, using: { encode(bytes: Uint8Array): string } = codec): string {
  // a view whose buffer was transferred or shrunk reads as empty; the native encoder would throw on it (Codex review #8)
  return bytes.length === 0 ? "" : using.encode(bytes);
}

/**
 * Bytes this canonical base64 holds (the one text that encodes them: padded, no whitespace, zero padding bits), or
 * null for any other text. Nothing is decoded.
 */
export function canonicalBase64Size(text: string): number | null {
  if (!CANONICAL.test(text)) return null;
  const pad = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  if (pad) {
    // the last symbol's low bits are padding: 4 of them before "==", 2 before "="
    const last = ALPHABET.indexOf(text[text.length - pad - 1]!);
    if (last & (pad === 2 ? 0b1111 : 0b11)) return null;
  }
  return (text.length / 4) * 3 - pad;
}

/** Bytes of text `canonicalBase64Size` already accepted (no second check: callers validate once). */
export function decodeCheckedBase64(text: string): Uint8Array {
  return codec.decode(text);
}
