import { encodingName } from "./encodings";

/** terno-text's decoder (plan 384 §2): the system's converters, for the Encoding Standard's names */
export type NativeDecoder = { decode(bytes: Uint8Array, name: string, fatal: boolean): string | null; supports(name: string): boolean };

// the web's names for these (the phone's TypeScript has no DOM library)
type BufferSource = ArrayBuffer | ArrayBufferView;
type DecoderOptions = { fatal?: boolean; ignoreBOM?: boolean };
type PlatformDecoder = { decode(input?: BufferSource, options?: { stream?: boolean }): string; readonly encoding: string };
export type DecoderClass = new (label?: string, options?: DecoderOptions) => PlatformDecoder;

const bytesOf = (input?: BufferSource): Uint8Array =>
  input === undefined ? new Uint8Array(0) : ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : new Uint8Array(input);

function joined(parts: Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0]!;
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** UTF-16BE's bytes as UTF-16LE's (an odd last byte stays, for the decoder to call invalid) */
function swapped(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    out[i] = bytes[i + 1]!;
    out[i + 1] = bytes[i]!;
  }
  if (bytes.length % 2) out[bytes.length - 1] = bytes[bytes.length - 1]!;
  return out;
}

/** The standard's x-user-defined: ASCII as is, 0x80–0xFF into the private use area at U+F780 */
function userDefined(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += String.fromCharCode(b < 0x80 ? b : 0xf700 + b);
  return out;
}

/**
 * Plan 384 §2: `TextDecoder` for every encoding of the Encoding Standard, over the platform's own (Hermes': UTF-8, UTF-16LE,
 * windows-1252 and the ISO-8859 family). A label resolves to the standard's name first; a name the platform decodes as
 * itself stays the platform's; UTF-16BE and x-user-defined are done here; anything else goes to the system's converters
 * (`native`), and an encoding neither knows throws `RangeError`, as the standard's constructor does.
 *
 * Streaming is the platform's for what it decodes (an HTTP body read in chunks, `@terno/mail`'s http-body, stays
 * incremental), and UTF-16BE and x-user-defined stream here. Only the system's converters don't: `{ stream: true }` keeps
 * their bytes and returns "", and the call without it decodes them all (a multibyte state can't be cut at any byte, and
 * they take whole inputs), so a `fatal` error shows at that last call. postal-mime decodes whole parts.
 */
export function makeTextDecoder(platform: DecoderClass, native: NativeDecoder | null) {
  const platformOwn = new Map<string, boolean>();
  const own = (name: string): boolean => {
    let known = platformOwn.get(name);
    if (known === undefined) {
      try {
        known = new platform(name).encoding === name;
      } catch {
        known = false;
      }
      platformOwn.set(name, known);
    }
    return known;
  };

  return class TextDecoder {
    readonly encoding: string;
    readonly fatal: boolean;
    readonly ignoreBOM: boolean;
    /** one call's text; `stream` says more bytes follow */
    private readonly step: (bytes: Uint8Array, stream: boolean) => string;

    constructor(label: string = "utf-8", options: DecoderOptions = {}) {
      const name = encodingName(String(label));
      const fatal = Boolean(options.fatal);
      const ignoreBOM = Boolean(options.ignoreBOM);
      const refused = () => new RangeError(`The "${String(label)}" encoding is not supported`);
      if (!name || name === "replacement") throw refused();
      if (own(name)) {
        const d = new platform(name, { fatal, ignoreBOM });
        this.step = (bytes, stream) => d.decode(bytes, { stream });
      } else if (name === "utf-16be" && own("utf-16le")) {
        const d = new platform("utf-16le", { fatal, ignoreBOM });
        let odd: number | null = null; // a chunk's last byte, waiting for its pair
        this.step = (bytes, stream) => {
          let all = odd === null ? bytes : joined([Uint8Array.of(odd), bytes]);
          odd = null;
          if (stream && all.length % 2) {
            odd = all[all.length - 1]!;
            all = all.subarray(0, -1);
          }
          return d.decode(swapped(all), { stream });
        };
      } else if (name === "x-user-defined") {
        this.step = userDefined;
      } else if (native?.supports(name)) {
        let held: Uint8Array[] = [];
        this.step = (bytes, stream) => {
          if (stream) {
            // a copy: the caller may reuse its buffer for the next chunk
            held.push(bytes.slice());
            return "";
          }
          const all = held.length ? joined([...held, bytes]) : bytes;
          held = [];
          const text = native.decode(all, name, fatal);
          if (text === null) throw new TypeError(`The encoded data was not valid for encoding ${name}`);
          return text;
        };
      } else {
        throw refused();
      }
      this.encoding = name;
      this.fatal = fatal;
      this.ignoreBOM = ignoreBOM;
    }

    decode(input?: BufferSource, options: { stream?: boolean } = {}): string {
      return this.step(bytesOf(input), Boolean(options.stream));
    }
  };
}
