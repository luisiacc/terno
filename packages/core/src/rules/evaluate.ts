import { canonicalEmail } from "../address";
import { emailDomain, inDomain, normalizeText } from "../text";
import { isFullEmail } from "../search/parse";

/** A from condition that names one address exactly matches the address only, never a display name (SQL rules too). */
export const fromIsAddress = (op: TextOp, normalized: string): boolean => op === "equals" && isFullEmail(normalized);
import { recipientsMatch, ruleDomain } from "./addresses";
import { patternMatches, patternTemplate } from "./pattern";
import type { Condition, FilterRule, TextOp } from "./schema";

/**
 * The message shape rules are evaluated against. Text fields are raw; the
 * evaluator normalizes them exactly like the DB stores its *_norm columns.
 */
export interface RuleMessage {
  accountId: number;
  fromName: string;
  fromEmail: string;
  recipients: string;
  subject: string;
  /** a message's first lines, as stored */
  snippet?: string;
  bodyText: string | null;
  testBody?: (op: TextOp, value: string) => boolean;
  /** Omitted when the caller supplies a complete body. */
  bodyComplete?: boolean;
  listId: string | null;
  hasAttachments: boolean;
  date: number;
}

const DAY_MS = 86_400_000;
/** The DB keeps this many trailing body tokens (body_tail_norm) so body endsWith is index-free SQL. */
export const BODY_TAIL_TOKENS = 32;
// letters/numbers plus combining marks that survived (non-Latin scripts keep theirs)
export const WORD_WITH_MARKS = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu;

/** Combining marks that follow a Latin letter (unicode61 folds diacritics for Latin script only). */
const LATIN_MARKS = /(\p{Script=Latin})[\u0300-\u036f]+/gu;
const NON_ASCII = /[\u0080-\uffff]/;
/** what can combine with a neighbour under canonical (de)composition: marks and Hangul jamo/syllables */
const COMBINES = /[\p{M}\u1100-\u11ff\u3130-\u318f\ua960-\ua97f\uac00-\ud7ff]/u;
const NON_ASCII_CHARS = /[\u{80}-\u{10ffff}]/gu;
const charFolds = new Map<string, string>();

/**
 * Without marks or Hangul nothing interacts across characters under NFD/NFC,
 * so folding each character on its own (cached) equals folding the string.
 */
function foldEachChar(text: string): string {
  const folded = text.replace(NON_ASCII_CHARS, (c) => {
    let f = charFolds.get(c);
    if (f === undefined) charFolds.set(c, (f = c.normalize("NFD").replace(LATIN_MARKS, "$1").normalize("NFC")));
    return f;
  });
  return copyNarrow(folded);
}

/**
 * The token regex runs several times slower on what replace() returns (V8
 * keeps the source's representation) than on a fresh copy; rebuild narrow
 * strings from their char codes.
 */
function copyNarrow(text: string): string {
  const chunks: string[] = [];
  for (let at = 0; at < text.length; at += 4096) {
    const codes: number[] = [];
    for (let i = at; i < Math.min(text.length, at + 4096); i++) {
      const c = text.charCodeAt(i);
      if (c > 0xff) return text;
      codes.push(c);
    }
    chunks.push(String.fromCharCode(...codes));
  }
  return chunks.join("");
}

/**
 * Tokenize like SQLite's unicode61 tokenizer with remove_diacritics:
 *  - canonical decomposition only: compatibility forms (the "ﬁ" ligature) are not expanded
 *  - diacritics are removed from Latin letters only: Greek tonos or Cyrillic й are kept
 * Tokens are recomposed (NFC) so precomposed and decomposed input compare equal.
 */
function foldTokens(text: string): string {
  // ASCII has nothing to fold; most other text folds character by character
  return !NON_ASCII.test(text)
    ? text.toLowerCase()
    : !COMBINES.test(text)
      ? foldEachChar(text).toLowerCase()
      : text.normalize("NFD").replace(LATIN_MARKS, "$1").normalize("NFC").toLowerCase();
}

export function* iterateBodyTokens(text: string): Generator<string> {
  const folded = foldTokens(text);
  const words = new RegExp(WORD_WITH_MARKS.source, "gu");
  for (let match; (match = words.exec(folded));) yield match[0];
}


export function tokenize(text: string): string[] {
  return foldTokens(text).match(WORD_WITH_MARKS) ?? [];
}

/** Folded as `tokenize` folds, each folded unit saying where in the text it came from (`at[folded.length]`: the text's end). Character by character: for a line, not a body. */
export function foldedWithOffsets(text: string): { folded: string; at: number[] } {
  let folded = "";
  const at: number[] = [];
  let i = 0;
  for (const ch of text) {
    const f = foldTokens(ch);
    for (let k = 0; k < f.length; k++) at.push(i);
    folded += f;
    i += ch.length;
  }
  at.push(text.length);
  return { folded, at };
}

function textOp(op: TextOp, haystack: string, needle: string): boolean {
  switch (op) {
    case "contains":
      return haystack.includes(needle);
    case "equals":
      return haystack === needle;
    case "startsWith":
      return haystack.startsWith(needle);
    case "endsWith":
      return haystack.endsWith(needle);
    case "matches":
      return patternMatches(needle, haystack);
  }
}

/** The sender address's canonical domain as the stores keep it (`from_domain`): "" without an "@". */
const senderDomain = (fromEmail: string): string => emailDomain(canonicalEmail(fromEmail));

/** A condition's value as the evaluators compare it: normalized text, or a pattern with its accents folded by the matcher. */
export const ruleValue = (op: TextOp, value: string): string => (op === "matches" ? value : normalizeText(value));

/** Index of a whitespace character at or before `at` (or -1). Whitespace is a separator for every tokenizer we mirror. */
function whitespaceBefore(text: string, at: number): number {
  for (let i = Math.min(at, text.length - 1); i >= 0; i--) if (/\s/.test(text[i]!)) return i;
  return -1;
}
function whitespaceAfter(text: string, at: number): number {
  for (let i = Math.max(0, at); i < text.length; i++) if (/\s/.test(text[i]!)) return i;
  return -1;
}

/** First `n` tokens, normalizing only as much of the text as needed (cuts on whitespace so no token is split). */
function leadingTokens(text: string, n: number): string[] {
  for (let size = 256; ; size *= 4) {
    const cut = text.length <= size ? -1 : whitespaceBefore(text, size);
    const tokens = tokenize(cut === -1 ? text : text.slice(0, cut));
    if (cut === -1 || tokens.length >= n) return tokens.slice(0, n);
  }
}

/** Last `n` tokens, scanning from the end. */
export function trailingTokens(text: string, n: number): string[] {
  for (let size = 256; ; size *= 4) {
    const cut = text.length <= size ? -1 : whitespaceAfter(text, text.length - size);
    const tokens = tokenize(cut === -1 ? text : text.slice(cut));
    if (cut === -1 || tokens.length >= n) return tokens.slice(Math.max(0, tokens.length - n));
  }
}

const sameTokens = (a: string[], b: string[]) => a.length === b.length && a.every((t, i) => t === b[i]);

/**
 * `body` uses word/phrase semantics (backed by FTS in SQL): the needle's token
 * sequence must appear contiguously in the body's tokens. `equals` means the
 * whole body is exactly that token sequence; startsWith/endsWith anchor it.
 * Anchored ops only normalize the head/tail of the body (filters over 50k mails).
 */
export function bodyMatches(op: TextOp, body: string | null, value: string): boolean {
  if (body === null || op === "matches") return false;
  const needle = tokenize(value);
  if (needle.length === 0) return false;
  switch (op) {
    case "contains": {
      const tokens = tokenize(body);
      outer: for (let i = 0; i + needle.length <= tokens.length; i++) {
        for (let j = 0; j < needle.length; j++) if (tokens[i + j] !== needle[j]) continue outer;
        return true;
      }
      return false;
    }
    case "startsWith":
      return sameTokens(leadingTokens(body, needle.length), needle);
    case "endsWith":
      return sameTokens(trailingTokens(body, needle.length), needle);
    case "equals": {
      const head = leadingTokens(body, needle.length + 1);
      return sameTokens(head, needle);
    }
  }
}

/** What `opening` matches: the subject and the stored first lines, normalized as a rule's text is. */
export const openingText = (subject: string, snippet: string): string => normalizeText(`${subject} ${snippet}`);

function evaluateCondition(c: Condition, msg: RuleMessage, now: number): boolean {
  switch (c.field) {
    case "hasAttachment":
      return msg.hasAttachments === c.value;
    case "account":
      return msg.accountId === c.value;
    case "ageDays": {
      const cutoff = now - c.value * DAY_MS;
      return c.op === "gt" ? msg.date < cutoff : msg.date > cutoff;
    }
    case "body":
      return msg.testBody ? msg.testBody(c.op, c.value) : bodyMatches(c.op, msg.bodyText, c.value);
    case "text":
      // what a search word means (the FTS columns): the subject, the sender, the recipients now; the body once it's complete.
      // A text condition is never negated: it only turns true, so deciding before the body is never wrong.
      return (
        bodyMatches("contains", msg.subject, c.value) ||
        bodyMatches("contains", `${msg.fromName} ${normalizeText(msg.fromEmail)}`, c.value) ||
        bodyMatches("contains", msg.recipients, c.value) ||
        (msg.bodyComplete !== false && (msg.testBody ? msg.testBody("contains", c.value) : bodyMatches("contains", msg.bodyText, c.value)))
      );
    case "from": {
      const canon = c.op === "matches" ? c.value : canonicalEmail(c.value);
      // "is exactly this address" is the canonical mailbox: accents stay distinct, a display name doesn't pass (plan 80, plan 546)
      if (fromIsAddress(c.op, canon)) return canonicalEmail(msg.fromEmail) === canon;
      // "ends with example.com" is the canonical address's domain, on a label boundary; never the name (plan 393, plan 546)
      const domain = ruleDomain("from", c.op, canon);
      if (domain !== null) return inDomain(senderDomain(msg.fromEmail), domain);
      const v = ruleValue(c.op, c.value);
      return textOp(c.op, normalizeText(msg.fromName), v) || textOp(c.op, normalizeText(msg.fromEmail), v);
    }
    case "fromDomain": {
      const canon = c.op === "matches" ? c.value : canonicalEmail(c.value);
      // plan 393 + plan 546: "is example.com" and "ends with example.com" take its canonical subdomains, on a label boundary
      const domain = ruleDomain("fromDomain", c.op, canon);
      if (domain !== null) return inDomain(senderDomain(msg.fromEmail), domain);
      return c.op === "matches"
        ? textOp("matches", normalizeText(senderDomain(msg.fromEmail)), c.value)
        : textOp(c.op, senderDomain(msg.fromEmail), canon);
    }
    case "recipients": {
      const v = ruleValue(c.op, c.value);
      // plan 393: anchored tests hold for any one recipient, not the joined list's first or last
      return c.op === "contains" || c.op === "matches" ? textOp(c.op, normalizeText(msg.recipients), v) : recipientsMatch(c.op, normalizeText(msg.recipients), v);
    }
    case "subject":
      return textOp(c.op, normalizeText(msg.subject), ruleValue(c.op, c.value));
    case "opening":
      return textOp(c.op, openingText(msg.subject, msg.snippet ?? ""), ruleValue(c.op, c.value));
    case "listId":
      return textOp(c.op, normalizeText(msg.listId), ruleValue(c.op, c.value));
  }
}

/** A body rule waits for the whole body (it is never decided on part of one). */
export const ruleNeedsBody = (rule: FilterRule): boolean => rule.conditions.some((c) => c.field === "body");
/** The rule looks at bodies (body or text): it runs again when a body completes, and its evaluator needs the body read. */
export const ruleReadsBody = (rule: FilterRule): boolean => rule.conditions.some((c) => c.field === "body" || c.field === "text");
/** Runs again when a body completes: what it reads may only be here then. An opening reads no body, but its first lines can be filled in from it. */
export const ruleAwaitsBody = (rule: FilterRule): boolean => ruleReadsBody(rule) || rule.conditions.some((c) => c.field === "opening");

export function evaluateRule(rule: FilterRule, msg: RuleMessage, now: number): boolean {
  if (msg.bodyComplete === false && rule.conditions.some((c) => c.field === "body")) return false;
  const test = (c: Condition) => evaluateCondition(c, msg, now) !== Boolean(c.negate);
  return rule.match === "all" ? rule.conditions.every(test) : rule.conditions.some(test);
}

/** Human-readable one-liner for a rule, used in lists and AI confirmations. */
export function describeCondition(c: Condition): string {
  const not = c.negate ? "not " : "";
  switch (c.field) {
    case "hasAttachment":
      return c.value !== Boolean(c.negate) ? "has attachments" : "has no attachments";
    case "account":
      return `${not}in account #${c.value}`;
    case "ageDays":
      return `${not}${c.op === "gt" ? "older" : "newer"} than ${c.value} days`;
    default: {
      const ops: Record<TextOp, string> = {
        contains: "contains",
        equals: "is",
        startsWith: "starts with",
        endsWith: "ends with",
        matches: "matches",
      };
      if (c.field === "text") return `${not}mentions “${c.value}”`;
      // a generated subject pattern reads as its template ("Tu pedido # está en camino")
      const template = c.op === "matches" ? patternTemplate(c.value) : null;
      return template !== null ? `${c.field} ${not}is like “${template}”` : `${c.field} ${not}${ops[c.op]} “${c.value}”`;
    }
  }
}
