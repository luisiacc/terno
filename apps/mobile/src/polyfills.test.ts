import { afterAll, describe, expect, it, vi } from "vitest";

// Hermes has none of these: take them away before the polyfills and i18n load, as on the phone
const native = vi.hoisted(() => {
  const saved = { Locale: Intl.Locale, PluralRules: Intl.PluralRules, ListFormat: Intl.ListFormat, Segmenter: Intl.Segmenter, getCanonicalLocales: Intl.getCanonicalLocales };
  for (const name of Object.keys(saved)) Reflect.deleteProperty(Intl, name);
  // Astra's review of step 2 (11): Node's crypto goes too, so the test sees whether the entry installs the phone's
  const crypto = Object.getOwnPropertyDescriptor(globalThis, "crypto")!;
  Reflect.deleteProperty(globalThis, "crypto");
  const decompression = Object.getOwnPropertyDescriptor(globalThis, "DecompressionStream")!;
  Reflect.deleteProperty(globalThis, "DecompressionStream");
  return { saved, crypto, decompression };
});

// the native module's JS can't load under Node: a stand-in that says it was asked
const expo = vi.hoisted(() => ({ getRandomValues: vi.fn((a: Uint8Array) => a.fill(7)), randomUUID: vi.fn(() => "from-expo"), digest: vi.fn(async () => new Uint8Array([5]).buffer) }));
vi.mock("expo-crypto", () => expo);
// terno-text (plan 384 §2), played by Node's ICU: what the entry asks it is recorded
const text = vi.hoisted(() => {
  const asked: string[] = [];
  // Hermes' decoder knows UTF-8, UTF-16LE, windows-1252 and ISO-8859, not Shift_JIS
  const Node = globalThis.TextDecoder;
  globalThis.TextDecoder = class extends Node {
    constructor(label?: string, options?: TextDecoderOptions) {
      super(label, options);
      if (this.encoding === "shift_jis") throw new RangeError("Unknown encoding: shift_jis");
    }
  };
  return {
    asked,
    TernoText: {
      decoder: () => ({
        supports: (name: string) => name === "shift_jis",
        decode: (bytes: Uint8Array, name: string, fatal: boolean) => (asked.push(`decode ${name}`), new Node(name, { fatal }).decode(bytes)),
      }),
      wordBreaks: (s: string, locale: string) => (asked.push(`words ${locale}`), [...new native.saved.Segmenter(locale, { granularity: "word" }).segment(s)].flatMap((w) => [w.index + w.segment.length, w.isWordLike ? 1 : 0])),
    },
  };
});
vi.mock("terno-text", () => ({ TernoText: text.TernoText }));

import "./polyfills";
import { formatList, LOCALE_IDS, LOCALES, setLocale, t } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";

afterAll(() => {
  setLocale("en", en);
  Object.assign(Intl, native.saved);
  Object.defineProperty(globalThis, "crypto", native.crypto);
  Object.defineProperty(globalThis, "DecompressionStream", native.decompression);
});

describe("the phone's polyfills", () => {
  it("give plurals and lists back to an engine without them", () => {
    expect(Intl.PluralRules).not.toBe(native.saved.PluralRules);
    setLocale("es", es);
    expect(t("list.row.messagesWord", { count: 3 })).toBe("mensajes");
    expect(t("list.row.messagesWord", { count: 1 })).toBe("mensaje");
    expect(formatList(["Ana", "Marta", "Jonas"])).toBe("Ana, Marta y Jonas");
  });

  it("plan 376: give back words and graphemes for AI's cut at a word", () => {
    expect(Intl.Segmenter).not.toBe(native.saved.Segmenter);
    const words = [...new Intl.Segmenter("en", { granularity: "word" }).segment("Send the lease")].filter((s) => s.isWordLike).map((s) => s.segment);
    expect(words).toEqual(["Send", "the", "lease"]);
    expect([...new Intl.Segmenter("en", { granularity: "grapheme" }).segment("e\u0301👍🏽")]).toHaveLength(2);
  });

  it("plan 384: decode a charset Hermes lacks and split words through terno-text", () => {
    text.asked.length = 0;
    expect(new TextDecoder("sjis").decode(new Uint8Array([0x93, 0x8c, 0x8b, 0x9e]))).toBe("東京");
    expect(text.asked).toEqual(["decode shift_jis"]);
    expect(new TextDecoder("sjis").encoding).toBe("shift_jis");
    expect(new TextDecoder().decode(new Uint8Array([0xc3, 0xa9]))).toBe("é");
    text.asked.length = 0;
    expect([...new Intl.Segmenter("ja", { granularity: "word" }).segment("東京都内で")].map((s) => s.segment)).toEqual(["東京", "都内", "で"]);
    expect(text.asked).toEqual(["words ja"]);
  });

  it("take a region in the phone's language (Mexican Spanish)", () => {
    expect(new Intl.PluralRules("es-MX").select(3)).toBe("other");
    expect(new Intl.ListFormat("es-MX", { type: "conjunction" }).format(["Ana", "Marta"])).toBe("Ana y Marta");
  });

  it("carry data for every language Terno ships", () => {
    for (const id of LOCALE_IDS) {
      const tag = LOCALES[id].tag;
      expect(Intl.PluralRules.supportedLocalesOf([tag]), id).toHaveLength(1);
      expect(Intl.ListFormat.supportedLocalesOf([tag]), id).toHaveLength(1);
    }
  });

  it("plan 376: give the engine crypto from the device's random source and the @noble subset", async () => {
    expect(crypto.getRandomValues(new Uint8Array(3))).toEqual(new Uint8Array([7, 7, 7]));
    expect(expo.getRandomValues).toHaveBeenCalledTimes(1);
    expect(crypto.randomUUID()).toBe("from-expo");
    const e = await crypto.subtle.importKey("raw-seed" as "raw", new Uint8Array(32), { name: "ML-DSA-65" }, false, ["sign"]).catch((x: unknown) => x);
    expect((e as DOMException).name).toBe("NotSupportedError");
    expect(new Uint8Array(await crypto.subtle.digest("SHA-512", new Uint8Array(1)))).toEqual(new Uint8Array([5]));
    expect(expo.digest).toHaveBeenCalledWith("SHA-512", new Uint8Array(1));
  });

  it("plan 376: give the Gmail check a DecompressionStream", () => {
    expect(globalThis.DecompressionStream).not.toBe(native.decompression.value);
    expect(new DecompressionStream("gzip").readable).toBeDefined();
  });
});
