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

/** An address in the text is at `domain` or a subdomain: an occurrence that ends its word, after the address's "@" or a "." of its domain. */
function anyAddressIn(text: string, domain: string): boolean {
  for (let i = text.indexOf(domain, 1); i !== -1; i = text.indexOf(domain, i + 1)) {
    const end = i + domain.length;
    if (end < text.length && !isSpace(text.charCodeAt(end))) continue;
    const before = text.charCodeAt(i - 1);
    // the domain holds no "@": one right before it is the address's last
    if (before === 64) return true;
    if (before !== 46) continue;
    for (let j = i - 2; j >= 0 && !isSpace(text.charCodeAt(j)); j--) if (text.charCodeAt(j) === 64) return true;
  }
  return false;
}

/**
 * Any recipient matches (plan 393). The stored text joins every recipient as "name address" or "address" with spaces,
 * so a word with "@" closes an entry and the words before it are its name. A domain is tested against each address's
 * domain; any other value against the whole text (what this always meant, so no rule loses a match), each entry, its
 * name or its address. `contains` and `matches` don't come here: they keep testing the joined text.
 */
export function recipientsMatch(op: "equals" | "startsWith" | "endsWith", text: string, value: string, domain: string | null = ruleDomain("recipients", op, value)): boolean {
  if (domain !== null) return anyAddressIn(text, domain);
  // a recipient that matches is a substring of the text: most messages stop here
  if (!text.includes(value)) return false;
  if (matchesAt(op, text, 0, text.length, value)) return true;
  let entry = -1;
  let nameEnd = -1;
  for (let i = 0; i < text.length; ) {
    while (i < text.length && isSpace(text.charCodeAt(i))) i++;
    if (i >= text.length) break;
    const start = i;
    let address = false;
    for (; i < text.length && !isSpace(text.charCodeAt(i)); i++) if (text.charCodeAt(i) === 64) address = true;
    if (entry === -1) entry = start;
    if (!address) {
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
