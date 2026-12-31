// @vitest-environment jsdom
import { SPEECH_PACKS } from "@terno/core/speech";
import { describe, expect, it, vi } from "vitest";
import { speechHost } from "./host";
import { APPLE, bestLanguage, choiceOf, getAndPick, modelLanguage, offeredPacks, pickSpeech, useSpeech } from "./models";

const apple = [{ tag: "en-GB", ready: true }, { tag: "en-US", ready: true }, { tag: "es-MX", ready: false }];

describe("which model listens (plan 587)", () => {
  it("what was picked while it's here; else Apple's; else the first one here with the person's language", () => {
    const wanted = ["es-MX", "en"];
    expect(choiceOf({ installed: [], apple, picked: null }, wanted)).toEqual({ model: APPLE, language: "es-MX" });
    expect(choiceOf({ installed: ["en-es-it-pt"], apple, picked: { model: "en-es-it-pt", language: "it" } }, wanted)).toEqual({ model: "en-es-it-pt", language: "it" });
    // removed since: Apple's again
    expect(choiceOf({ installed: [], apple, picked: { model: "en-es-it-pt", language: "it" } }, wanted)).toEqual({ model: APPLE, language: "es-MX" });
    // a language it no longer has: theirs
    expect(choiceOf({ installed: [], apple, picked: { model: APPLE, language: "fr-FR" } }, ["en-US"])).toEqual({ model: APPLE, language: "en-US" });
    expect(choiceOf({ installed: ["ja", "en-ru-uk"], apple: [], picked: null }, ["uk"])).toEqual({ model: "en-ru-uk", language: "uk" });
    expect(choiceOf({ installed: ["ja"], apple: [], picked: null }, ["uk"])).toEqual({ model: "ja", language: "ja" });
    expect(choiceOf({ installed: [], apple: [], picked: { model: APPLE, language: "en-US" } }, wanted)).toBeNull();
    expect(choiceOf({ installed: null, apple: [], picked: null }, wanted)).toBeNull();
  });

  it("a pack hears a language by its own name for it", () => {
    expect(modelLanguage({ model: "nl-sv-no-da-is-af", language: "nb" })).toBe("no-Bokmål");
    expect(modelLanguage({ model: "ku", language: "ckb" })).toBe("ku-Sorani");
    expect(modelLanguage({ model: "en-es-it-pt", language: "es" })).toBe("es");
  });

  it("a region of one's own first, then any of the language", () => {
    expect(bestLanguage(["en-GB", "en-US"], ["en-US"])).toBe("en-US");
    expect(bestLanguage(["en-GB", "en-US"], ["en-AU"])).toBe("en-GB");
    expect(bestLanguage(["en-GB"], ["fr"])).toBeNull();
  });

  it("offers the packs with the person's languages first, the one with most of them leading, never one that's here", () => {
    const { packs, suggested } = offeredPacks([], ["es-MX", "en-US"]);
    expect(packs[0]!.id).toBe("en-es-it-pt");
    expect(packs.slice(0, suggested).every((p) => p.languages.some((l) => /^(en|es)\b/.test(l.tag)))).toBe(true);
    expect(packs).toHaveLength(SPEECH_PACKS.length);
    expect(offeredPacks(["en-es-it-pt"], ["es"]).packs.map((p) => p.id)).not.toContain("en-es-it-pt");
  });

  it("the catalogue names each pack once, each language once in it, each file by a whole hash", () => {
    expect(new Set(SPEECH_PACKS.map((p) => p.id)).size).toBe(SPEECH_PACKS.length);
    for (const p of SPEECH_PACKS) {
      expect(p.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(new Set(p.languages.map((l) => l.tag)).size).toBe(p.languages.length);
      for (const l of p.languages) expect(() => new Intl.Locale(l.tag)).not.toThrow();
    }
  });

  it("chosen before it's here, a pack listens once it comes, unless something else was chosen meanwhile or it never came", async () => {
    const get = vi.spyOn(speechHost(), "get");
    const start = () => useSpeech.setState({ installed: [], apple, picked: null });
    start();
    get.mockResolvedValue("done");
    await getAndPick("en-es-it-pt");
    expect(useSpeech.getState().picked?.model).toBe("en-es-it-pt");
    start();
    get.mockImplementation(async () => (pickSpeech({ model: APPLE, language: "en-GB" }), "done"));
    await getAndPick("en-es-it-pt");
    expect(useSpeech.getState().picked).toEqual({ model: APPLE, language: "en-GB" });
    start();
    get.mockResolvedValue("offline");
    await getAndPick("en-es-it-pt");
    expect(useSpeech.getState().picked).toBeNull();
    get.mockRestore();
  });
});
