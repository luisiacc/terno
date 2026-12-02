// oxlint-disable-next-line typescript/triple-slash-reference -- DefinitelyTyped omits css-tree's public subpath declarations.
/// <reference path="./css-tree-subpaths.d.ts" />
import parseCss from "css-tree/parser";
import { Lexer } from "css-tree/lexer";
import { tokenize, tokenTypes } from "css-tree/tokenizer";
import { ident } from "css-tree/utils";
import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";
import { FORWARDED, iterateBodyTokens } from "@terno/core";

// Public DOMPurify3.4.17 reader policy, audited in Chromium; unknown HTML tags unwrap.
const RETAINED = new Set("a abbr acronym address area article aside audio b bdi bdo big blink blockquote br button canvas caption center cite code col colgroup content data datalist dd del details dfn dialog dir div dl dt em fieldset figcaption figure font footer form h1 h2 h3 h4 h5 h6 header hgroup hr i image img input ins kbd label legend li main map mark marquee menu menuitem meter nav nobr ol optgroup option output p picture pre progress q rp rt ruby s samp search section select shadow slot small source spacer span strike strong sub summary sup table tbody td textarea tfoot th thead time title tr track tt u ul var video wbr".split(" "));
const DROP_CONTENT = new Set(["head", "script", "style", "template", "plaintext", "noscript", "iframe", "noembed", "noframes", "xmp", "frame", "frameset"]);
const DEFAULT_BLOCKS = new Set(["center", "dir", "menu", "hgroup", "search", "legend", "summary", "details", "dialog", "optgroup", "option", "address", "article", "aside", "blockquote", "caption", "dd", "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol", "p", "pre", "section", "table", "tbody", "td", "th", "thead", "tr", "ul"]);
const DISPLAYS = new Set(["none", "contents", "block", "inline", "inline-block", "flow-root", "list-item", "flex", "inline-flex", "grid", "inline-grid", "table", "inline-table", "table-row-group", "table-header-group", "table-footer-group", "table-row", "table-column-group", "table-column", "table-cell", "table-caption"]);
const INLINE_DISPLAYS = new Set(["inline", "inline-block", "inline-flex", "inline-grid", "inline-table", "contents"]);
const ATOMIC_INLINE = new Set(["inline-block", "inline-flex", "inline-grid", "inline-table"]);
const HEIGHT_BOXES = new Set(["block", "flow-root", "list-item", "inline-block", "flex", "inline-flex", "grid", "inline-grid", "table-caption"]);
const DEFAULT_DISPLAY = new Map([["rp", "none"], ["br", "inline"], ["title", "none"], ["slot", "contents"], ["button", "inline-block"], ["input", "inline-block"], ["marquee", "inline-block"], ["meter", "inline-block"], ["progress", "inline-block"], ["select", "inline-block"], ["textarea", "inline-block"], ["table", "table"], ["caption", "table-caption"], ["thead", "table-header-group"], ["tbody", "table-row-group"], ["tfoot", "table-footer-group"], ["tr", "table-row"], ["td", "table-cell"], ["th", "table-cell"], ["col", "table-column"], ["colgroup", "table-column-group"]]);
// Chromium's retained legend rendering normalizes these authored values before box decisions.
const LEGEND_DISPLAY = new Map([["none", "none"], ["contents", "contents"], ["inline", "block"], ["inline-block", "block"], ["block", "block"], ["flow-root", "flow-root"], ["list-item", "list-item"], ["flex", "flex"], ["grid", "grid"], ["inline-flex", "flex"], ["inline-grid", "grid"], ["table", "table"], ["inline-table", "table"], ["table-row-group", "block"], ["table-header-group", "block"], ["table-footer-group", "block"], ["table-row", "block"], ["table-cell", "block"], ["table-column", "block"], ["table-column-group", "block"], ["table-caption", "block"]]);
const LENGTHS = new Set(["px", "em", "rem", "ex", "ch", "cap", "ic", "lh", "rlh", "vw", "vh", "vmin", "vmax", "svh", "lvh", "dvh", "cm", "mm", "q", "in", "pt", "pc"]);
const PROPERTIES = new Set(["display", "visibility", "opacity", "max-height", "width", "overflow", "overflow-x", "overflow-y"]);
const INITIAL = new Map([["display", "inline"], ["opacity", "positive"], ["max-height", "none"], ["width", "auto"], ["overflow", "visible"], ["overflow-x", "visible"], ["overflow-y", "visible"]]);
const OVERFLOWS = new Set(["visible", "hidden", "clip", "scroll", "auto"]);
type Style = Map<string, { value: string; important: boolean }>;
type Inline = { values: Style; uncertainBox: boolean };
const EMPTY_STYLE: Inline = { values: new Map(), uncertainBox: false };

let lengthGrammar: import("css-tree").Lexer | undefined;

function validLengthDimension(number: string, unit: string): boolean {
  const candidate = number + ident.encode(unit);
  const value = parseCss(candidate, { context: "value" });
  const dimension = value.type === "Value" && value.children.size === 1 ? value.children.first : null;
  // Identifier encoding alone can still absorb an exponent-like unit into the number.
  if (dimension?.type !== "Dimension" || dimension.value !== number || ident.decode(dimension.unit).toLowerCase() !== unit) return false;
  lengthGrammar ??= new Lexer({ generic: true, properties: { width: "<length [0,∞]>" } });
  return lengthGrammar.matchProperty("width", candidate).matched !== null;
}

function scalar(property: string, source: string): string | undefined {
  const tokens: { type: number; value: string }[] = [];
  tokenize(source, (type, start, end) => {
    if (type !== tokenTypes.WhiteSpace && type !== tokenTypes.Comment && tokens.length < 3) tokens.push({ type, value: source.slice(start, end) });
  });
  if (property === "width" && tokens.some((token) => token.type === tokenTypes.Function)) return "unknown";
  if (property === "overflow" && tokens.length === 2) {
    const values = tokens.map((token) => ident.decode(token.value).toLowerCase());
    if (tokens.every((token) => token.type === tokenTypes.Ident) && values.every((value) => OVERFLOWS.has(value))) return values.join(" ");
    return;
  }
  if (tokens.length !== 1) return;
  const token = tokens[0]!;
  if (token.type === tokenTypes.Ident) {
    const value = ident.decode(token.value).toLowerCase();
    if (value === "initial" || value === "unset") {
      if (property === "visibility") return value === "initial" ? "visible" : "inherit";
      return INITIAL.get(property);
    }
    if (property === "display" && DISPLAYS.has(value)) return value;
    if (property === "visibility" && ["visible", "hidden", "collapse", "inherit", "unset", "initial"].includes(value)) return value;
    if ((property === "overflow" || property === "overflow-x" || property === "overflow-y") && OVERFLOWS.has(value)) return value;
    if (property === "max-height" && value === "none") return value;
    if (property === "width" && value === "auto") return value;
    if (property === "width" && ["inherit", "revert", "revert-layer", "min-content", "max-content", "fit-content", "stretch", "contain"].includes(value)) return "unknown";
  }
  if (property === "opacity" && (token.type === tokenTypes.Number || token.type === tokenTypes.Percentage)) {
    const number = Number(token.value.replace(/%$/, ""));
    if (Number.isFinite(number)) return number <= 0 ? "0" : "positive";
  }
  if (property === "max-height" || property === "width") {
    if (token.type === tokenTypes.Number && Number(token.value) === 0) return "0";
    if (token.type === tokenTypes.Percentage && Number(token.value.slice(0, -1)) >= 0) return Number(token.value.slice(0, -1)) === 0 ? "0" : "positive";
    if (token.type === tokenTypes.Dimension) {
      // Tokenization established a dimension; decode its unit, including CSS escapes.
      const dimension = /^([+-]?(?:\d*\.\d+|\d+\.?\d*)(?:e[+-]?\d+)?)([\s\S]+)$/i.exec(token.value);
      if (dimension && Number(dimension[1]) >= 0) {
        const unit = ident.decode(dimension[2]!).toLowerCase();
        if (LENGTHS.has(unit)) return Number(dimension[1]) === 0 ? "0" : "positive";
        if (validLengthDimension(dimension[1]!, unit)) return property === "width" ? "unknown" : Number(dimension[1]) === 0 ? "0" : "positive";
      }
    }
  }
}

function setInlineValue(values: Style, property: string, value: string, important: boolean): void {
  if (!values.get(property)?.important || important) values.set(property, { value, important });
}

function inlineStyle(source: string): Inline {
  const values: Style = new Map();
  let uncertainBox = false;
  // Values stay Raw: arbitrary nested functions must never recurse through a CSS value parser.
  const ast = parseCss(source, { context: "declarationList", parseValue: false });
  if (ast.type !== "DeclarationList") return { values, uncertainBox: true };
  ast.children.forEach((node) => {
    if (node.type !== "Declaration" || node.value.type !== "Raw") return;
    if (typeof node.important === "string" && ident.decode(node.important).toLowerCase() !== "important") return;
    const important = node.important !== false;
    const property = ident.decode(node.property).toLowerCase();
    if (!PROPERTIES.has(property)) { uncertainBox = true; return; }
    const value = scalar(property, node.value.value);
    if (value === undefined) return;
    if (property === "overflow") {
      const space = value.indexOf(" ");
      setInlineValue(values, "overflow-x", space < 0 ? value : value.slice(0, space), important);
      setInlineValue(values, "overflow-y", space < 0 ? value : value.slice(space + 1), important);
    } else setInlineValue(values, property, value, important);
  });
  return { values, uncertainBox };
}

function verticalOverflow(style: Style): string {
  const x = style.get("overflow-x")?.value ?? "visible";
  const y = style.get("overflow-y")?.value ?? "visible";
  if (x === "visible" || x === "clip") return y;
  return y === "visible" ? "auto" : y === "clip" ? "hidden" : y;
}

// Only these two reader-retained values affect this helper's supported inline policy.
function relevantAttributes(attributes: Html.Element["attrs"]): Map<string, string> {
  const retained = new Map<string, string>();
  for (const { name, value } of attributes) {
    if (name !== "style" && name !== "hidden") continue;
    const normalized = value.trim();
    // Pinned public sanitize/isValidAttribute behavior; this checks values, never HTML syntax.
    if (/(?:--!?|\])>|<\/(?:style|script|title|xmp|textarea|noscript|iframe|noembed|noframes)/i.test(normalized)) continue;
    if (name === "hidden" && normalized) {
      // oxlint-disable-next-line no-control-regex -- Reader URI validation ignores controls without changing the retained value.
      const uriProbe = normalized.replace(/[\u0000-\u0020\u00a0\u1680\u180e\u2000-\u2029\u205f\u3000]/g, "");
      if (!/^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix):|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i.test(uriProbe)) continue;
    }
    retained.set(name, normalized);
  }
  return retained;
}

// plan 322: `line`, a block boundary passed through this separator; `quoted`, text inside a blockquote; `pre`, text whose
// line breaks show
type Fragment = { value: string; kind: "text" | "gap" | "space" | "break"; line?: boolean; quoted?: boolean; pre?: boolean; previous?: Fragment; next?: Fragment };
type TextBuffer = { first?: Fragment; last?: Fragment };

function appendText(buffer: TextBuffer, value: string, kind: Fragment["kind"], quoted = false, pre = false): void {
  if (!value) return;
  const last = buffer.last;
  if (kind !== "text" && last && last.kind !== "text") {
    if (kind === "gap" || last.kind === "gap") last.kind = "gap";
    else if (kind === "break") last.kind = "break";
    if (kind === "break") last.line = true;
    return;
  }
  const fragment: Fragment = { value, kind, previous: last, ...(kind === "break" && { line: true }), ...(quoted && { quoted }), ...(pre && { pre }) };
  if (last) last.next = fragment;
  else buffer.first = fragment;
  buffer.last = fragment;
}

function trimAtomicEdge(buffer: TextBuffer, leading: boolean, zeroWidth: boolean): void {
  const edge = leading ? "first" : "last";
  const opposite = leading ? "last" : "first";
  let fragment = buffer[edge];
  while (fragment && (fragment.kind !== "gap" || zeroWidth)) {
    if (fragment.kind === "text") {
      let start = 0, end = fragment.value.length;
      const collapsible = (code: number) => code === 9 || code === 10 || code === 12 || code === 13 || code === 32;
      if (leading) while (start < end && collapsible(fragment.value.charCodeAt(start))) start++;
      else while (end > start && collapsible(fragment.value.charCodeAt(end - 1))) end--;
      if (start < end) { fragment.value = fragment.value.slice(start, end); return; }
    }
    fragment = leading ? fragment.next : fragment.previous;
    buffer[edge] = fragment;
    if (fragment) fragment[leading ? "previous" : "next"] = undefined;
    else buffer[opposite] = undefined;
  }
}

function spliceText(parent: TextBuffer, child: TextBuffer): void {
  if (!child.first) return;
  if (parent.last) { parent.last.next = child.first; child.first.previous = parent.last; }
  else parent.first = child.first;
  parent.last = child.last;
}

let ready: Promise<void> | undefined;

/**
 * Local inline visibility, not computed layout. See plan36 for supported CSS and renderer limits. One line by default;
 * `lines` gives a line per block, `> ` before a line inside a blockquote: the shape of a plain part (plan 322).
 */
export async function htmlToText(html: string, o: { lines?: boolean } = {}): Promise<string> {
  // First-use parser initialization and the first parse/store must not share a backend slice.
  ready ??= new Promise<void>((resolve) => setTimeout(resolve, 0));
  await ready;
  const document = parse(html, { scriptingEnabled: false });
  const output: TextBuffer = {};
  const stack: { children: Html.ChildNode[]; index: number; quoted: boolean; pre: boolean; invisible: boolean; suppressed: boolean; block: boolean; capture: boolean; occupied: boolean; visible: boolean; atomic: boolean; zeroWidth: boolean; buffer: TextBuffer }[] = [{ children: document.childNodes, index: 0, quoted: false, pre: false, invisible: false, suppressed: false, block: false, capture: false, occupied: false, visible: false, atomic: false, zeroWidth: false, buffer: output }];
  while (stack.length) {
    const frame = stack[stack.length - 1]!;
    const node = frame.children[frame.index++];
    if (!node) {
      if (frame.block && !frame.capture) appendText(frame.buffer, " ", "break");
      stack.pop();
      const parent = stack[stack.length - 1];
      if (parent) {
        const occupied = frame.occupied && !(frame.atomic && frame.zeroWidth);
        if (frame.atomic && !frame.capture) {
          if (frame.visible) {
            trimAtomicEdge(frame.buffer, true, frame.zeroWidth);
            trimAtomicEdge(frame.buffer, false, frame.zeroWidth);
            spliceText(parent.buffer, frame.buffer);
          } else if (occupied && !parent.capture) appendText(parent.buffer, " ", "gap");
        } else if (frame.atomic && occupied && !parent.capture) appendText(parent.buffer, " ", "gap");
        parent.occupied ||= occupied;
        parent.visible ||= frame.visible;
      }
      continue;
    }
    if (node.nodeName === "#text") {
      const value = (node as Html.TextNode).value;
      const occupied = /[^\t\n\f\r ]/.test(value);
      frame.occupied ||= occupied;
      if (!frame.capture) {
        if (!frame.invisible && !frame.suppressed) {
          appendText(frame.buffer, value, "text", frame.quoted, frame.pre);
          frame.visible ||= occupied;
        } else appendText(frame.buffer, " ", occupied ? "gap" : "space");
      }
      continue;
    }
    if (!("tagName" in node)) continue;
    if (node.namespaceURI !== "http://www.w3.org/1999/xhtml" || DROP_CONTENT.has(node.tagName)) continue;
    if (!RETAINED.has(node.tagName)) {
      if (node.childNodes.length) stack.push({ ...frame, children: node.childNodes, index: 0, block: false, occupied: false, visible: false, atomic: false, zeroWidth: false });
      continue;
    }
    const attrs = relevantAttributes(node.attrs);
    const source = attrs.get("style");
    const inline = source ? inlineStyle(source) : EMPTY_STYLE;
    const style = inline.values;
    const authoredDisplay = style.get("display")?.value;
    const specifiedDisplay = authoredDisplay ?? DEFAULT_DISPLAY.get(node.tagName) ?? (DEFAULT_BLOCKS.has(node.tagName) ? "block" : "inline");
    const display = node.tagName === "legend" ? LEGEND_DISPLAY.get(specifiedDisplay) ?? specifiedDisplay : specifiedDisplay;
    const hidden = attrs.get("hidden")?.trim().toLowerCase();
    const overflow = verticalOverflow(style);
    if (display === "none" || display === "table-column" || display === "table-column-group" || (attrs.has("hidden") && hidden !== "until-found" && !authoredDisplay)) continue;
    const suppressed = frame.suppressed || hidden === "until-found" || (display !== "contents" && style.get("opacity")?.value === "0") || (HEIGHT_BOXES.has(display) && style.get("max-height")?.value === "0" && overflow !== "visible");
    const visibility = style.get("visibility")?.value;
    const invisible = visibility === "hidden" || visibility === "collapse" || (visibility !== "visible" && visibility !== "initial" && frame.invisible);
    const atomic = ATOMIC_INLINE.has(display);
    const width = style.get("width")?.value;
    const zeroWidth = display === "inline-block" && (node.tagName === "span" || node.tagName === "div") && width === "0" && !inline.uncertainBox;
    const boxOccupied = display !== "contents" && (inline.uncertainBox || (display !== "inline" && (width === "positive" || width === "unknown" || (atomic && width === "0" && !zeroWidth))));
    const capture = frame.capture || (suppressed && atomic);
    if (capture && zeroWidth) continue;
    if (capture && boxOccupied) {
      frame.occupied = true;
      if (!frame.capture) appendText(frame.buffer, " ", "gap");
      continue;
    }
    const buffer: TextBuffer = atomic && !capture ? {} : frame.buffer;
    const block = node.tagName === "br" || !INLINE_DISPLAYS.has(display);
    const quoted = frame.quoted || node.tagName === "blockquote";
    const pre = frame.pre || node.tagName === "pre";
    if (block && !capture) appendText(buffer, " ", "break");
    // Only a local atomic owns its text buffer; ancestry never suppresses internal separators.
    stack.push({ children: node.childNodes, index: 0, quoted, pre, invisible, suppressed, block, capture, occupied: boxOccupied, visible: false, atomic, zeroWidth, buffer });
  }
  if (o.lines) {
    // a line is quoted only when all its text is: one with any of the sender's own words is theirs
    const lines: { text: string; quoted: boolean }[] = [];
    let line: string[] = [], quoted = true;
    const end = () => {
      const text = line.join("").replace(/[\t\n\f\r \u00a0]+/g, " ").trim();
      if (text) lines.push({ text, quoted });
      line = []; quoted = true;
    };
    // the same whitespace `trim` drops: text that serializes to nothing can't make a line the sender's
    const add = (value: string, own: boolean) => { line.push(value); if (own && /\S/.test(value)) quoted = false; };
    for (let fragment = output.first; fragment; fragment = fragment.next) {
      if (fragment.line) { end(); continue; }
      const own = fragment.kind === "text" && !fragment.quoted;
      if (fragment.pre) fragment.value.split(/\r\n|\r|\n/).forEach((piece, i) => { if (i) end(); add(piece, own); });
      else add(fragment.value, own);
    }
    end();
    // a forward's introduction: the quote under it is the forward, kept as a plain part's forward is (the reader's rule)
    for (let i = 0; i < lines.length; i++) if (!lines[i]!.quoted && FORWARDED.test(lines[i]!.text)) for (let j = i + 1; lines[j]?.quoted; j++) lines[j]!.quoted = false;
    return lines.map((l) => (l.quoted ? `> ${l.text}` : l.text)).join("\n");
  }
  const text: string[] = [];
  for (let fragment = output.first; fragment; fragment = fragment.next) text.push(fragment.value);
  return text.join("").replace(/[\t\n\f\r \u00a0]+/g, " ").trim();
}

/**
 * Plan 322: the plain part loses when it leaves out this many of the words the HTML shows (tokens as search folds
 * them). Measured on 5,000 real messages: no reply between people leaves out even one; fewer than 3 is mostly a
 * logo's or a button's label.
 */
const MISSING_MIN = 3;
/**
 * HTML past this many units isn't compared: the plain part stands, as before plan 322. The parse is the cost, and
 * deep nesting makes it grow with the square of the size (the worst case at this bound is in the perf gate).
 */
export const COMPARED_HTML_MAX = 1 << 18;

/** Units of plain text folded at a time: a long part is read only as far as the choice needs. */
const PLAIN_SEGMENT = 1 << 16;
const separator = (code: number) => code === 9 || code === 10 || code === 12 || code === 13 || code === 32;

/**
 * The plain part's words as `iterateBodyTokens` gives them, folded a segment at a time (it folds its whole argument
 * before the first word). Segments end at ASCII whitespace, which no word, fold or recomposition crosses.
 */
export function* plainTokens(text: string, size = PLAIN_SEGMENT): Generator<string> {
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + size);
    if (end < text.length) {
      let at = end - 1;
      while (at > start && !separator(text.charCodeAt(at))) at--;
      // one word longer than a segment: it ends at the next separator
      if (at > start) end = at + 1;
      else while (end < text.length && !separator(text.charCodeAt(end - 1))) end++;
    }
    yield* iterateBodyTokens(text.slice(start, end));
    start = end;
  }
}

/** Any of Outlook's conditional-comment markers: the cheap test before the walk. */
const CONDITIONAL_HINT = /<!(?:--)?\[(?:if\s|endif\])/i;
/**
 * One marker: `<!--[if …]>` opens a block only Outlook renders, unless `<!-->` or `<!-- -->` follows (`revealed`: a
 * block for everyone else); `<![endif]-->` closes an Outlook-only block; `<!--<![endif]-->` a revealed one; and the
 * bare `<![if …]>` / `<![endif]>`. A condition is short and on one line. The longer closer is listed first.
 */
const CONDITIONAL_MARKER = /(?<open><!--\[if\s[^\]\n]{0,200}\](?<revealed>><!--(?:[ \t]*--)?)?>)|<!--<!\[endif\]-->|(?<close><!\[endif\]-->)|<!\[if\s[^\]\n]{0,200}\]>|<!\[endif\]>/gi;

/**
 * Plan 327: a plain part made from an HTML template (Google's account mail, Amazon's) can carry Outlook's conditional
 * comments as text, and they'd lead the snippet a list row and a notification show. Every marker goes; a block only
 * Outlook renders (`<!--[if mso]>…<![endif]-->`: its VML button, its layout table) goes whole, nested ones matched as
 * a stack; an opener with no closer loses only itself. One pass over the markers, the kept text joined once.
 */
export function withoutConditionalComments(text: string): string {
  if (!CONDITIONAL_HINT.test(text)) return text;
  const cuts: [number, number][] = [];
  const open: number[] = [];
  CONDITIONAL_MARKER.lastIndex = 0;
  for (let m; (m = CONDITIONAL_MARKER.exec(text)); ) {
    const end = m.index + m[0].length;
    cuts.push([m.index, end]);
    if (m.groups!.open && !m.groups!.revealed) open.push(m.index);
    else if (m.groups!.close) {
      const start = open.pop();
      if (start !== undefined) cuts.push([start, end]);
    }
  }
  cuts.sort((a, b) => a[0] - b[0]);
  const kept: string[] = [];
  let at = 0;
  for (const [start, end] of cuts) {
    if (start > at) kept.push(text.slice(at, start));
    at = Math.max(at, end);
  }
  kept.push(text.slice(at));
  return kept.join("");
}

/**
 * A message's text, which everything but the reader uses (search, filters, AI, agents). The plain part, as sent, when
 * it carries what the HTML shows; when it leaves out part of it (Cal.com's plain part has no date), the HTML's visible
 * text in lines (plan 322). No plain part: the HTML's text as plan 36 has it. Either way without Outlook's
 * conditional comments, which a plain part can carry as text (plan 327).
 */
export async function messageText(source: string | undefined, html: string | undefined): Promise<string | null> {
  if (source === undefined) return html ? htmlToText(html) : null;
  const plain = withoutConditionalComments(source);
  // a plain part that was only Outlook's markup has nothing to say: read the HTML as if it had none
  if (html && plain !== source && !/\S/.test(plain)) return htmlToText(html);
  if (!html || html.length > COMPARED_HTML_MAX) return plain;
  const shown = await htmlToText(html, { lines: true });
  // what's held is the HTML's words (bounded above), never the plain part's: it is crossed off them as it's read
  const missing = new Map<string, number>();
  let left = 0;
  for (const word of iterateBodyTokens(shown)) { missing.set(word, (missing.get(word) ?? 0) + 1); left++; }
  if (left < MISSING_MIN) return plain;
  for (const word of plainTokens(plain)) {
    const count = missing.get(word);
    if (count === undefined) continue;
    missing.delete(word);
    if ((left -= count) < MISSING_MIN) return plain;
  }
  return shown;
}
