import { onboardingSample } from "@terno/client/onboarding-sample";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterEach, describe, expect, it } from "vitest";
import { askReelPlan } from "./ask-reel";

afterEach(() => setLocale("en", en));

describe("plan 497: Ask's film", () => {
  for (const [locale, words] of [["en", en], ["es", es]] as const) {
    it(`one beat at a time, in order, with the answer held to be read, in ${locale}`, () => {
      setLocale(locale, words);
      const { find, write, end, cues } = askReelPlan(onboardingSample().ask);
      const beats = [find.typed, find.sent, [find.looking, find.answer[0]], find.answer, find.source, write.typed, write.sent, [write.lookingUp, write.writing], [write.writing, write.draft[0]], write.draft, write.body, write.subject] as const;
      for (const [i, beat] of beats.entries()) {
        expect(beat[1], `beat ${i}`).toBeGreaterThan(beat[0]);
        if (i) expect(beat[0], `beat ${i}`).toBeGreaterThanOrEqual(beats[i - 1]![1]);
      }
      expect(write.typed[0] - find.source[1]).toBeGreaterThanOrEqual(1500);
      expect(end).toBeGreaterThan(write.subject[1]);
      // the chime (1.4 s) sounds out before its player closes
      expect(end - write.subject[0]).toBeGreaterThanOrEqual(1400);
      // a film, not a wait
      expect(end).toBeLessThanOrEqual(15_000);
      expect(cues.map((c) => c.at)).toEqual(cues.map((c) => c.at).sort((a, b) => a - b));
      expect(cues.at(-1)).toEqual({ at: end, end: true });
    });
  }

  it("is felt as Ask is: each question sent, and the draft ready", () => {
    const plan = askReelPlan(onboardingSample().ask);
    expect(plan.cues.filter((c) => c.haptic).map((c) => [c.haptic, c.at])).toEqual([["gather", plan.find.sent[0]], ["gather", plan.write.sent[0]], ["landed", plan.write.subject[0]]]);
  });
});
