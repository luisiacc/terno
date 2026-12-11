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

/**
 * An address in the text is at `domain` or a subdomain: an occurrence that ends its word, after its word's last "@" or a
 * "." of the domain after it. A word is an address when that "@" has something before it ("Sales @ Home" is a name).
 */
function anyAddressIn(text: string, domain: string): boolean {
  for (let i = text.indexOf(domain, 1); i !== -1; i = text.indexOf(domain, i + 1)) {
    if (!isSpaceAt(text, i + domain.length)) continue;
    const before = text.charCodeAt(i - 1);
    // the domain holds no "@": one right before it is the word's last
    if (before === 64) {
      if (!isSpaceAt(text, i - 2)) return true;
      continue;
    }
    if (before !== 46) continue;
    let j = i - 2;
    while (j >= 0 && !isSpace(text.charCodeAt(j)) && text.charCodeAt(j) !== 64) j--;
    if (j >= 0 && text.charCodeAt(j) === 64 && !isSpaceAt(text, j - 1)) return true;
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
 * so an address word (an "@" with something before and after it) closes an entry and the words before it are its name.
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
    let at = -1;
    for (; i < text.length && !isSpace(text.charCodeAt(i)); i++) if (text.charCodeAt(i) === 64 && i > start) at = i;
    if (entry === -1) entry = start;
    if (at === -1 || at === i - 1) {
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
