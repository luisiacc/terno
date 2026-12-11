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
