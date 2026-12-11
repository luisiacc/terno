/**
 * Canonical text normalization shared by the JS rule evaluator, the SQL rule
 * compiler (which stores pre-normalized columns) and the search parser.
 * NFKD + strip combining marks + lowercase, so "Canción" == "cancion".
 */
const COMBINING_MARKS = /[̀-ͯ]/g;

export function normalizeText(value: string | null | undefined): string {
  if (!value) return "";
  return value.normalize("NFKD").replace(COMBINING_MARKS, "").toLowerCase();
}

export function emailDomain(email: string): string {
  const at = email.lastIndexOf("@");
  return at === -1 ? "" : email.slice(at + 1).toLowerCase();
}

/** Plan 393: a domain as a value names it: "example.com", ".example.com" or "@example.com" (letters, digits, hyphens, a dot at least). */
// marks too: NFKD leaves them in a label (グ is ク and a voiced mark, Devanagari vowel signs)
const DOMAIN_VALUE = /^[@.]?([\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)+)$/u;

/** The bare domain a (normalized) value names, or null for a value that isn't a domain. */
export function domainValue(value: string): string | null {
  return DOMAIN_VALUE.exec(value)?.[1] ?? null;
}

/** Plan 393: the domain is `want` or one of its subdomains, on a label boundary (news.example.com is in example.com, badexample.com isn't). */
export function inDomain(domain: string, want: string): boolean {
  return domain.endsWith(want) && (domain.length === want.length || domain.charCodeAt(domain.length - want.length - 1) === 46);
}

/** Plan 393: a rule for `domain` would reach one of these (an own domain, a valued one): it is one of them or their parent. */
export function domainReaches(domain: string, domains: Iterable<string>): boolean {
  for (const d of domains) if (inDomain(d, domain)) return true;
  return false;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Strip reply/forward prefixes (es/en/de/fr variants) for display and threading hints. */
const SUBJECT_PREFIX = /^\s*((re|fw|fwd|rv|reenv|aw|wg|tr|sv)(\[\d+\])?\s*:\s*)+/i;

export function baseSubject(subject: string): string {
  return subject.replace(SUBJECT_PREFIX, "").trim();
}

/** a line that introduces a quote: only a quote if `>` lines follow it */
export const ATTRIBUTION = /^(on\b.{0,300}\bwrote:?|el\b.{0,300}\bescribi[oó]:?|le\b.{0,300}\ba [ée]crit\s?:?|am\b.{0,300}\bschrieb.{0,100}:)$/i;
/** everything after one of these is someone else's mail, quoted without `>` */
export const QUOTED_BLOCK = /^(-{2,}\s*(original message|mensaje original|forwarded message|mensaje reenviado|message d'origine)\s*-{2,}|_{8,})$/i;
const ORIGINAL_MESSAGE = /^-{2,}\s*(original message|mensaje original)\s*-{2,}$/i;
/** The line above a forward in Apple Mail, outside the quote it introduces: what that quote holds is the forward. */
export const FORWARDED = /^(begin forwarded message|inicio del mensaje reenviado|mensaje reenviado)\b.*:?$/i;
export const OUTLOOK_FROM = /^(from|de|von|da):\s.*(@|\[mailto).*$/i;
export const OUTLOOK_NEXT = /^(sent|enviado|date|fecha|to|para|subject|asunto):\s/i;

/**
 * The reader's own words: what they quote from earlier is in those earlier messages. An answer written between quoted
 * lines is theirs (plan 151): an attribution ends the mail only when no `>` follows it, as in an unmarked quote. A
 * forward stays: what it carries is in no other message here, and Ask searches it.
 */
export function withoutQuotes(text: string): string {
  const lines = text.split(/\r?\n/);
  const kept: string[] = [];
  let quoted = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!.trim();
    if (l.startsWith(">")) {
      quoted = true;
      continue;
    }
    if (ATTRIBUTION.test(l)) {
      let next = i + 1;
      while (next < lines.length && lines[next]!.trim() === "") next++;
      if (next >= lines.length || !lines[next]!.trim().startsWith(">")) break;
      continue;
    }
    // below a quote, this header is an older mail quoted without `>`, not a forward of the reader's
    if (ORIGINAL_MESSAGE.test(l) || (quoted && OUTLOOK_FROM.test(l) && OUTLOOK_NEXT.test(lines[i + 1]?.trim() ?? ""))) break;
    kept.push(lines[i]!);
  }
  return kept.join("\n").trim();
}
