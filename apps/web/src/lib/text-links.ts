import { linksIn, type FoundLink } from "@terno/richtext";

/**
 * Where a link found in `text` goes: the tokenizer's href, but a bare address as written, its "%" a character rather than
 * an escape the draft would read (Codex review of plan 394).
 */
export function linkHref(text: string, link: FoundLink): string {
  const shown = text.slice(link.start, link.end);
  return /^mailto:/i.test(shown) || !link.href.startsWith("mailto:") ? link.href : `mailto:${shown.replace(/%/g, "%25")}`;
}

/**
 * Plan 394: plain text as pieces, its links at the odd indexes, each with the href it goes to: `http(s)://`, `www.` (as
 * https), `mailto:` and bare addresses (as mailto:), a sentence's last punctuation and an unopened bracket left outside
 * (the composer's autolink tokenizer, plan 39: linear on hostile text). Even pieces are the text between them, "" where two
 * links touch or the text starts or ends with one.
 */
export function linkPieces(text: string): { pieces: string[]; hrefs: (string | null)[] } {
  const pieces: string[] = [];
  const hrefs: (string | null)[] = [];
  let at = 0;
  for (const link of linksIn(text)) {
    pieces.push(text.slice(at, link.start));
    hrefs.push(null);
    pieces.push(text.slice(link.start, link.end));
    hrefs.push(linkHref(text, link));
    at = link.end;
  }
  pieces.push(text.slice(at));
  hrefs.push(null);
  return { pieces, hrefs };
}
