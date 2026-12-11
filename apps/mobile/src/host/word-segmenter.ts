/**
 * Plan 384 §2: `Intl.Segmenter`'s word granularity from the system's word breaks (terno-text's `wordBreaks`: ICU's
 * dictionaries on Android, CFStringTokenizer on iOS), so 東京都内 splits as 東京 / 都内 rather than a character at a
 * time; grapheme and sentence stay with the segmenter under it (FormatJS's). The segments have Intl's shape.
 */
type Segment = { segment: string; index: number; input: string; isWordLike?: boolean };
type Segments = Iterable<Segment> & { containing(index?: number): Segment | undefined };
type BaseSegmenter = { segment(input: string): Segments; resolvedOptions(): { locale: string; granularity: string } };
export type SegmenterClass = (new (locales?: string | string[], options?: { granularity?: string }) => BaseSegmenter) & {
  supportedLocalesOf(locales?: string | string[], options?: object): string[];
};
export type WordBreaks = (text: string, locale: string) => readonly number[];

export function wordSegments(input: string, breaks: readonly number[]): Segments {
  const list: Segment[] = [];
  let start = 0;
  for (let i = 0; i + 1 < breaks.length; i += 2) {
    const end = breaks[i]!;
    if (end <= start) continue;
    list.push({ segment: input.slice(start, end), index: start, input, isWordLike: breaks[i + 1] === 1 });
    start = end;
  }
  return {
    [Symbol.iterator]: () => list[Symbol.iterator](),
    containing(index = 0) {
      return list.find((s) => index >= s.index && index < s.index + s.segment.length);
    },
  };
}

export function makeSegmenter(Base: SegmenterClass, wordBreaks: WordBreaks) {
  return class Segmenter {
    private readonly base: BaseSegmenter;
    private readonly words: boolean;

    constructor(locales?: string | string[], options?: { granularity?: string }) {
      this.base = new Base(locales, options);
      this.words = this.base.resolvedOptions().granularity === "word";
    }

    static supportedLocalesOf(locales?: string | string[], options?: object): string[] {
      return Base.supportedLocalesOf(locales, options);
    }

    resolvedOptions() {
      return this.base.resolvedOptions();
    }

    segment(input: string): Segments {
      if (!this.words) return this.base.segment(input);
      const text = String(input);
      return wordSegments(text, wordBreaks(text, this.base.resolvedOptions().locale));
    }
  };
}
