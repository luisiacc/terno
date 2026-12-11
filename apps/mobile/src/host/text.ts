import { makeTextDecoder, type DecoderClass, type NativeDecoder } from "./text-decoder";
import { makeSegmenter, type SegmenterClass, type WordBreaks } from "./word-segmenter";

/** terno-text's calls (plan 384 §2), as `installText` takes them */
export type NativeText = { decoder(): object; wordBreaks: WordBreaks };

/**
 * Plan 384 §2: on the screens' runtime, `TextDecoder` for every encoding of the Encoding Standard and `Intl.Segmenter`'s
 * words from the system, each over the one already there (Hermes' decoder, FormatJS's segmenter).
 */
export function installText(g: { TextDecoder?: unknown; Intl: { Segmenter?: unknown } }, native: NativeText): void {
  g.TextDecoder = makeTextDecoder(g.TextDecoder as DecoderClass, native.decoder() as NativeDecoder);
  if (g.Intl.Segmenter) g.Intl.Segmenter = makeSegmenter(g.Intl.Segmenter as SegmenterClass, (text, locale) => native.wordBreaks(text, locale));
}
