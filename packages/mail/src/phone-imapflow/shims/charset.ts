// Plan 387: iconv-lite on the phone. The phone already decodes every charset natively (terno-text, installed as
// TextDecoder by polyfills.ts), so this decodes through TextDecoder, encodes only UTF-8, and carries the one codec
// TextDecoder lacks that imapflow needs: UTF-7-IMAP for folder names (RFC 3501 §5.1.3). libmime asks `getCodec` at
// module init for utf7, utf7imap, base64 and hex and compares codecs by identity, so each name resolves to one cached
// object, as iconv-lite's do.
import { Transform } from "stream";
import { Buffer } from "buffer";

export interface Codec { name: string }

const SPECIAL: Record<string, string> = {
  utf7: "utf7", unicode11utf7: "utf7", utf7imap: "utf7imap", base64: "base64", hex: "hex",
  utf8: "utf8", unicode11utf8: "utf8", ascii: "utf8", usascii: "utf8", binary: "latin1", latin1: "latin1",
};
const codecs = new Map<string, Codec>();
const squash = (name: string) => name.toLowerCase().replace(/[^0-9a-z]/g, "");

export function getCodec(name: string): Codec {
  const key = squash(String(name));
  const special = SPECIAL[key];
  const canonical = special ?? textDecoderName(name);
  let codec = codecs.get(canonical);
  if (!codec) codecs.set(canonical, (codec = { name: canonical }));
  return codec;
}

/** the label TextDecoder knows the charset by, or iconv-lite's "not supported" error */
function textDecoderName(name: string): string {
  try {
    return new TextDecoder(name.trim()).encoding;
  } catch {
    throw new Error(`Encoding not recognized: '${name}' (searched as: '${squash(name)}')`);
  }
}

export function encodingExists(name: string): boolean {
  try {
    getCodec(name);
    return true;
  } catch {
    return false;
  }
}

const toBytes = (input: Uint8Array | string): Uint8Array => (typeof input === "string" ? Buffer.from(input, "binary") : input);

export function decode(input: Uint8Array | string, name: string): string {
  const codec = getCodec(name).name;
  const bytes = toBytes(input);
  switch (codec) {
  case "utf7imap": return decodeUtf7Imap(new TextDecoder().decode(bytes));
  case "base64": return Buffer.from(bytes).toString("base64");
  case "hex": return Buffer.from(bytes).toString("hex");
  case "latin1": return Buffer.from(bytes).toString("latin1");
  case "utf7": throw new Error("UTF-7 isn't decoded on the phone");
  case "utf8": return stripBom(new TextDecoder("utf-8").decode(bytes));
  default: return stripBom(new TextDecoder(codec).decode(bytes));
  }
}

const stripBom = (text: string) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

export function encode(text: string, name: string): Buffer {
  const codec = getCodec(name).name;
  if (codec === "utf8") return Buffer.from(text, "utf8");
  if (codec === "utf7imap") return Buffer.from(encodeUtf7Imap(text), "ascii");
  if (codec === "latin1") return Buffer.from(text, "latin1");
  throw new Error(`Encoding into ${name} isn't available on the phone`);
}

/** a stream that decodes as bytes arrive (imapflow's download of a part's text); never splits a character */
export function decodeStream(name: string): Transform {
  const codec = getCodec(name).name;
  if (codec === "utf7imap" || codec === "utf7" || codec === "base64" || codec === "hex") throw new Error(`${name} can't be decoded as a stream on the phone`);
  const decoder = codec === "latin1" ? null : new TextDecoder(codec === "utf8" ? "utf-8" : codec);
  return new Transform({
    readableObjectMode: false,
    transform(chunk: Uint8Array, _encoding, done) {
      const text = decoder ? decoder.decode(chunk, { stream: true }) : Buffer.from(chunk).toString("latin1");
      done(null, text ? Buffer.from(text, "utf8") : undefined);
    },
    flush(done) {
      const rest = decoder?.decode() ?? "";
      done(null, rest ? Buffer.from(rest, "utf8") : undefined);
    },
  });
}

// RFC 3501 §5.1.3: printable ASCII as itself ("&" as "&-"), anything else as "&" + modified base64 of UTF-16BE + "-"
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+,";

export function encodeUtf7Imap(text: string): string {
  let out = "";
  let run: number[] = [];
  const flush = () => {
    if (!run.length) return;
    let bits = 0;
    let value = 0;
    out += "&";
    for (const unit of run) {
      for (const byte of [unit >> 8, unit & 0xff]) {
        value = (value << 8) | byte;
        bits += 8;
        while (bits >= 6) {
          bits -= 6;
          out += B64[(value >> bits) & 0x3f];
        }
      }
    }
    if (bits > 0) out += B64[(value << (6 - bits)) & 0x3f];
    out += "-";
    run = [];
  };
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x20 && code <= 0x7e) {
      flush();
      out += code === 0x26 ? "&-" : text[i];
    } else {
      run.push(code);
    }
  }
  flush();
  return out;
}

export function decodeUtf7Imap(text: string): string {
  return text.replace(/&([^-]*)-/g, (_all, encoded: string) => {
    if (!encoded) return "&";
    let bits = 0;
    let value = 0;
    const bytes: number[] = [];
    for (const ch of encoded) {
      const digit = B64.indexOf(ch);
      if (digit < 0) return `&${encoded}-`;
      value = ((value << 6) | digit) & 0xffffff;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        bytes.push((value >> bits) & 0xff);
      }
    }
    let out = "";
    for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i]! << 8) | bytes[i + 1]!);
    return out;
  });
}

export default { getCodec, encodingExists, decode, encode, decodeStream };
