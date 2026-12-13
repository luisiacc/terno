/**
 * Plan 440: a newsletter's reading time, in whole minutes at `PER_MINUTE` words, rounded up; null until the whole body is
 * here (a partial capture would say too little: Codex's critique, 4), or for too little to read (a receipt, not an
 * article). The text part when it has words (what the sender wrote as words), otherwise the HTML's words (Codex's
 * critique, 5): its styles, scripts and comments left out, an inline tag joining what it splits (inter<em>national</em>
 * is one word), a block one parting them, character references read as what they stand for. Chinese, Japanese and
 * Korean, written without spaces, count by character, two to a word.
 *
 * Bounded and linear (Astra's code review, 1, 7): it reads at most `SCAN` characters and scales the count past them, in
 * one pass that always moves on (never a pattern that searches the rest of the body again at each unclosed tag); a style
 * or script the cut leaves open is dropped, never counted as words (Astra's, 4).
 */
const PER_MINUTE = 230;
/** under this, no reading time */
export const MIN_WORDS = 60;
/** the most of a body read, in characters */
export const SCAN = 200_000;

const HIDDEN = new Set(["style", "script", "head", "title", "template", "noscript"]);
const BLOCK = new Set(["p", "div", "br", "hr", "li", "ul", "ol", "tr", "td", "th", "table", "tbody", "thead", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "section", "article", "header", "footer", "pre", "img", "center", "dd", "dt"]);
const NAMED: Record<string, string> = { nbsp: " ", amp: "&", lt: " ", gt: " ", quot: " ", apos: "’", rsquo: "’", lsquo: "’" };
/** a Latin letter's accented forms (&oacute;, &ntilde;, &uuml;…): its letter, enough to count the word it's in */
const ACCENTED = /^([a-z])(acute|grave|uml|circ|tilde|cedil|ring|slash|caron)$/i;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}'’-]*/gu;
const NAME = /^\/?([a-z][a-z0-9]*)/i;

const count = (re: RegExp, s: string) => {
  let n = 0;
  re.lastIndex = 0;
  while (re.exec(s)) n++;
  return n;
};

const reference = (body: string): string => {
  if (body[0] === "#") {
    const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
  }
  return NAMED[body.toLowerCase()] ?? ACCENTED.exec(body)?.[1] ?? " ";
};

/** an HTML body's visible words as text, in one pass that always moves on */
export function visibleText(html: string): string {
  const lower = html.toLowerCase();
  const out: string[] = [];
  let at = 0;
  while (at < html.length) {
    const lt = html.indexOf("<", at);
    const amp = html.indexOf("&", at);
    const next = lt < 0 ? amp : amp < 0 ? lt : Math.min(lt, amp);
    if (next < 0) {
      out.push(html.slice(at));
      break;
    }
    out.push(html.slice(at, next));
    if (next === amp) {
      const semi = html.indexOf(";", next);
      // a reference is short; a bare & is itself
      if (semi > next + 1 && semi - next <= 10 && /^#?[\da-z]+$/i.test(html.slice(next + 1, semi))) {
        out.push(reference(html.slice(next + 1, semi)));
        at = semi + 1;
      } else {
        out.push("&");
        at = next + 1;
      }
      continue;
    }
    if (lower.startsWith("<!--", next)) {
      const end = lower.indexOf("-->", next + 4);
      if (end < 0) break;
      at = end + 3;
      continue;
    }
    const close = html.indexOf(">", next);
    if (close < 0) break;
    const name = NAME.exec(html.slice(next + 1, Math.min(close, next + 20)))?.[1]?.toLowerCase() ?? "";
    const opening = html[next + 1] !== "/";
    if (opening && HIDDEN.has(name)) {
      // to its end; one the cut leaves open is dropped with the rest
      const end = lower.indexOf(`</${name}`, close + 1);
      if (end < 0) break;
      const after = html.indexOf(">", end);
      if (after < 0) break;
      at = after + 1;
      continue;
    }
    if (BLOCK.has(name)) out.push(" ");
    at = close + 1;
  }
  return out.join("");
}

export function wordsOf(text: string | null, html: string | null): number {
  const sample = text ? text.slice(0, SCAN) : "";
  const plain = /\S/.test(sample);
  const source = plain ? text! : (html ?? "");
  const read = plain ? sample : source.slice(0, SCAN);
  const words = read.length ? countWords(plain ? read : visibleText(read)) : 0;
  return read.length === source.length ? words : Math.round((words * source.length) / read.length);
}

function countWords(s: string): number {
  const cjk = count(CJK, s);
  return count(WORD, cjk ? s.replace(CJK, " ") : s) + Math.ceil(cjk / 2);
}

export function readMinutes(message: { bodyText: string | null; bodyHtml: string | null; bodyState: "none" | "partial" | "full" }): number | null {
  if (message.bodyState !== "full") return null;
  const words = wordsOf(message.bodyText, message.bodyHtml);
  return words < MIN_WORDS ? null : Math.max(1, Math.ceil(words / PER_MINUTE));
}
