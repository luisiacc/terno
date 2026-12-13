/**
 * Quoted history in a plain-text reply. Only a trailing block counts as
 * history: a reply that answers between quoted lines (an inline reply) keeps
 * every line, or its answers would go with the quotes. The reader folds what
 * this returns, and printing leaves it out.
 */

/**
 * The line over quoted history: "… wrote:" in each language we know (Dutch and German name the writer after the verb:
 * "Op … schreef Jan <jan@x>:"), or "---- On … wrote ----".
 */
export const ATTRIBUTION = /(?:(?:escribió|wrote|a écrit|schrieb|ha scritto|escreveu|schreef):|\b(?:schrieb|schreef)\b.*:|^-{2,}\s*on\b.*\bwrote\s*-{2,})\s*$/i;
/** How an attribution's first line starts, when it wraps onto two (plan 394: Italian, Portuguese and Dutch too). */
export const ATTRIBUTION_OPENER = /^(el|on|le|am|il|em|op) /i;
/** Outlook's plain-text history: a rule (or "Original Message"), then its own From/De header. */
const OUTLOOK_RULE = /^(_{8,}|-{2,}\s*(original message|mensaje original|message d'origine|ursprüngliche nachricht|messaggio originale|mensagem original|oorspronkelijk bericht)\s*-{2,})\s*$/i;
const OUTLOOK_FROM = /^(from|de|von|da|van)\s?:\s/i;

const blank = (l: string | undefined) => !l?.trim();
const quoted = (l: string) => l.startsWith(">");

/**
 * `keep` (plan 394): asked with the history's lines when it starts at a mail program's header (its rule and From line),
 * where answers may be written inside it; true keeps the mail whole.
 */
export function splitTextQuote(text: string, keep?: (history: readonly string[]) => boolean): { main: string; quoted: string } {
  const lines = text.split("\n");
  const none = { main: text, quoted: "" };
  let end = lines.length;
  while (end > 0 && blank(lines[end - 1])) end--;

  let cut = -1;
  // Outlook: the rule and everything after it (always the end of the message)
  for (let i = 0; i < end - 1; i++) {
    if (!OUTLOOK_RULE.test(lines[i]!.trim())) continue;
    // its next non-blank line, looked up in place (copying the rest per rule would be quadratic)
    let j = i + 1;
    while (j < end && blank(lines[j])) j++;
    if (j < end && OUTLOOK_FROM.test(lines[j]!.trim())) {
      cut = i;
      break;
    }
  }
  if (cut !== -1 && keep?.(lines.slice(cut, end))) return none;
  if (cut === -1) {
    // the trailing run of "> " lines (blank lines inside it belong to it)
    let start = end;
    while (start > 0 && (quoted(lines[start - 1]!) || blank(lines[start - 1]))) start--;
    while (start < end && blank(lines[start])) start++;
    if (start === end) return none;
    cut = start;
    // its "El … escribió:" line, which Gmail may wrap onto two lines
    let k = start - 1;
    while (k >= 0 && blank(lines[k])) k--;
    // (or wrapped so the verb sits on the first line: "Op … schreef Ana" / "<ana@x.nl>:")
    const wrapped = k > 0 && !blank(lines[k - 1]) && ATTRIBUTION_OPENER.test(lines[k - 1]!.trim()) && !ATTRIBUTION_OPENER.test(lines[k]!.trim());
    if (k >= 0 && ATTRIBUTION.test(lines[k]!.trim())) cut = wrapped ? k - 1 : k;
    else if (wrapped && ATTRIBUTION.test(`${lines[k - 1]!.trim()} ${lines[k]!.trim()}`)) cut = k - 1;
  }
  // quotes above the history: an inline reply, kept whole
  if (lines.slice(0, cut).some(quoted)) return none;
  const main = lines.slice(0, cut).join("\n").trimEnd();
  // nothing but history (a bare forward): nothing to fold
  if (!main.trim()) return none;
  return { main, quoted: lines.slice(cut).join("\n").trim() };
}

/**
 * Plan 433 (rating round 2): whether a reply's quote carries more than the one message it answers. The quote is
 * `quoteFor`'s: its attribution line, then that message's lines after "> ". Below it, a quoted line of its own (">> ")
 * or history a mail program set out (an Outlook header and what follows) is an earlier message.
 */
export function quoteHoldsHistory(quote: string): boolean {
  const inner = quote.split("\n").slice(1).map((l) => (l.startsWith("> ") ? l.slice(2) : l.startsWith(">") ? l.slice(1) : l));
  return inner.some(quoted) || splitTextQuote(inner.join("\n")).quoted !== "";
}
