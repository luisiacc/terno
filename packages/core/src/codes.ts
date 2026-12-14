import { CODE_NOT_BEFORE, CODE_NOT_LABELS, CODE_NOT_LABELS_SHORT, CODE_NOT_UNITS, CODE_NOT_WORDS, CODE_WORDS } from "@terno/i18n";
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
/** Between a phrase's words: a few spaces or one line break, never a blank line (plan 452: "Dear Customer\n\nCode: …"). */
const PHRASE_SPACE = String.raw`(?:[ \t]{1,3}|[ \t]*\r?\n[ \t]*)`;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Each language's phrases as one alternation, matched as words (anywhere, in a script written without spaces). */
const wordsOf = (byLanguage: Record<string, readonly string[]>) =>
  // (a phrase may wrap: "postal\ncode", not across paragraphs)
  [...new Set(Object.values(byLanguage).flat().map(normalizeText))].map((w) => (UNSPACED.test(w) ? escape(w) : `(?<![\\p{L}\\p{N}])${escape(w).replace(/ /g, PHRASE_SPACE)}(?![\\p{L}\\p{N}])`)).join("|");
// every language's words, whatever the UI's: the mail's language is what counts
const WORDS = new RegExp(wordsOf(CODE_WORDS), "gu");
/** Plan 394: phrases where the word names something else ("promo code", "código postal"). */
const NOT_WORDS = new RegExp(wordsOf(CODE_NOT_WORDS), "gu");
const LABELS = [...new Set(Object.values(CODE_NOT_LABELS).flat().map(normalizeText))].map(escape).join("|");
/**
 * Plan 394: a label naming another kind of number right before a candidate, even across a line break ("Invoice No. 482913", "Factura
 * nº: 482913"). With its number sign it always counts ("your invoice number: 482913"); bare, not after "your", "the",
 * "tu"…: "verify your account: 482913" introduces a code.
 */
const LABEL_BEFORE = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:(?:${LABELS})[ \t.:#-]*(?:(?:no|nro|n°|number|numero|num)(?![\p{L}\p{N}])|#)|(?<!(?:your|my|our|the|this|tu|su|mi|nuestra|nuestro|la|el|tus|sus) )(?:${LABELS}))[ \t.:#°-]*$`,
  "u",
);
/**
 * Plan 452: for four and eight digits, every label counts, after "your" too ("your account 4242"), and so do the
 * short-number labels; only a verification target ("verify your phone number: 4829") introduces a code.
 */
const SHORT_LABEL_BEFORE = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?<!(?:verify|confirm|verifica|confirma|verificar|confirmar) (?:your|tu|su) )(?:${[...new Set([...Object.values(CODE_NOT_LABELS), ...Object.values(CODE_NOT_LABELS_SHORT)].flat().map(normalizeText))].map(escape).join("|")})[ \t.:#°-]*(?:(?:no|nro|n°|number|numero|num)(?![\p{L}\p{N}])[ \t.:#°-]*)?$`,
  "u",
);
/** Plan 394: a number such a phrase introduces ("Promo code: 482913") is its promo code, never the one-time one. */
const NOT_WORD_BEFORE = new RegExp(`(?:${wordsOf(CODE_NOT_WORDS)})[ \\t.:#-]*$`, "u");
/** How far back a candidate's label or phrase is looked for. */
const LABEL_REACH = 48;
/**
 * Eight, six or four digits standing alone (longest first, so a longer number is never read as a shorter one):
 * together, split 4+4 or 3+3 by one space or hyphen, or one per box ("1 2 3 4 5 6", as HTML templates lay them out).
 * Not inside an id ("A123456", "#123456"), an amount ("$123456", "12.123456"), a phone number ("650 253 0000"), a
 * reference ("123456/789"), a date or a time. Four and eight digits have stricter rules on top (`nearWord`, plan 452).
 */
const CANDIDATE = /(?<![\p{L}\p{N}_#$€£¥+/@=]|[\p{L}\p{N}][.,-]|\p{N}\s)(\d{4}[ -]?\d{4}|\d(?:\s\d){7}|\d{3}[ -]?\d{3}|\d(?:\s\d){5}|\d{4}|\d(?:\s\d){3})(?![\p{L}\p{N}_%]|[.,/:-]? ?\p{N})/gu;
/** Plan 452: how far a four- or eight-digit code may sit from its word, whitespace runs counted as one. */
const NEAR_REACH = 40;
const YEAR = /^(?:19|20)\d\d$/;
const MONTH = String.raw`(?:0[1-9]|1[0-2])`;
const DAY = String.raw`(?:0[1-9]|[12]\d|3[01])`;
/** Eight digits that read as a date (20261213, 13122026, 12132026) or two years (2025 2026). */
const DATE8 = new RegExp(String.raw`^(?:(?:19|20)\d\d${MONTH}${DAY}|${DAY}${MONTH}(?:19|20)\d\d|${MONTH}${DAY}(?:19|20)\d\d|(?:19|20)\d\d(?:19|20)\d\d)$`);
/** Currency codes, before or after an amount ("USD 1250", "1250 USD"). */
const CURRENCIES = ["usd", "us$", "eur", "gbp", "mxn", "cop", "crc", "ars", "clp", "brl", "cad", "aud", "jpy"];
/**
 * Right before a four- or eight-digit number: a currency sign or code, or a card's mask ("$ 1250", "USD 1250", "****
 * 4242", "•••• 4242", "XXXX 4242"). Emphasis ("**4829**") is no mask: `plainNumber` checks what follows.
 */
const MONEY_OR_MASK_BEFORE = new RegExp(String.raw`(?:\p{Sc}|[*•·●∙×]|(?<![\p{L}\p{N}])(?:x{2,}|${CURRENCIES.map(escape).join("|")}))[\s-]*$`, "u");
/** Language-free units: currency codes, time zones, clock and size abbreviations. */
const UNITS = [...CURRENCIES, "utc", "gmt", "edt", "cdt", "pst", "pdt", "cet", "cest", "bst", "am", "pm", "a.m.", "p.m.", "h", "hs", "km", "kg", "kb", "mb", "gb", "px", "mm", "cm"];
const UNIT_AFTER = new RegExp(
  String.raw`^(?:\s*(?:[%\p{Sc}]|(?:${[...new Set([...UNITS, ...Object.values(CODE_NOT_UNITS).flat()].map(normalizeText))].map(escape).join("|")})(?![\p{L}\p{N}]))|[-/.]?[\p{L}\p{N}])`,
  "u",
);
const NOT_BEFORE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...new Set(Object.values(CODE_NOT_BEFORE).flat().map(normalizeText))].map(escape).join("|")})(?![\\p{L}\\p{N}])`, "u");
const SENTENCE_END = /[.!?](?:\s|$)/;
/** A four-digit group across a line break, a run of spaces or a spaced hyphen: part of a longer number ("1234\n5678", "1234 - 5678"). */
const GROUP_AFTER = /^(?:\s+|\s*-\s*)\d{4}(?!\d)/;
const GROUP_BEFORE = /(?<!\d)\d{4}(?:\s+|\s*-\s*)$/;
/** One more box after boxed digits ("4\n8\n2\n9\n1"): a longer code read short. */
const BOX_AFTER = /^\s\d(?!\d)/;
/** A snippet cut right after a number, of any length ("482913…", "4829 …"): its digits may not be all of it. */
const CUT_AFTER = /^[ -]?(?:\.\.\.|…)/;

/**
 * Where replied-to history starts ("On … wrote:", "El … escribió:", "-- Original message --", and the "From: … Sent: …
 * Subject:" header, which an HTML reply's text keeps once its quote is flattened: plan 261 reads the whole body, past the
 * snippet), anywhere in a line: a list snippet runs a body's lines together. Plan 394: in every language the reader folds
 * (English, Spanish, French, German, Italian, Portuguese, Dutch), and the "---- On … wrote ----" form.
 */
const QUOTE_HEADER = new RegExp(
  String.raw`(?:^|\s)(?:` +
  [
    // (an attribution may wrap onto a second line, as the reader reads it)
    String.raw`(?:on|el|le|il|em) .{0,120}?(?:\n.{0,80}?)? (?:wrote|escribi[oó]|a écrit|ha scritto|escreveu) ?:`,
    String.raw`(?:am|op) .{0,120}? (?:schrieb|schreef) .{0,200}?(?:\n.{0,80}?)?:`,
    String.raw`-{2,} ?on .{0,200}? wrote ?-{2,}`,
    String.raw`-{2,} ?(?:mensaje (?:original|reenviado)|original message|forwarded message|message d'origine|ursprüngliche nachricht|messaggio (?:originale|inoltrato)|mensagem (?:original|encaminhada)|oorspronkelijk bericht|doorgestuurd bericht) ?-{2,}`,
    String.raw`(?:from|de|von|da|van) ?:\s*[^]{0,200}?\s(?:sent|date|enviado(?: el)?|enviada|fecha|gesendet|datum|envoyé|inviato|data|verzonden) ?:\s*[^]{0,200}?\s(?:subject|asunto|betreff|objet|oggetto|assunto|onderwerp) ?:`,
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
/** The words that announce a code, less those inside a phrase that means something else (both lists in order: one pass). */
function announcing(text: string): Span[] {
  const words = spans(WORDS, text);
  if (!words.length) return words;
  const not = spans(NOT_WORDS, text);
  let k = 0;
  return words.filter((w) => {
    while (k < not.length && not[k]!.end < w.end) k++;
    // the phrases in order by start; one that ends at or after this word's end and starts at or before it holds it
    for (let j = k; j < not.length && not[j]!.start <= w.start; j++) if (not[j]!.end >= w.end) return false;
    return true;
  });
}

/** A candidate the text labels as some other number ("Invoice No. 482913", "Promo code: 482913"). */
function labelled(text: string, c: Span): boolean {
  const raw = text.slice(Math.max(0, c.start - LABEL_REACH), c.start);
  // a label reaches its number across blank lines ("Order number:\n\n777888"); a phrase only across one line break
  // (plan 452: "Dear Customer\n\nCode: 482913" is no customer code)
  return LABEL_BEFORE.test(raw.replace(/[ \t]*\r?\n[ \t]*/g, " ")) || NOT_WORD_BEFORE.test(raw.replace(/[ \t]*(?:\r?\n[ \t]*)+/g, (m) => (m.indexOf("\n") === m.lastIndexOf("\n") ? " " : "\n\n")));
}

const digits = (s: string) => s.replace(/\D/g, "");

/**
 * Plan 452: a four- or eight-digit number that isn't a year, a date, an amount, a card's last four, a phone, an address,
 * a quantity or part of an id or of a longer number. Six digits never ask.
 */
function plainNumber(text: string, c: Span & { value: string }, code: string): boolean {
  if (code.length === 4 ? YEAR.test(code) : DATE8.test(code)) return false;
  const before = text.slice(Math.max(0, c.start - 24), c.start);
  const after = text.slice(c.end, c.end + 24);
  if (MONEY_OR_MASK_BEFORE.test(before) && !(before.endsWith("*") && after.startsWith("*"))) return false;
  if (GROUP_BEFORE.test(before) || GROUP_AFTER.test(after) || UNIT_AFTER.test(after)) return false;
  if (/\s/.test(c.value) && c.value.length === code.length * 2 - 1 && BOX_AFTER.test(after)) return false;
  return !SHORT_LABEL_BEFORE.test(text.slice(Math.max(0, c.start - LABEL_REACH), c.start).replace(/[ \t]*\r?\n[ \t]*/g, " "));
}

/** Whether a candidate may stand: no label or phrase makes it another number, no cut ends it, and four or eight digits are plain. */
function standing(text: string, c: Span & { value: string }, code: string): boolean {
  if (labelled(text, c) || CUT_AFTER.test(text.slice(c.end, c.end + 4))) return false;
  return code.length === 6 || plainNumber(text, c, code);
}

/** Whether a candidate stands alone on its line, as code templates set it ("Your code:\n\n4829\n"). */
function aloneOnLine(text: string, c: Span): boolean {
  for (let i = c.start - 1; i >= 0 && text[i] !== "\n"; i--) if (!/\s/.test(text[i]!)) return false;
  for (let i = c.end; i < text.length && text[i] !== "\n"; i++) if (!/[\s.]/.test(text[i]!)) return false;
  return true;
}

/** The text with whitespace runs read as one space, and where each of its positions lands in it: built once, so every gap is measured in O(1). */
function flatten(text: string): { flat: string; at: Int32Array } {
  const at = new Int32Array(text.length + 1);
  let flat = "";
  let space = false;
  for (let i = 0; i < text.length; i++) {
    at[i] = flat.length;
    const ws = text.charCodeAt(i) <= 32 || /\s/.test(text[i]!);
    if (ws && space) continue;
    flat += ws ? " " : text[i];
    space = ws;
  }
  at[text.length] = flat.length;
  return { flat, at };
}

interface Candidate extends Span {
  value: string;
  code: string;
  alone: boolean;
}

/**
 * Plan 452: a four- or eight-digit candidate counts only right beside a word that announces a code: after it ("Your code
 * is 4829", "code:\n\n4829"), or before it ("4829 is your code"), at most NEAR_REACH apart, with no other number, no
 * time or date word ("expires at"), and no sentence's end between them (unless the code stands alone on its line, after
 * its word: "Your code is below.\n\n4829"). The gap's length, or -1 when it doesn't count.
 */
function nearGap(flat: { flat: string; at: Int32Array }, c: Candidate, word: Span): number {
  const after = c.start >= word.end;
  const [from, to] = after ? [word.end, c.start] : [c.end, word.start];
  if (to < from) return -1;
  const a = flat.at[from]!;
  const b = flat.at[to]!;
  if (b - a > NEAR_REACH) return -1;
  const gap = flat.flat.slice(a, b);
  if (/\p{N}/u.test(gap) || NOT_BEFORE.test(gap)) return -1;
  if (SENTENCE_END.test(gap) && !(after && c.alone)) return -1;
  return b - a;
}

interface Read {
  /** the code closest to its word, six digits by plan 261's rule and four or eight by plan 452's */
  code: string | null;
  announced: boolean;
  /** every six-digit candidate's digits */
  six: Set<string>;
  /** every four- and eight-digit candidate's digits, and the one standing alone on its line (only when it's the only one) */
  other: Set<string>;
  lone: string | null;
}

function closest(text: string): Read {
  const words = announcing(text);
  const candidates: Candidate[] = [];
  const six = new Set<string>();
  const other = new Set<string>();
  for (const c of spans(CANDIDATE, text)) {
    const code = digits(c.value);
    if (!standing(text, c, code)) continue;
    (code.length === 6 ? six : other).add(code);
    candidates.push({ ...c, code, alone: code.length !== 6 && aloneOnLine(text, c) });
  }
  const shorts = candidates.filter((c) => c.code.length !== 6);
  const flat = shorts.length ? flatten(text) : null;
  // the subject's rule: the only four- or eight-digit number, alone on its line, with no time or date word just before it
  const only = other.size === 1 && shorts.every((c) => c.alone) ? shorts[0]! : null;
  const lone = only && !NOT_BEFORE.test(flat!.flat.slice(Math.max(0, flat!.at[only.start]! - NEAR_REACH), flat!.at[only.start])) ? only.code : null;
  // plan 452: a six-digit code announced anywhere wins over any four or eight digits (a card's last four or an amount
  // often sits closer to the word: "Your code for the purchase with card 4242 is 482913")
  const pick = (of: Candidate[]) => {
    let best: string | null = null;
    let bestGap = Infinity;
    let w = 0;
    for (const c of of) {
      // the last word starting before this code, and the one after it, are the only ones that can be closest
      while (w + 1 < words.length && words[w + 1]!.start <= c.start) w++;
      for (const word of [words[w], words[w + 1]]) {
        if (!word) continue;
        const gap = c.code.length !== 6 ? nearGap(flat!, c, word) : c.start >= word.end ? c.start - word.end : word.start >= c.end ? word.start - c.end : 0;
        if (gap >= 0 && gap < bestGap) {
          bestGap = gap;
          best = c.code;
        }
      }
    }
    return best;
  };
  const code = words.length ? (pick(candidates.filter((c) => c.code.length === 6)) ?? pick(shorts)) : null;
  return { code, announced: words.length > 0, six, other, lone };
}

/**
 * The verification code a message carries, or null (plan 72). Simple on purpose: six digits and a word like
 * "code" or "código" (plan 261: anywhere in the message's own text; the closest to a word wins). Four or eight digits
 * count only right beside such a word (plan 452: those lengths are years, times, phones and card endings far more
 * often than codes). `body` is the text the reader shows (an HTML body's visible text: the renderer's `mailText`).
 * The subject (not a reply's) wins over the body; a subject that announces a code ("Your sign-in code") takes the
 * body's only six-digit number even when no word sits beside it, or with none, its only four- or eight-digit one set
 * alone on its line.
 */
export function findCode(subject: string, body: string | null): string | null {
  // a reply's or forward's subject repeats the original's: its code is the old one
  const reply = baseSubject(subject) !== subject.trim();
  const head = closest(reply ? "" : normalizeText(subject.slice(0, SUBJECT_CAP)));
  const own = closest(normalizeText(ownText(body ?? "").replace(URL, " ")));
  // six digits first, the subject's then the body's (plan 452: a card's last four or an amount in the subject is closer
  // to its word than the body's code); then four or eight, in the same order
  const found = [head.code, own.code];
  const six = found.find((c) => c?.length === 6) ?? found.find(Boolean);
  if (six) return six;
  if (!head.announced) return null;
  // the body's only six-digit number; with none, its only four- or eight-digit one, set alone on its line (plan 452)
  if (own.six.size) return own.six.size === 1 ? [...own.six][0]! : null;
  return own.lone;
}

/**
 * Plan 243: whether some words (an item's, the reader's) name the code a message carries: a word that announces one, or
 * its digits as `CANDIDATE` reads them (together, split, one per box or line), never inside an id, an amount or a
 * reference, nor after a label that makes them another number, and four or eight digits only as `findCode` would take
 * them (plan 452: "contract 4829", "pay 4829 USD").
 */
export function namesCode(text: string, code: string): boolean {
  const said = normalizeText(text);
  if (announcing(said).length) return true;
  return spans(CANDIDATE, said).some((c) => digits(c.value) === code && standing(said, c, code));
}

/** A code as people read it: four together, six 3+3, eight 4+4 (copying takes the digits alone). */
export function groupCode(code: string): string {
  const half = code.length === 6 ? 3 : code.length === 8 ? 4 : 0;
  return half ? `${code.slice(0, half)} ${code.slice(half)}` : code;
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
