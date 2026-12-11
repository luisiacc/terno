import { describe, expect, it } from "vitest";
import { makeTextDecoder, type DecoderClass, type NativeDecoder } from "./text-decoder";

/** Hermes' own decoder: what it knows, under its names (plan 376's runtime screen) */
const HERMES = new Set(["utf-8", "utf-16le", "windows-1252", ...[2, 3, 4, 5, 6, 7, 8, 10, 13, 14, 15, 16].map((n) => `iso-8859-${n}`)]);
const Hermes = class {
  private readonly d: TextDecoder;
  constructor(label = "utf-8", options?: TextDecoderOptions) {
    const d = new TextDecoder(label, options);
    if (!HERMES.has(d.encoding)) throw new RangeError(`Unknown encoding: ${label}`);
    this.d = d;
  }
  get encoding() {
    return this.d.encoding;
  }
  decode(input?: AllowSharedBufferSource, options?: TextDecodeOptions) {
    return this.d.decode(input, options);
  }
} as unknown as DecoderClass;

/** the system's converters, played by Node's ICU */
const asked: string[] = [];
const system: NativeDecoder = {
  supports: (name) => !["utf-8", "utf-16le", "utf-16be", "x-user-defined", "replacement"].includes(name),
  decode(bytes, name, fatal) {
    asked.push(name);
    try {
      return new TextDecoder(name, { fatal }).decode(bytes);
    } catch {
      return null;
    }
  },
};

const Decoder = makeTextDecoder(Hermes, system);
const b = (...bytes: number[]) => new Uint8Array(bytes);

const SAMPLES: [label: string, bytes: Uint8Array, text: string][] = [
  ["shift_jis", b(0x93, 0x8c, 0x8b, 0x9e), "東京"],
  ["windows-31j", b(0x87, 0x40), "①"],
  ["euc-kr", b(0xc7, 0xd1, 0xb1, 0xb9), "한국"],
  ["gb2312", b(0xd6, 0xd0, 0xce, 0xc4), "中文"],
  ["gb18030", b(0x81, 0x30, 0x81, 0x30), "\u0080"],
  ["big5", b(0xa4, 0xa4, 0xa4, 0xe5), "中文"],
  ["windows-1251", b(0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2), "Привет"],
  ["koi8-r", b(0xf0, 0xd2, 0xc9, 0xd7, 0xc5, 0xd4), "Привет"],
  ["iso-2022-jp", b(0x1b, 0x24, 0x42, 0x46, 0x7c, 0x4b, 0x5c, 0x1b, 0x28, 0x42), "日本"],
  ["euc-jp", b(0xc6, 0xfc, 0xcb, 0xdc), "日本"],
];

describe("TextDecoder over Hermes' and the system's (plan 384 §2)", () => {
  it("decodes each sample as Node's ICU does, reporting the standard's name", () => {
    for (const [label, bytes, text] of SAMPLES) {
      const d = new Decoder(label);
      expect(d.decode(bytes), label).toBe(text);
      expect(d.decode(bytes)).toBe(new TextDecoder(label).decode(bytes));
      expect(d.encoding).toBe(new TextDecoder(label).encoding);
    }
  });

  it("keeps Hermes' own for what it knows, and asks the system only for the rest", () => {
    asked.length = 0;
    expect(new Decoder("latin1").decode(b(0x80, 0xe9))).toBe("€é");
    expect(new Decoder("utf8").decode(b(0xe2, 0x82, 0xac))).toBe("€");
    expect(new Decoder("l2").decode(b(0xa1))).toBe("Ą");
    expect(asked).toEqual([]);
    new Decoder("sjis").decode(b(0x41));
    expect(asked).toEqual(["shift_jis"]);
  });

  it("decodes UTF-16BE (with its mark, as postal-mime asks) and x-user-defined here", () => {
    expect(new Decoder("utf-16be").decode(b(0xfe, 0xff, 0x00, 0x41, 0x6c, 0x34))).toBe(new TextDecoder("utf-16be").decode(b(0xfe, 0xff, 0x00, 0x41, 0x6c, 0x34)));
    expect(new Decoder("utf-16be", { ignoreBOM: true }).decode(b(0xfe, 0xff, 0x00, 0x41))).toBe("﻿A");
    expect(new Decoder("utf-16be").decode(b(0x00, 0x41, 0x00))).toBe(new TextDecoder("utf-16be").decode(b(0x00, 0x41, 0x00)));
    expect(new Decoder("x-user-defined").decode(b(0x41, 0x80, 0xff))).toBe(new TextDecoder("x-user-defined").decode(b(0x41, 0x80, 0xff)));
    expect(new Decoder("utf-16be").encoding).toBe("utf-16be");
  });

  it("fatal throws TypeError on invalid bytes; otherwise U+FFFD", () => {
    expect(() => new Decoder("shift_jis", { fatal: true }).decode(b(0x82))).toThrow(TypeError);
    expect(new Decoder("shift_jis").decode(b(0x41, 0x82))).toBe(new TextDecoder("shift_jis").decode(b(0x41, 0x82)));
    expect(() => new Decoder("utf-8", { fatal: true }).decode(b(0xff))).toThrow(TypeError);
    expect(new Decoder("euc-kr", { fatal: true }).fatal).toBe(true);
  });

  it("refuses a label the standard doesn't know, replacement, and the system's encodings without the system", () => {
    expect(() => new Decoder("utf-7")).toThrow(RangeError);
    expect(() => new Decoder("iso-2022-kr")).toThrow(RangeError);
    const Bare = makeTextDecoder(Hermes, null);
    expect(() => new Bare("shift_jis")).toThrow(RangeError);
    expect(new Bare().encoding).toBe("utf-8");
  });

  it("Astra's review of plan 384 (4): what Hermes decodes streams through Hermes, chunk by chunk, not held to the end", () => {
    const bytes = new TextEncoder().encode("héllo 東京 😀 end");
    for (let cut = 0; cut <= bytes.length; cut++) {
      const d = new Decoder("utf-8");
      const first = d.decode(bytes.subarray(0, cut), { stream: true });
      expect(first, `cut at ${cut}`).toBe(new TextDecoder().decode(bytes.subarray(0, cut), { stream: true }));
      expect(first + d.decode(bytes.subarray(cut))).toBe("héllo 東京 😀 end");
    }
    // a whole first chunk is text at once, as http-body reads a response
    expect(new Decoder("utf-8").decode(new TextEncoder().encode("abc"), { stream: true })).toBe("abc");
    // fatal still shows on the chunk that holds the bad byte
    expect(() => new Decoder("utf-8", { fatal: true }).decode(b(0x61, 0xff), { stream: true })).toThrow(TypeError);
  });

  it("UTF-16BE and x-user-defined stream here, split anywhere", () => {
    const be = b(0xfe, 0xff, 0xd8, 0x3d, 0xde, 0x00, 0x00, 0x41, 0x6c, 0x34);
    const whole = new Decoder("utf-16be").decode(be);
    expect(whole).toBe("😀A水");
    for (let cut = 0; cut <= be.length; cut++) {
      for (let cut2 = cut; cut2 <= be.length; cut2++) {
        const d = new Decoder("utf-16be");
        const out = d.decode(be.subarray(0, cut), { stream: true }) + d.decode(be.subarray(cut, cut2), { stream: true }) + d.decode(be.subarray(cut2));
        expect(out, `cuts at ${cut}, ${cut2}`).toBe(whole);
      }
    }
    const d = new Decoder("utf-16be");
    expect(d.decode(b(0x00, 0x41, 0x00), { stream: true })).toBe("A");
    expect(d.decode()).toBe("\ufffd");
    expect(new Decoder("x-user-defined").decode(b(0x41, 0x80), { stream: true })).toBe("A\uf780");
  });

  it("the system's encodings decode whole at the last call, split anywhere, even inside a character", () => {
    const bytes = b(0x93, 0x8c, 0x8b, 0x9e, 0x41);
    for (let cut = 0; cut <= bytes.length; cut++) {
      const d = new Decoder("shift_jis");
      const chunk = new Uint8Array(bytes.subarray(0, cut));
      const out = d.decode(chunk, { stream: true }) + d.decode(bytes.subarray(cut));
      chunk.fill(0); // the caller's buffer, reused: the decoder kept its own copy
      expect(out, `cut at ${cut}`).toBe("東京A");
    }
    const d = new Decoder("shift_jis");
    expect(d.decode(b(0x93), { stream: true })).toBe("");
    expect(d.decode()).toBe(new TextDecoder("shift_jis").decode(b(0x93)));
  });

  it("takes an ArrayBuffer and a view at an offset", () => {
    const backing = b(0x00, 0x93, 0x8c, 0x00);
    expect(new Decoder("shift_jis").decode(new DataView(backing.buffer, 1, 2))).toBe("東");
    expect(new Decoder("shift_jis").decode(b(0x93, 0x8c).buffer)).toBe("東");
  });
});
