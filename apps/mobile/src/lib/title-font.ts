import { Platform, type TextStyle } from "react-native";

/**
 * Plan 441: a newsletter's title in Newsreader, bundled (`assets/fonts/NewsreaderTitle.ttf`, built in by
 * `plugins/fonts.js`): one static face, pinned at Medium for 25 pt. Its PostScript name (iOS's lookup) and its file's name
 * (Android's) are the one family the style names. No `fontWeight`: the weight is in the file.
 *
 * The font draws Latin only. A title with a letter or mark it doesn't draw (Greek, Cyrillic, Chinese, ĳ, ー…) keeps the
 * system serif whole (plan 440's), rather than a serif title with those letters in the system sans; the check is the
 * font's own letters (`LETTERS`, its cmap's, which a test reads from the file), on the subject composed (NFC), so a
 * Vietnamese title written with combining marks reads as the one written precomposed (Codex's plan critique, 5, 6).
 * Digits, punctuation, symbols and emoji (with their variation selectors and keycaps) don't decide: one the font lacks
 * falls back by itself.
 */
export const TITLE_FAMILY = "NewsreaderTitle";

/** the letters and marks the font draws, as code point ranges (hex, "from-to" or one) */
export const LETTERS =
  "41-5a 61-7a aa b5 ba c0-d6 d8-f6 f8-131 134-148 14a-17e 18f 192 1a0-1a1 1af-1b0 1c4-1cc 1e6-1e7 1ea-1eb 1fa-21b 22a-22d 230-233 237 259 2b9-2ba 2bc 2c6-2c7 300-304 306-30c 30f 311-312 31b 323-324 326-328 32e 331 335 1e80-1e85 1e9e 1ea0-1ef9 fb00-fb04";

const LETTER_OR_MARK = /[\p{L}\p{M}]/gu;
/** marks that pick how an emoji shows (variation selectors, the keycap), not letters: ❤️ ✈️ 1️⃣ don't decide (Astra's code review, 1) */
const EMOJI_MARK = /^[\u{FE00}-\u{FE0F}\u{20E3}\u{E0100}-\u{E01EF}]$/u;

let drawn: Set<number> | null = null;
/** `LETTERS` as a set, built on the first title (a few hundred numbers) */
function letters() {
  if (drawn) return drawn;
  const set = new Set<number>();
  for (const range of LETTERS.split(" ")) {
    const [from, to = from] = range.split("-").map((h) => parseInt(h, 16));
    for (let c = from!; c <= to!; c++) set.add(c);
  }
  drawn = set;
  return set;
}

/** whether Newsreader draws every letter and mark of `subject` */
export function newsreaderDraws(subject: string) {
  const set = letters();
  for (const [ch] of subject.normalize("NFC").matchAll(LETTER_OR_MARK)) if (!set.has(ch.codePointAt(0)!) && !EMOJI_MARK.test(ch)) return false;
  return true;
}

const NEWSREADER: TextStyle = { fontFamily: TITLE_FAMILY, fontSize: 25, lineHeight: 31, letterSpacing: -0.25 };
const SYSTEM_SERIF: TextStyle = { fontFamily: Platform.OS === "ios" ? "ui-serif" : "serif", fontSize: 24, lineHeight: 30, letterSpacing: Platform.OS === "ios" ? -0.3 : 0, fontWeight: "500" };

/** the title's type for this subject; `bundled`: it's Newsreader's (the references inside then ask no weight) */
export function titleFont(subject: string): { style: TextStyle; bundled: boolean } {
  const bundled = newsreaderDraws(subject);
  return { style: bundled ? NEWSREADER : SYSTEM_SERIF, bundled };
}
