import { describe, expect, it } from "vitest";
import { makeSegmenter, type SegmenterClass } from "./word-segmenter";

/** the system's word breaks, played by Node's ICU, which is what Android's are */
const breaks = (text: string, locale: string) => [...new Intl.Segmenter(locale, { granularity: "word" }).segment(text)].flatMap((s) => [s.index + s.segment.length, s.isWordLike ? 1 : 0]);
const asked: string[] = [];
const Segmenter = makeSegmenter(Intl.Segmenter as unknown as SegmenterClass, (text, locale) => {
  asked.push(locale);
  return breaks(text, locale);
});
const plain = (it: Iterable<{ segment: string; index: number; isWordLike?: boolean }>) => [...it].map(({ segment, index, isWordLike }) => ({ segment, index, isWordLike }));

describe("Intl.Segmenter's words from the system (plan 384 §2)", () => {
  it("gives Intl's segments: text, index, input, word-likeness", () => {
    for (const text of ["Send the signed lease, today.", "東京都内で", "¿Mañana a las 9?", "", "a 👍🏽 b"]) {
      const ours = [...new Segmenter("en", { granularity: "word" }).segment(text)];
      expect(plain(ours)).toEqual(plain(new Intl.Segmenter("en", { granularity: "word" }).segment(text)));
      for (const s of ours) expect(s.input).toBe(text);
    }
  });

  it("asks with the resolved locale; graphemes stay the segmenter's own", () => {
    asked.length = 0;
    new Segmenter("es", { granularity: "word" }).segment("hola");
    expect(asked).toEqual(["es"]);
    expect([...new Segmenter("en", { granularity: "grapheme" }).segment("éa")].map((s) => s.segment)).toEqual(["é", "a"]);
    expect(asked).toEqual(["es"]);
  });

  it("finds the segment containing an index", () => {
    const segments = new Segmenter("en", { granularity: "word" }).segment("one two");
    expect(segments.containing(5)?.segment).toBe("two");
    expect(segments.containing(3)?.segment).toBe(" ");
    expect(segments.containing(99)).toBeUndefined();
  });
});
