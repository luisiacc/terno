import { domainValue } from "../text";
import type { TextOp } from "./schema";

/**
 * Plan 393: how a rule reads addresses' domains and the recipients, shared by core's evaluator and the SQL compiler (which
 * registers `recipientsMatch` as a function). Values and texts are normalized (`ruleValue`, `normalizeText`).
 */

/**
 * The domain a `fromDomain`, `from` or `recipients` condition tests on a label boundary, or null for plain text:
 * `fromDomain is` any domain (a value that isn't one stays exact), `ends with` on those three fields when the value is one.
 */
export function ruleDomain(field: "from" | "fromDomain" | "recipients", op: TextOp, value: string): string | null {
  if (op === "endsWith") return domainValue(value);
  return field === "fromDomain" && op === "equals" ? domainValue(value) : null;
}

const isSpace = (c: number) => c === 32 || (c >= 9 && c <= 13) || c === 160 || c === 0x2028 || c === 0x2029 || (c >= 0x2000 && c <= 0x200a) || c === 0x3000 || c === 0x1680 || c === 0x202f || c === 0x205f || c === 0xfeff;

/** `op` on text[start, end), without a copy of it. */
function matchesAt(op: "equals" | "startsWith" | "endsWith", text: string, start: number, end: number, value: string): boolean {
  if (end - start < value.length) return false;
  if (op === "endsWith") return text.endsWith(value, end);
  return (op === "startsWith" || end - start === value.length) && text.startsWith(value, start);
}

const isSpaceAt = (text: string, i: number) => i < 0 || i >= text.length || isSpace(text.charCodeAt(i));

/** Characters a name wraps a handle in ("(@handle)", "<@team>"), never in an address as mail stores it. */
const NOT_IN_ADDRESS = new Set([40, 41, 60, 62, 91, 93, 34, 44, 59]);

/** The word text[start, end) is an address: its last "@" has something before and after it, and no name's punctuation. That "@", or -1. */
function addressAt(text: string, start: number, end: number): number {
  let at = -1;
  for (let i = start; i < end; i++) {
    const c = text.charCodeAt(i);
    if (c === 64) at = i;
    else if (NOT_IN_ADDRESS.has(c)) return -1;
  }
  return at > start && at < end - 1 ? at : -1;
}

/** An address in the text is at `domain` or a subdomain: an occurrence that ends an address word, right after its "@" or after a "." past it. */
function anyAddressIn(text: string, domain: string): boolean {
  for (let i = text.indexOf(domain, 1); i !== -1; i = text.indexOf(domain, i + 1)) {
    const end = i + domain.length;
    const before = text.charCodeAt(i - 1);
    if ((before !== 64 && before !== 46) || !isSpaceAt(text, end)) continue;
    let start = i - 1;
    while (start > 0 && !isSpace(text.charCodeAt(start - 1))) start--;
    const at = addressAt(text, start, end);
    // the domain holds no "@": the word's last is right before it, or before a "." that is
    if (at !== -1 && (at === i - 1 || (before === 46 && at < i - 1))) return true;
  }
  return false;
}

/** The value sits where a recipient, its name or its address could start (or end) with it: on word boundaries. */
function onWordBoundary(op: "equals" | "startsWith" | "endsWith", text: string, value: string): boolean {
  for (let i = text.indexOf(value); i !== -1; i = text.indexOf(value, i + 1)) {
    if ((op === "endsWith" || isSpaceAt(text, i - 1)) && (op === "startsWith" || isSpaceAt(text, i + value.length))) return true;
  }
  return false;
}

/**
 * Any recipient matches (plan 393). The stored text joins every recipient as "name address" or "address" with spaces,
 * so an address word (`addressAt`) closes an entry and the words before it are its name.
 * A domain is tested against each address's domain; any other value against the whole text (what this always meant,
 * so no rule loses a match), each entry, its name or its address. `contains` and `matches` don't come here: they keep
 * testing the joined text.
 */
export function recipientsMatch(op: "equals" | "startsWith" | "endsWith", text: string, value: string, domain: string | null = ruleDomain("recipients", op, value)): boolean {
  if (domain !== null) return anyAddressIn(text, domain);
  if (matchesAt(op, text, 0, text.length, value)) return true;
  // every candidate starts and ends on a word boundary: most messages, even ones holding the value, stop here
  if (!onWordBoundary(op, text, value)) return false;
  let entry = -1;
  let nameEnd = -1;
  for (let i = 0; i < text.length; ) {
    while (i < text.length && isSpace(text.charCodeAt(i))) i++;
    if (i >= text.length) break;
    const start = i;
    while (i < text.length && !isSpace(text.charCodeAt(i))) i++;
    if (entry === -1) entry = start;
    if (addressAt(text, start, i) === -1) {
      nameEnd = i;
      continue;
    }
    if (matchesAt(op, text, start, i, value) || (nameEnd !== -1 && (matchesAt(op, text, entry, nameEnd, value) || matchesAt(op, text, entry, i, value)))) return true;
    entry = -1;
    nameEnd = -1;
  }
  // a name with no address after it
  return entry !== -1 && matchesAt(op, text, entry, nameEnd, value);
}
