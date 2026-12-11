/**
 * Plan 394: answers written inside quoted history. Some replies answer between the lines of the earlier mail, under its
 * From / Sent / Subject header, often in colour; folding that history hides the answers. The history is compared with the
 * earlier mail it quotes, when the conversation holds it: lines that mail never said are someone's answers, and the reply
 * is shown whole. The reader, printing, copying as text and the search's first look use the same three steps.
 */
import type { MessageDetail } from "@terno/core";

type Held = Pick<MessageDetail, "bodyHtml" | "bodyText"> & Partial<Pick<MessageDetail, "rfcMessageId" | "references">>;

/** Per conversation (its messages array): where each message is, and which one each Message-ID names. */
const indexes = new WeakMap<readonly object[], { at: Map<object, number>; byId: Map<string, number> }>();
function indexOfConversation(messages: readonly Held[]) {
  let index = indexes.get(messages);
  if (!index) {
    index = { at: new Map(), byId: new Map() };
    messages.forEach((o, i) => {
      index!.at.set(o, i);
      if (o.rfcMessageId) index!.byId.set(o.rfcMessageId, i);
    });
    indexes.set(messages, index);
  }
  return index;
}

/**
 * The earlier message a reply quotes: the newest one before it that its references name (In-Reply-To is among them,
 * first or not: a reply with References alone lists them oldest first), else the message just before it. `messages` in
 * the conversation's order, oldest first; indexed once per conversation.
 */
export function repliedTo<M extends Held>(messages: readonly M[], m: M): M | undefined {
  const { at: where, byId } = indexOfConversation(messages);
  const at = where.get(m) ?? -1;
  let best = -1;
  for (const ref of m.references ?? []) {
    const i = byId.get(ref);
    // (a parent dated after its reply, by a sender's clock, is still the parent)
    if (i !== undefined && i !== at && i > best) best = i;
  }
  return best >= 0 ? messages[best] : at > 0 ? messages[at - 1] : undefined;
}

/** What is read of an original: enough for any history that quotes it, bounded. */
const ORIGINAL_MAX = 200_000;
const texts = new WeakMap<object, string | null>();
const BLOCKS = /<\/?(?:br|p|div|li|tr|td|th|h[1-6]|table|ul|ol|blockquote|section|article|hr)\b[^>]*>/gi;

/** An original's text, as the comparison reads it (its plain body, else its HTML's text), once per message. */
export function quotedText(m: Pick<MessageDetail, "bodyHtml" | "bodyText"> | null | undefined): string | null {
  if (!m) return null;
  if (texts.has(m)) return texts.get(m)!;
  let text: string | null = m.bodyText?.slice(0, ORIGINAL_MAX) ?? null;
  if (text === null && m.bodyHtml) {
    // a block ends a line: <td>Name</td><td>Value</td> isn't "NameValue", and a short line is compared as a line
    const doc = new DOMParser().parseFromString(m.bodyHtml.slice(0, ORIGINAL_MAX * 4).replace(BLOCKS, "$&\n"), "text/html");
    for (const el of doc.querySelectorAll("style, script, title")) el.remove();
    text = doc.body?.textContent?.slice(0, ORIGINAL_MAX) ?? null;
  }
  texts.set(m, text);
  return text;
}

/** A header's label line ("From: …", "Asunto: …", "Onderwerp: …") or a rule ("-----Original Message-----", "_____"). */
const HEADER_LINE = /^(?:(?:from|de|von|da|van|sent|date|enviado(?: el)?|enviada|fecha|gesendet|datum|envoyé|inviato|data|verzonden|to|para|an|à|a|aan|cc|bcc|cco|subject|asunto|betreff|objet|oggetto|assunto|onderwerp)\s*:|-{2,}|_{4,})/i;
const SUBJECT_LINE = /^(?:subject|asunto|betreff|objet|oggetto|assunto|onderwerp)\s*:/i;
/** What the text says, not how it's drawn: links, pictures' placeholders and addresses in brackets go. */
const NOISE = /\[cid:[^[\]]*\]|<[^<>\s@:]*[@:][^<>\s]*>|\b(?:https?:\/\/|www\.|mailto:)\S+/gi;
const MARKS = /\p{M}/gu;
const NOT_WORD = /[^\p{L}\p{N}]+/u;

function words(text: string): string[] {
  return text.replace(NOISE, " ").normalize("NFKD").replace(MARKS, "").toLowerCase().split(NOT_WORD).filter(Boolean);
}

/**
 * Every two and three words in a row, and each line whole: whether a line is a run of the original is a lookup per word.
 * A line of one or two words counts only as one of the original's lines, or as the end of the line before it ("Yes."
 * between two questions is an answer even when "yes" is somewhere in the original).
 */
interface Index {
  lines: Set<string>;
  two: Set<string>;
  three: Set<string>;
}
let last: { text: string; index: Index } | null = null;

function indexOf(text: string): Index {
  if (last?.text === text) return last.index;
  const w = words(text);
  const index: Index = { lines: new Set(text.split("\n").map((l) => words(l).join(" ")).filter(Boolean)), two: new Set(), three: new Set() };
  for (let i = 0; i + 1 < w.length; i++) {
    index.two.add(`${w[i]} ${w[i + 1]}`);
    if (i + 2 < w.length) index.three.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
  }
  last = { text, index };
  return index;
}

function run(w: readonly string[], index: Index): boolean {
  if (w.length === 2) return index.two.has(`${w[0]} ${w[1]}`);
  for (let i = 0; i + 2 < w.length; i++) if (!index.three.has(`${w[i]} ${w[i + 1]} ${w[i + 2]}`)) return false;
  return w.length >= 2;
}

/** How many of a line's words sit in a run of three of the original's. */
function covered(w: readonly string[], index: Index): number {
  let count = 0, upTo = 0;
  for (let i = 0; i + 2 < w.length; i++) {
    if (!index.three.has(`${w[i]} ${w[i + 1]} ${w[i + 2]}`)) continue;
    count += i + 3 - Math.max(upTo, i);
    upTo = i + 3;
  }
  return count;
}

/** Whether a history line (its words) is the original's; `before`: the words of the line above it. */
function said(w: readonly string[], before: readonly string[], index: Index): boolean {
  if (w.length >= 3) return run(w, index);
  return index.lines.has(w.join(" ")) || (before.length > 0 && run([...before.slice(-2), ...w], index));
}

/** The most history read: a long chain's older history says nothing new about the answers at its top. */
const LINES_MAX = 2_000;
const HISTORY_MAX = 100_000;

/**
 * Whether quoted history (its lines, as drawn) holds answers written into it: it is the original (at least half its
 * words are runs of the original's), and a line of it isn't: one of three words or 15 letters anywhere, or any line
 * between two of the original's ("Yes." under a question). The header over it (up to its subject) is not compared.
 */
export function answersInside(history: readonly string[], original: string | null): boolean {
  if (!original) return false;
  const index = indexOf(original);
  const lines = history.slice(0, LINES_MAX);
  // the header the reply's mail program wrote: up to its subject line, when it has one near the top
  const subject = lines.slice(0, 30).findIndex((l) => SUBJECT_LINE.test(l.trim()));
  let total = 0, found = 0, long = false, matchedBefore = false, pending = false, sandwiched = false, read = 0;
  let before: string[] = [];
  for (const line of lines.slice(subject + 1)) {
    if ((read += line.length) > HISTORY_MAX) break;
    const text = line.trim();
    if (!text || HEADER_LINE.test(text)) continue;
    const w = words(text);
    if (!w.length) continue;
    total += w.length;
    const isSaid = said(w, before, index);
    before = w;
    if (isSaid) {
      found += w.length;
      if (pending) sandwiched = true;
      matchedBefore = true;
    } else {
      // an answer on its question's line: the question's words still count as the original's
      found += covered(w, index);
      if (w.length >= 3 || w.join("").length >= 15) long = true;
      if (matchedBefore) pending = true;
    }
  }
  return found * 2 >= total && found > 0 && (long || sandwiched);
}

/** What a fold asks (`stripTrailingQuote`, `splitTextQuote`): keep the history in view when it holds answers to `original`. */
export const keepAnswers = (original: Pick<MessageDetail, "bodyHtml" | "bodyText"> | null | undefined) =>
  (history: readonly string[]): boolean => answersInside(history, quotedText(original));
