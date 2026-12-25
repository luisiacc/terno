/**
 * Quoted history in HTML mail, for what leaves it out: printing and copying a
 * conversation as text, and the reader, which folds it (`quote.ts` is the plain-text half).
 */
import { FORWARDED } from "@terno/core/text";
import { ATTRIBUTION } from "@terno/client/quote";

const says = (n: Node) => (n.nodeType === 3 ? Boolean(n.nodeValue!.trim()) : (n as Element).tagName === "IMG");
/** Where history is quoted; the containers hold their own attribution, a plain blockquote needs one above it. */
export const QUOTES = ".gmail_quote_container, .gmail_quote, [class*=yahoo_quoted], [id*=yahoo_quoted], blockquote";
const CONTAINERS = ".gmail_quote_container, .gmail_quote, [class*=yahoo_quoted], [id*=yahoo_quoted], [type=cite]";
/** A signature the sender's mail program marks as one (Gmail's may sit under the quote). */
export const SIGNATURE = ".gmail_signature, .gmail_signature_prefix, .moz-signature, #Signature, #signature";
/** Outlook's header over the earlier mail (classic Outlook has no marker but its divider's style): From, then Sent and Subject. */
const FROM_LABEL = /^(from|de|von|da|van)\s*:/i;
const DATE_LABEL = /^(sent|date|enviado(?: el)?|enviada|fecha|gesendet|datum|envoyé|inviato|data|verzonden)\s*:/i;
const SUBJECT_LABEL = /^(subject|asunto|betreff|objet|oggetto|assunto|onderwerp)\s*:/i;
/** A rule line above that header, which goes with it. */
export const HEADER_RULE = /^(-{2,}\s*(original message|mensaje original|message d'origine|ursprüngliche nachricht|messaggio originale|mensagem original|oorspronkelijk bericht|forwarded message|mensaje reenviado|messaggio inoltrato|mensagem encaminhada|doorgestuurd bericht)\s*-{2,}|_{8,})$/i;
export const ATTRIBUTION_WORD = /(escribió|wrote|a écrit|schrieb|ha scritto|escreveu|schreef)\s*(?::|-{2,})|\b(?:schrieb|schreef) [^:]{1,200}:/i;
const textOf = (n: Node) => n.textContent!.replace(/\s+/g, " ").trim();
const blockOf = (n: Node) => n.parentElement?.closest("div, p, li, td, blockquote, body");
/** Whether `after` starts a line: another block than `before`'s, or a `<br>` between them. */
function newLine(before: Node | undefined, after: Node): boolean {
  const block = blockOf(after);
  if (!before || !block || blockOf(before) !== block) return true;
  // back from `after` to `before` only: the nodes between two pieces, never the block's every <br> (linear on long mail)
  const walker = block.ownerDocument.createTreeWalker(block, 0x5 /* elements and text */);
  walker.currentNode = after;
  for (let n = walker.previousNode(); n && n !== before; n = walker.previousNode()) if (n.nodeName === "BR") return true;
  return false;
}

/**
 * How far back the line ending at `leaves[end]` goes: "On Monday, Ana <ana@x> wrote:" is three pieces when the address
 * is a link. Back to its block's start or a `<br>`, and never so far that it must be the reply talking (an attribution is short).
 */
function lineStart(leaves: { node: Node }[], end: number): number {
  const block = blockOf(leaves[end]!.node);
  if (!block) return end;
  let start = end;
  let length = leaves[end]!.node.textContent!.length;
  while (start > 0) {
    const before = leaves[start - 1]!.node;
    const after = leaves[start]!.node;
    length += before.textContent!.length;
    // its own block only: a block inside this one is a line of its own; walk only between adjacent leaves (linear on many <br>s)
    if (length > 200 || newLine(before, after)) break;
    start--;
  }
  return start;
}

/** What ends a line of the history's text, as drawn. */
const LINE_ENDS = new Set(["BR", "P", "DIV", "LI", "TR", "TD", "TH", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "TABLE", "HR", "PRE", "UL", "OL"]);
/** The most history read as lines (plan 394): what `keep` compares is its start, where answers sit. */
const HISTORY_CHARS = 100_000;

/**
 * The text from `node` to the end of `root`, in lines as drawn (plan 394: the history a fold would hide): a block starts
 * and ends a line ("<div>…</div>Can you deploy?" is two). One walk, in document order.
 */
function linesFrom(node: Node, root: Node): string[] {
  let text = "";
  let n: Node | null = node;
  while (n && n !== root && text.length < HISTORY_CHARS) {
    if (n.nodeType === 3) text += n.nodeValue;
    else if (LINE_ENDS.has(n.nodeName)) text += "\n";
    if (n.nodeType === 1 && n.firstChild) {
      n = n.firstChild;
      continue;
    }
    // up out of finished elements (each block's end a line's end), then on to the next sibling
    while (n && n !== root && !n.nextSibling) {
      n = n.parentNode;
      if (n && n !== root && LINE_ENDS.has(n.nodeName)) text += "\n";
    }
    if (!n || n === root) break;
    if (LINE_ENDS.has(n.nodeName)) text += "\n";
    n = n.nextSibling;
  }
  return text.split("\n");
}

/** Removes a node and everything after it in document order, up to the root. */
export function removeFrom(node: Node, root: Node) {
  for (let n: Node | null = node; n && n !== root; n = n.parentNode) while (n.nextSibling) n.nextSibling.remove();
  node.parentNode?.removeChild(node);
}

/**
 * Trailing only: Outlook's marker or header and everything after it, or the last
 * Gmail/Apple Mail/Yahoo quote with its "… wrote:" line when nothing of the reply
 * comes after it (boilerplate may: it stays). Quotes above the reply's last words
 * make it an inline reply, kept whole; so is a mail with nothing else to say, a
 * bare forward: its history is all of it. A plain `<blockquote>` (what Terno
 * itself sends, its own composer's too) counts only under an attribution line:
 * alone it's a quote the sender chose to write. Says whether it removed anything.
 * The reader folds by it, printing and copying as text leave out by it (plan 318).
 */
export function stripTrailingQuote(root: Element | DocumentFragment, keep?: (history: readonly string[]) => boolean): boolean {
  // O(N) walk skipping QUOTES subtrees so markers nested inside quoted blocks are ignored without repeated ancestor walks
  let outlook: Element | null = null;
  for (let node: Node | null = root.firstChild; node; ) {
    if (node.nodeType === 1) {
      const el = node as Element;
      if (el.id === "appendonsend" || el.id === "divRplyFwdMsg") {
        outlook = el;
        break;
      }
      if (!el.matches(QUOTES) && el.firstChild) {
        node = el.firstChild;
        continue;
      }
    }
    while (node && node !== root && !node.nextSibling) node = node.parentNode;
    node = node && node !== root ? node.nextSibling : null;
  }
  if (outlook) {
    const walker = root.ownerDocument!.createTreeWalker(root, 0x5 /* elements and text */);
    let said = false;
    for (let n = walker.nextNode(); n && n !== outlook && !said; n = walker.nextNode()) said = says(n);
    if (!said) return false;
    if (keep?.(linesFrom(outlook, root))) return false;
    const prev = outlook.previousElementSibling;
    if (prev?.tagName === "HR") prev.remove();
    removeFrom(outlook, root);
    return true;
  }
  const all = [...root.querySelectorAll(QUOTES)].filter((el) => el.matches(CONTAINERS) || ATTRIBUTION.test(el.previousElementSibling?.textContent?.trim() ?? ""));
  const allSet = new Set<Element>(all);
  const quotes = all.filter((el) => {
    for (let p = el.parentElement; p && p !== root; p = p.parentElement) if (allSet.has(p)) return false;
    return true;
  });
  // what the mail says, in order, and the quote each piece is in (single O(N) iterative walk, zero .contains() calls)
  const quoteSet = new Set<Element>(quotes);
  const leaves: { node: Node; quote: Element | null }[] = [];
  let active: Element | null = null;
  let n: Node | null = root.firstChild;
  while (n) {
    if (n.nodeType === 3) {
      if (n.nodeValue!.trim()) leaves.push({ node: n, quote: active });
    } else if (n.nodeType === 1) {
      const el = n as Element;
      if (!active && quoteSet.has(el)) active = el;
      if (el.tagName === "IMG") leaves.push({ node: el, quote: active });
      if (el.firstChild) {
        n = el.firstChild;
        continue;
      }
    }
    while (n && n !== root) {
      if (n === active) active = null;
      if (n.nextSibling) {
        n = n.nextSibling;
        break;
      }
      n = n.parentNode;
    }
    if (n === root) break;
  }
  if (stripOutlookHeader(root, leaves, keep)) return true;
  if (!quotes.length) return false;
  // boilerplate under the last quote (the disclaimer every message of the chain carries, a signature placed below the
  // quote) stays where it is; the quote above it still folds. Anything else there may be the reply: kept whole.
  // A short piece found in the history is no footer ("Yes" under "Yes or no?"): the repeated text is 40 characters or more.
  let end = leaves.length - 1;
  const lastQuoted = leaves.findLastIndex((l) => l.quote);
  const after = leaves.slice(lastQuoted + 1);
  if (lastQuoted >= 0 && after.length && after.length <= 200) {
    // compared without spaces, as one run: how the HTML splits or spaces its lines doesn't matter, and "OK" under "Is it
    // OK?" doesn't pass because the disclaimer after both does
    const rest = after.filter((l) => !(l.node.nodeType === 3 ? l.node.parentElement : (l.node as Element))?.closest(SIGNATURE));
    const run = rest.every((l) => l.node.nodeType === 3) ? rest.map((l) => l.node.nodeValue!.replace(/\s+/g, "")).join("") : null;
    if (!rest.length || (run !== null && run.length >= 40 && leaves[lastQuoted]!.quote!.textContent!.replace(/\s+/g, "").includes(run))) end = lastQuoted;
  }
  let i = end;
  while (i >= 0 && leaves[i]!.quote) i--;
  const trailing = new Set(leaves.slice(i + 1, end + 1).map((l) => l.quote!));
  if (!trailing.size || leaves.slice(0, i + 1).some((l) => l.quote)) return false;
  const last = leaves[i]?.node;
  // a container brings its own "… wrote:" inside it: a line above it ending so is the sender's
  const owned = leaves[i + 1]?.quote?.matches(".gmail_quote_container, .gmail_quote, [class*=yahoo_quoted], [id*=yahoo_quoted]") && ATTRIBUTION_WORD.test(textOf(leaves[i + 1]!.quote!).slice(0, 400));
  // read as its whole line: "… schreef Jan <jan@x>:" ends in a piece of its own when the address is a link
  const lineFrom = last?.nodeType === 3 && !owned ? lineStart(leaves, i) : i;
  const attributed = !owned && last?.nodeType === 3 && (ATTRIBUTION.test(last.nodeValue!.trim()) || ATTRIBUTION.test(leaves.slice(lineFrom, i + 1).map((l) => l.node.textContent).join("").trim()));
  const lead = attributed || (last?.nodeType === 3 && FORWARDED.test(last.nodeValue!.trim()));
  const start = attributed ? lineFrom : i;
  // nothing but its introduction: the history is all this mail has
  if (i < 0 || (lead && start === 0)) return false;
  const firstTrailing = trailing.values().next().value;
  if (firstTrailing && keep?.(linesFrom(firstTrailing, root))) return false;
  if (lead) {
    const line = leaves.slice(start, i + 1).map((l) => l.node);
    const words = line.map((n) => n.textContent).join("").trim();
    const block = last!.parentElement?.closest("div, p, li, td, blockquote");
    // the attribution's own line goes, never the reply sharing its block
    if (block && root.contains(block) && block.textContent!.trim() === words && !block.querySelector("img")) block.remove();
    // (its words only: a picture sharing the line is the reply's, Codex review of plan 394)
    else for (const n of line) if (n.nodeType === 3) n.parentNode!.removeChild(n);
  }
  for (const q of trailing) q.remove();
  return true;
}

/**
 * Classic Outlook (Windows, Mac) marks its history with no id, only a divider's style: what's under its From / Sent /
 * Subject header goes, from the highest element that starts with the header and holds nothing of the reply. The first
 * such header outside any quote; one in a quote is that quote's history. Nothing said above it: a bare forward, kept.
 */
function stripOutlookHeader(root: Element | DocumentFragment, leaves: { node: Node; quote: Element | null }[], keep?: (history: readonly string[]) => boolean): boolean {
  // each label starts a line ("the <b>From:</b> field" is the reply talking); the header ends at a quote or at prose
  const at = leaves.findIndex((l, k) => {
    if (l.node.nodeType !== 3 || !FROM_LABEL.test(textOf(l.node)) || l.node.parentElement?.closest(QUOTES) || !newLine(leaves[k - 1]?.node, l.node)) return false;
    // a label, its value and each address are a piece each (a long Cc runs long)
    let length = 0, date = false, subject = false;
    for (let j = k + 1; j < Math.min(leaves.length, k + 81) && !(date && subject); j++) {
      const next = leaves[j]!.node;
      const text = textOf(next);
      if ((length += text.length) > 3000 || text.length > 300 || next.parentElement?.closest(QUOTES)) break;
      const line = (label: RegExp) => label.test(text) && newLine(leaves[j - 1]!.node, next);
      // another header starts: this From was a line of the reply's, the next one is judged on its own
      if (line(FROM_LABEL)) break;
      date ||= line(DATE_LABEL);
      subject ||= line(SUBJECT_LABEL);
    }
    return date && subject;
  });
  if (at < 0) return false;
  const rule = leaves[at - 1]?.node;
  const start = rule?.nodeType === 3 && HEADER_RULE.test(textOf(rule)) && newLine(leaves[at - 2]?.node, rule) ? at - 1 : at;
  if (start === 0) return false;
  const reply = leaves[start - 1]!.node;
  let cut = leaves[start]!.node;
  while (cut.parentNode && cut.parentNode !== root && !cut.parentNode.contains(reply)) cut = cut.parentNode;
  // a header in a cell beside the reply: the rest of the table may be the reply's (another column), kept whole
  if (cut.parentElement?.closest("td, th")?.contains(reply)) return false;
  if (keep?.(linesFrom(cut, root))) return false;
  // the divider and the blank lines that only separated it from the reply
  for (let prev = cut.previousSibling; prev && (prev.nodeName === "HR" || prev.nodeName === "BR" || (prev.nodeType === 3 && !prev.nodeValue!.trim())); prev = cut.previousSibling) prev.remove();
  removeFrom(cut, root);
  return true;
}

/** Fast regex guard: true if `html` could contain a trailing quoted history block. */
export function mayHaveQuote(html: string): boolean {
  return /gmail_quote|blockquote|yahoo_quoted|appendonsend|divRplyFwdMsg/i.test(html) || (/\b(from|de|von|da|van)(\s|&nbsp;)*:/i.test(html) && /\b(subject|asunto|betreff|objet|oggetto|assunto|onderwerp)(\s|&nbsp;)*:/i.test(html));
}

/** Sanitized mail HTML without its trailing history, or null when it has none to fold (most mail: answered without parsing). */
export function withoutTrailingQuote(html: string, keep?: (history: readonly string[]) => boolean): string | null {
  if (!mayHaveQuote(html)) return null;
  const { body } = new DOMParser().parseFromString(`<!doctype html><body>${html}`, "text/html");
  return stripTrailingQuote(body, keep) ? body.innerHTML : null;
}
