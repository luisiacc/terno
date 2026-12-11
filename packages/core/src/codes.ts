import { CODE_WORDS } from "@terno/i18n";
import { baseSubject, normalizeText } from "./text";

/** A code is offered only on mail at most this old (plan 72). */
export const CODE_MAX_AGE = 2 * 3_600_000;
/** Mail dated a little ahead (the sender's clock) still counts as fresh. */
export const CODE_CLOCK_SKEW = 5 * 60_000;
const SUBJECT_CAP = 1_000;
/** How much of a body findCode reads: a caller holding the body in parts needs no more than this (plan 261). */
export const CODE_TEXT_MAX = 20_000;
const BODY_CAP = CODE_TEXT_MAX;

/** Scripts written without spaces: their words match anywhere, not only between word boundaries. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// every language's words, whatever the UI's: the mail's language is what counts
const WORDS = new RegExp(
  [...new Set(Object.values(CODE_WORDS).flat().map(normalizeText))].map((w) => (UNSPACED.test(w) ? escape(w) : `(?<![\\p{L}\\p{N}])${escape(w)}(?![\\p{L}\\p{N}])`)).join("|"),
  "gu",
);
/**
 * Six digits standing alone: together, split 3+3 by one space or hyphen, or one per box ("1 2 3 4 5 6", as HTML
 * templates lay them out). Not inside an id ("A123456", "#123456"), an amount ("$123456", "12.123456"), a phone
 * number ("650 253 0000"), a reference ("123456/789"), a date or a time.
 */
const CANDIDATE = /(?<![\p{L}\p{N}_#$€£¥+/@=]|[\p{L}\p{N}][.,-]|\p{N}\s)(\d{3}[ -]?\d{3}|\d(?:\s\d){5})(?![\p{L}\p{N}_%]|[.,/:-]? ?\p{N})/gu;
/**
 * Where replied-to history starts ("On … wrote:", "El … escribió:", "-- Original message --", and the "From: … Sent: …
 * Subject:" header, which an HTML reply's text keeps once its quote is flattened: plan 261 reads the whole body, past the
 * snippet), anywhere in a line: a list snippet runs a body's lines together. Plan 394: in every language the reader folds
 * (English, Spanish, French, German, Italian, Portuguese, Dutch), and the "---- On … wrote ----" form.
 */
const QUOTE_HEADER = new RegExp(
  String.raw`(?:^|\s)(?:` +
  [
    String.raw`(?:on|el|le|il|em) .{0,120}? (?:wrote|escribi[oó]|a écrit|ha scritto|escreveu) ?:`,
    String.raw`(?:am|op) .{0,120}? (?:schrieb|schreef) .{0,200}?:`,
    String.raw`-{2,} ?on .{0,200}? wrote ?-{2,}`,
    String.raw`-{2,} ?(?:mensaje (?:original|reenviado)|original message|forwarded message|message d'origine|ursprüngliche nachricht|messaggio (?:originale|inoltrato)|mensagem (?:original|encaminhada)|oorspronkelijk bericht|doorgestuurd bericht) ?-{2,}`,
    String.raw`(?:from|de|von|da|van) ?: [^]{0,200}?\s(?:sent|enviado(?: el)?|enviada|gesendet|envoyé|inviato|verzonden) ?: [^]{0,200}?\s(?:subject|asunto|betreff|objet|oggetto|assunto|onderwerp) ?:`,
  ].join("|") + ")",
  "i",
);
const URL = /\b(?:https?:\/\/|www\.|mailto:)\S+/gi;

interface Span {
  start: number;
  end: number;
}

function spans(re: RegExp, text: string): (Span & { value: string })[] {
  return [...text.matchAll(re)].map((m) => ({ start: m.index, end: m.index + m[0].length, value: m[0] }));
}

/** What this message itself says: quoted lines and the replied-to history go (an old code must not come back in a reply). */
function ownText(text: string): string {
  const head = text.slice(0, BODY_CAP);
  const cut = QUOTE_HEADER.exec(head);
  return (cut ? head.slice(0, cut.index) : head)
    .split("\n")
    .filter((line) => !line.trimStart().startsWith(">"))
    .join("\n");
}

/**
 * In one stretch of text: the code closest to a word that announces it, at any distance (plan 261: the word and a code
 * are enough). One pass: both lists come in order.
 */
function closest(text: string): { code: string | null; announced: boolean; codes: Set<string> } {
  const words = spans(WORDS, text);
  const candidates = spans(CANDIDATE, text);
  const codes = new Set(candidates.map((c) => c.value.replace(/\D/g, "")));
  let best: string | null = null;
  let bestGap = Infinity;
  let w = 0;
  for (const c of candidates) {
    // the last word starting before this code, and the one after it, are the only ones that can be closest
    while (w + 1 < words.length && words[w + 1]!.start <= c.start) w++;
    for (const word of [words[w], words[w + 1]]) {
      if (!word) continue;
      const gap = c.start >= word.end ? c.start - word.end : word.start >= c.end ? word.start - c.end : 0;
      if (gap < bestGap) {
        bestGap = gap;
        best = c.value.replace(/\D/g, "");
      }
    }
  }
  return { code: best, announced: words.length > 0, codes };
}

/**
 * The verification code a message carries, or null (plan 72). Simple on purpose: six digits and a word like
 * "code" or "código" (plan 261: anywhere in the message's own text; the closest to a word wins). `body` is the text the reader shows (an HTML body's visible text: the renderer's `mailText`).
 * The subject (not a reply's) wins over the body; a subject that announces a code ("Your sign-in code") takes the
 * body's only six-digit number even when no word sits beside it.
 */
export function findCode(subject: string, body: string | null): string | null {
  // a reply's or forward's subject repeats the original's: its code is the old one
  const reply = baseSubject(subject) !== subject.trim();
  const head = closest(reply ? "" : normalizeText(subject.slice(0, SUBJECT_CAP)));
  if (head.code) return head.code;
  const own = closest(normalizeText(ownText(body ?? "").replace(URL, " ")));
  if (own.code) return own.code;
  return head.announced && own.codes.size === 1 ? [...own.codes][0]! : null;
}

const NAMES_CODE = new RegExp(WORDS.source, "u");

/**
 * Plan 243: whether some words (an item's, the reader's) name the code a message carries: a word that announces one, or
 * its digits as `CANDIDATE` reads them (together, 3+3, one per box or line), never inside an id, an amount or a reference.
 */
export function namesCode(text: string, code: string): boolean {
  const said = normalizeText(text);
  if (NAMES_CODE.test(said)) return true;
  const digits = new RegExp(String.raw`(?<![\p{L}\p{N}_#$€£¥+/@=]|[\p{L}\p{N}][.,-]|\p{N}\s)(?:${code.slice(0, 3)}[ -]?${code.slice(3)}|${code.split("").join(String.raw`\s`)})(?![\p{L}\p{N}_%]|[.,/:-]? ?\p{N})`, "u");
  return digits.test(said);
}

/** Whether a message is recent enough to offer its code. */
export function codeFresh(date: number, now: number): boolean {
  const age = now - date;
  return Number.isFinite(age) && age >= -CODE_CLOCK_SKEW && age <= CODE_MAX_AGE;
}

/** When a fresh message's code stops being offered. */
export function codeExpiry(date: number): number {
  return date + CODE_MAX_AGE;
}
