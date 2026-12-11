import { matchParts, rowMatchOf, type MatchNeedle, type MatchPart, type MessageDetail, type RowMatch } from "@terno/core";
import { create } from "zustand";
import { searchOfKey, useList } from "~/state/list";
import { topCover } from "./reader-scroll";
import { splitTextQuote } from "./quote";
import { withoutTrailingQuote } from "./quote-html";
import { keepAnswers, repliedTo } from "./inline-answers";

/**
 * Plan 158: a search's words in the open conversation. Marked where the mail is drawn (React's marks in a plain-text body,
 * DOM marks in an HTML body's frame: never in its source), and stepped through by the reader. The frame never scrolls
 * inside: the reader scrolls to the mark. Plan 317: the find bar's phrase is marked the same way, in a search's place.
 */

/** What the reader marks in a message's body: one object per query (compared by identity), its key naming the query. */
export interface BodyMatch {
  readonly key: string;
  parts(text: string): MatchPart[] | null;
}

const cached: { query: string; match: RowMatch | null; body: BodyMatch | null } = { query: "", match: null, body: null };

function searchOf(query: string): void {
  if (query === cached.query) return;
  cached.query = query;
  cached.match = query ? rowMatchOf(query) : null;
  cached.body = needlesMatch(cached.match?.body ?? []);
}

/** A search's body needles as a body's marks; null with none. */
export function needlesMatch(needles: readonly MatchNeedle[]): BodyMatch | null {
  return needles.length ? { key: `search:${JSON.stringify(needles)}`, parts: (text) => matchParts(text, needles) } : null;
}

/** What the list's rows answer to (not what's being typed by now): one object per search, null outside one. */
export function useSearchMarks(): RowMatch | null {
  searchOf(useList((s) => searchOfKey(s.itemsKey)));
  return cached.match;
}

/** The search's words as a body's marks, one object per search. */
export function useSearchBody(): BodyMatch | null {
  searchOf(useList((s) => searchOfKey(s.itemsKey)));
  return cached.body;
}

/** Bumped whenever marks change somewhere in the reader: the reader counts them again. */
export const useReaderMarks = create<{ version: number }>(() => ({ version: 0 }));
export const marksChanged = (): void => useReaderMarks.setState((s) => ({ version: s.version + 1 }));

/** A wheel, a key or a press inside a mail's frame, told to the reader: its own listeners never see the frame's document. */
export const MAIL_INTERACTION = "terno:mail-interaction";

const MARK_SELECTOR = "mark[data-reader-match]";
/** Plan 317: a match across inline elements is a mark per piece; the first counts (MARK_SELECTOR), the rest follow its group. */
const PIECES = "mark[data-reader-match], mark[data-reader-part]";
/** A mail is marked once it's loaded, on the main thread: bounded, however long the mail is or however one text node runs. */
const MAX_CHARS = 400_000;
const MAX_MARKS = 300;
/** The most an HTML mail's frame shows (it clips past it, and never scrolls inside). */
export const FRAME_MAX_HEIGHT = 20_000;

/** What ends a line of text, as a browser draws it: a match never runs from one block into the next. */
const BLOCK = new Set(["ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "BODY", "BR", "CAPTION", "CENTER", "DD", "DETAILS", "DIALOG", "DIV", "DL", "DT", "FIELDSET", "FIGCAPTION", "FIGURE", "FOOTER", "FORM", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "HR", "HTML", "IMG", "LI", "MAIN", "NAV", "OL", "P", "PRE", "SECTION", "SUMMARY", "TABLE", "TBODY", "TD", "TFOOT", "TH", "THEAD", "TR", "UL"]);
/** Text that isn't read: a stylesheet's or a script's (a mark in one would break it), a title, a template. */
const UNREAD = new Set(["STYLE", "SCRIPT", "NOSCRIPT", "TEMPLATE", "TITLE", "TEXTAREA"]);

let groups = 0;

function unmark(root: HTMLElement): void {
  const parents = new Set<Node>();
  for (const mark of root.querySelectorAll(PIECES)) {
    const parent = mark.parentNode;
    if (!parent) continue;
    parent.replaceChild(root.ownerDocument.createTextNode(mark.textContent ?? ""), mark);
    parents.add(parent);
  }
  for (const parent of parents) parent.normalize();
}

function blockOf(node: Node): Element | null {
  for (let el = node.parentElement; el; el = el.parentElement) if (BLOCK.has(el.tagName)) return el;
  return null;
}

/** Wraps characters [from, to) of a text node in a mark; the node keeps what comes before them. */
function wrap(node: Text, from: number, to: number, mark: HTMLElement): void {
  const piece = from > 0 ? node.splitText(from) : node;
  if (to - from < piece.data.length) piece.splitText(to - from);
  piece.replaceWith(mark);
  mark.append(piece);
}

/**
 * Marks the match in a loaded mail's text, the old marks gone first. A line (the text of one block, a <br> ending it
 * too) is read as one string, so a match split by styling ("code <u>BLACKFRIDAY</u>") is found: a mark per piece, one
 * group, counted once.
 */
export function markDocument(root: HTMLElement, match: BodyMatch | null | undefined): void {
  unmark(root);
  if (!match) return;
  const doc = root.ownerDocument;
  type Piece = { node: Text; from: number; to: number; group: number; first: boolean };
  const pieces: Piece[] = [];
  let line: { node: Text; start: number }[] = [];
  let text = "";
  let block: Element | null = null;
  let chars = 0;
  let marks = 0;
  const flush = () => {
    const parts = line.length && marks < MAX_MARKS ? match.parts(text) : null;
    // (text a normalization would change the length of can't be placed: left unmarked)
    if (parts && parts.reduce((n, p) => n + p.text.length, 0) === text.length) {
      let at = 0;
      for (const p of parts) {
        const [start, end] = [at, (at += p.text.length)];
        if (!p.hit || marks >= MAX_MARKS) continue;
        marks++;
        const group = ++groups;
        let first = true;
        for (const seg of line) {
          const segEnd = seg.start + seg.node.data.length;
          if (segEnd <= start || seg.start >= end) continue;
          pieces.push({ node: seg.node, from: Math.max(start, seg.start) - seg.start, to: Math.min(end, segEnd) - seg.start, group, first });
          first = false;
        }
      }
    }
    line = [];
    text = "";
  };
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.nodeType === Node.ELEMENT_NODE && UNREAD.has((n as Element).tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n && chars < MAX_CHARS && marks < MAX_MARKS; n = walker.nextNode()) {
    if (n.nodeType === Node.ELEMENT_NODE) {
      if ((n as Element).tagName === "BR") flush();
      continue;
    }
    const node = n as Text;
    if (!node.data) continue;
    // the matchers cut NFC text: a node in another form is set in NFC first (the same letters), so offsets are its own
    const nfc = node.data.normalize("NFC");
    if (nfc !== node.data) node.data = nfc;
    const own = blockOf(node);
    if (own !== block) {
      flush();
      block = own;
    }
    // only what fits in the budget is read: a long node keeps its tail as it is, unmarked
    const read = Math.min(node.data.length, MAX_CHARS - chars);
    chars += read;
    line.push({ node, start: text.length });
    text += read < node.data.length ? node.data.slice(0, read) : node.data;
  }
  flush();
  // last to first, so a node's earlier offsets still hold after a later piece of it is split off
  for (let i = pieces.length - 1; i >= 0; i--) {
    const { node, from, to, group, first } = pieces[i]!;
    const mark = doc.createElement("mark");
    if (first) mark.dataset.readerMatch = "";
    else mark.dataset.readerPart = "";
    mark.dataset.readerGroup = String(group);
    wrap(node, from, to, mark);
  }
}

/** A mark and the other pieces of its match (plan 317): what the current one's ring goes on. */
export function piecesOf(mark: HTMLElement): HTMLElement[] {
  const group = mark.dataset.readerGroup;
  return group ? [...(mark.getRootNode() as ParentNode).querySelectorAll<HTMLElement>(`mark[data-reader-group="${group}"]`)] : [mark];
}

/** A plain-text body's marked piece: a match split by a link (plan 394) is a mark per piece, its first counting (plan 317). */
export type TextPart = MatchPart & { group?: string; first?: boolean };

/**
 * A plain-text body's pieces (its text between links, and the links), in reading order, marked under the same bound as an
 * HTML mail's: one budget of characters read and marks made for the whole body, the rest left as it is, unmarked. Null
 * for a piece with nothing marked. Plan 394: matched across its pieces (a phrase may run into a link), each run of
 * pieces (`runs`: where one ends, the next starts; the reply and its history) on its own; `scope` keeps groups apart.
 */
export function markTextParts(pieces: readonly string[], match: BodyMatch | null | undefined, scope = "t", runs: readonly number[] = []): (TextPart[] | null)[] {
  const out: (TextPart[] | null)[] = pieces.map(() => null);
  if (!match) return out;
  let chars = MAX_CHARS, marks = MAX_MARKS, group = 0;
  const ends = [...runs.filter((r) => r > 0 && r < pieces.length), pieces.length];
  let from = 0;
  for (const to of ends) {
    const run = pieces.slice(from, to);
    const read = run.join("").slice(0, Math.max(0, chars));
    chars -= read.length;
    const found = read && marks > 0 ? match.parts(read) : null;
    // (parts that don't spell the text read, as a normalization may make them, mark nothing: never a link's text moved)
    if (found && found.reduce((n, p) => n + p.text.length, 0) === read.length) {
      // each part laid over the pieces it spans, by offset (both in order: one pass)
      let piece = 0, pieceStart = 0, at = 0;
      for (const part of found) {
        const hit = part.hit && marks > 0;
        if (hit) marks--;
        const id = hit ? `${scope}${group++}` : undefined;
        let first = true;
        for (let left = part.text; left; ) {
          while (pieceStart + run[piece]!.length <= at) pieceStart += run[piece++]!.length;
          const take = Math.min(left.length, pieceStart + run[piece]!.length - at);
          const text = left.slice(0, take);
          const list = (out[from + piece] ??= []);
          const last = list[list.length - 1];
          if (!hit && last && !last.hit) list[list.length - 1] = { text: last.text + text, hit: false };
          else list.push(hit ? { text, hit: true, group: id, first } : { text, hit: false });
          first = false;
          left = left.slice(take);
          at += take;
        }
      }
      // a piece with nothing marked stays plain (null); what's past the budget is left as it is
      for (let i = from; i < to; i++) {
        const list = out[i];
        if (!list?.some((p) => p.hit)) { out[i] = null; continue; }
        const shownText = list.reduce((n, p) => n + p.text.length, 0);
        if (shownText < pieces[i]!.length) list.push({ text: pieces[i]!.slice(shownText), hit: false });
      }
    }
    from = to;
  }
  return out;
}

/** An HTML mail's text as it reads (&#233; is é), bounded. A parsed document runs nothing and loads nothing. */
function textOfHtml(html: string): string {
  // a block ends a word, as it does when drawn: <div>Hola</div><div>pago</div> isn't "Holapago"
  const spaced = html.slice(0, MAX_CHARS).replace(/<\/?(?:br|p|div|li|tr|td|th|h[1-6]|table|ul|ol|blockquote|section|article|hr)\b[^>]*>/gi, "$&\uFFFC");
  const doc = new DOMParser().parseFromString(spaced, "text/html");
  for (const el of doc.querySelectorAll("style, script, title")) el.remove();
  return doc.body?.textContent ?? "";
}

/** Does this HTML's text hold a match? (A look before anything's drawn.) */
export const htmlHolds = (html: string, match: BodyMatch): boolean => match.parts(textOfHtml(html)) !== null;
export const textHolds = (text: string, match: BodyMatch): boolean => match.parts(text.slice(0, MAX_CHARS)) !== null;

/**
 * The first of these messages whose body holds a match (it opens if it was folded): read in order, and no more than the
 * budget in all. `shown`: only what the reader shows of it, its quoted history left out (plan 318: a search never opens
 * the history, so a message holding the words only there would open with nothing marked).
 */
export function firstHolding<M extends Pick<MessageDetail, "bodyHtml" | "bodyText"> & Partial<Pick<MessageDetail, "rfcMessageId" | "references">>>(messages: readonly M[], match: BodyMatch, shown = false): M | undefined {
  let left = MAX_CHARS;
  for (const m of messages) {
    const whole = m.bodyHtml ?? m.bodyText;
    if (whole === null || left <= 0) continue;
    // plan 394: a history holding answers written into it is shown, as the reader shows it
    const keep = shown ? keepAnswers(repliedTo(messages, m)) : undefined;
    const body = !shown ? whole : m.bodyHtml ? (withoutTrailingQuote(m.bodyHtml, keep) ?? m.bodyHtml) : splitTextQuote(whole, keep).main;
    const read = body.slice(0, left);
    left -= read.length;
    if (m.bodyHtml ? htmlHolds(read, match) : textHolds(read, match)) return m;
  }
  return undefined;
}

/**
 * Can a mark be seen? Not under display:none, visibility:hidden or opacity 0, not without a box, and not inside an
 * element that clips it to nothing (a newsletter's hidden preheader: max-height:0 and overflow:hidden). `clips` keeps
 * what's been looked up for one count.
 */
function seen(mark: HTMLElement, clips: Map<Element, boolean>): boolean {
  if (mark.checkVisibility && !mark.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  const rect = mark.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return false;
  const view = mark.ownerDocument.defaultView;
  for (let el = mark.parentElement; el && el.tagName !== "BODY"; el = el.parentElement) {
    let clipped = clips.get(el);
    if (clipped === undefined) {
      // (an inline element has no client box at all: only a box of its own clips)
      const style = (el.clientHeight === 0 || el.clientWidth === 0) && view ? view.getComputedStyle(el) : null;
      clipped = style !== null && style.display !== "inline" && style.display !== "contents" && style.overflow !== "visible";
      clips.set(el, clipped);
    }
    if (clipped) return false;
  }
  return true;
}

/** The reader's marks in reading order: plain text and frames as they come. What isn't drawn (hidden in the mail, past its clip) doesn't count. */
export function readerMarks(column: Element): HTMLElement[] {
  const found: HTMLElement[] = [];
  for (const el of column.querySelectorAll<HTMLElement>(`${MARK_SELECTOR}, iframe`)) {
    if (!(el instanceof HTMLIFrameElement)) found.push(el);
    // past the frame's clip nothing can be shown: "Show full message" is the way there
    else found.push(...[...(el.contentDocument?.querySelectorAll<HTMLElement>(MARK_SELECTOR) ?? [])].filter((m) => m.getBoundingClientRect().top < FRAME_MAX_HEIGHT));
  }
  const clips = new Map<Element, boolean>();
  return found.filter((m) => m.getClientRects().length > 0 && seen(m, clips));
}

/** The match in hand: its ring on it and its pieces, and off every other (a reused mark may still carry an old one). */
export function setCurrentMark(column: Element, mark: HTMLElement | null): void {
  const docs = [column, ...[...column.querySelectorAll("iframe")].flatMap((f) => f.contentDocument ?? [])];
  for (const root of docs) for (const old of root.querySelectorAll<HTMLElement>("mark[data-reader-current]")) delete old.dataset.readerCurrent;
  if (mark) for (const piece of piecesOf(mark)) piece.dataset.readerCurrent = "";
}

/** The top of what the reader shows of its content, under what covers its head (the context line). */
export const visibleTop = (scroller: HTMLElement): number => scroller.scrollTop + topCover(scroller);

/** Where a mark is in the reader's content (its scroll coordinates), a frame's included: its line, and where on it. */
export function markAt(scroller: HTMLElement, mark: HTMLElement): { top: number; left: number } {
  const frame = mark.ownerDocument.defaultView?.frameElement?.getBoundingClientRect();
  const rect = mark.getBoundingClientRect();
  return { top: rect.top + (frame?.top ?? 0) - scroller.getBoundingClientRect().top + scroller.scrollTop, left: rect.left + (frame?.left ?? 0) };
}

/** Is a mark at or after a place in the reader, in reading order (a later line, or further along the same one)? */
export const atOrAfter = (at: { top: number; left: number }, from: { top: number; left: number }): boolean =>
  at.top > from.top + 2 || (at.top >= from.top - 2 && at.left >= from.left - 1);

/** The reader scrolled so the mark shows, a third of the way down; nothing moves if it's in view already. The frame itself never scrolls. */
export function revealMark(scroller: HTMLElement, mark: HTMLElement, bottomInset: number): void {
  const frame = mark.ownerDocument.defaultView?.frameElement ?? null;
  const offset = frame ? frame.getBoundingClientRect().top : 0;
  const rect = mark.getBoundingClientRect();
  const top = rect.top + offset;
  const box = scroller.getBoundingClientRect();
  if (top >= box.top + 8 + topCover(scroller) && top + rect.height <= box.bottom - bottomInset - 8) return;
  scroller.scrollTop += top - box.top - scroller.clientHeight / 3;
}
