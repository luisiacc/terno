/**
 * Plan 315: a mail's own stylesheet, applied as Apple Mail and Gmail apply it.
 *
 * Its layout (sizes, spacing, display, fonts, its phone layout's width queries) stays a sheet, as the sender wrote it,
 * scoped to the mail's wrapper: the engine does the cascade. The sheet is handed back as text for the document's head,
 * never left inside the mail, so nothing that walks the mail's text (search marks, quote folding, the full view's
 * sections, the dark conversion) ever meets CSS. Its paint (colors, backgrounds, shadows, pictures) is written onto the
 * elements it reaches as style attributes, in the cascade's order (importance, specificity, then order; the element's own
 * style outranks a rule unless the rule is `!important`), because the reader reads paint from style attributes only:
 * plan 158's design check, plan 295's dark conversion, the theme's override and the consent for remote pictures. Paint
 * that depends on the frame's width, a state or a pseudo-element can't be written down and is left out, as are states'
 * rules, print, height and color-scheme queries, and what the frame's CSP refuses anyway (fonts, imports).
 * What `<body>` carries (its attributes, its style, rules for it or `<html>`) goes on a wrapper, `MAIL_BODY_ATTR`.
 */

export const MAIL_BODY_ATTR = "data-terno-body";

/** Interaction states: no rule of theirs applies (a hover can't move the layout under the pointer). */
const STATES = /:(?:hover|focus|focus-within|focus-visible|active|visited|target|-webkit-|-moz-|-ms-)/i;
/** Pseudo-elements: their layout is kept, their paint can't be written on an element. */
const PSEUDO = /::|:(?:before|after|first-line|first-letter)\b/i;
/** A width query: its rules' paint can't be written down ahead of the frame's width. */
const SIZED = /\b(?:min-|max-)?(?:device-)?width\b/i;
/**
 * Queries that never apply in the reader: paper, the system's color scheme (the theme decides), and the frame's height
 * (it is the mail's own height: a layout that changes with it would resize the frame forever).
 */
const NEVER = /\bprint\b|prefers-color-scheme|prefers-reduced|-webkit-min-device-pixel-ratio|x-apple|\bspeech\b|height|aspect-ratio|orientation/i;
/** Paint: what the reader's own rules read and override (plan 158, plan 295). */
const PAINT = /color|background|shadow|^fill$|^stroke$|^filter$|^mask|^border-image/i;
/** A value that fetches (a picture by URL or by image-set): written on an element, where the consent for remote content sees it. */
const FETCHES = /url\(|image-set\(|image\(/i;
/** Layout the reader looks for in a mail (positioned and cropped boxes, its measure): the rules setting it are named. */
const WATCHED = /^(?:position|overflow|overflow-x|overflow-y|overflow-block|overflow-inline|all)$/;
/** `<body>`'s attributes that a rule can select it by: the wrapper keeps them. */
const BODY_ATTRS = ["class", "id", "dir", "lang"];

type Decl = [property: string, value: string, important: boolean];
interface Painted { selector: string; specificity: number; order: number; decls: Decl[] }

export interface MailStyles {
  /** The mail's layout, scoped to its wrapper, for the document's head ("" without a sheet). */
  css: string;
  /** A selector list of the elements the sheet positions or crops ("" for none). */
  watched: string;
}

/**
 * Applies the mail's `<style>` elements inside `root` (the sanitized body) and removes them: `root` gets the wrapper as
 * its only child. `scope` tells this mail's wrapper from another's in one document (print's conversation); without
 * `widths`, width queries are left out (print: its preview and its paper must lay the mail out alike).
 */
export function applyMailStyles(root: HTMLElement, scope = "", { widths = true }: { widths?: boolean } = {}): MailStyles & { painted: boolean } {
  const doc = root.ownerDocument;
  const wrapper = doc.createElement("div");
  wrapper.setAttribute(MAIL_BODY_ATTR, scope);
  const own = `[${MAIL_BODY_ATTR}="${scope}"]`;
  const inside = `:where(${own}) `;
  // a leading html/body/:root is the wrapper, weighing what it weighed (Codex review: `html body .x` outranks `body .x`)
  const scoped = (selector: string) => {
    const head = selector.match(/^(?:html\s*>?\s*body|html|body|:root)(?=$|[\s>+~.#:[])/i);
    if (!head) return inside + selector;
    const as = /^:root$/i.test(head[0]) ? `${own}:where(div)` : /body/i.test(head[0]) && /html/i.test(head[0]) ? `div:where(${own}):is(div)` : `div:where(${own})`;
    return as + selector.slice(head[0].length);
  };
  const painted: Painted[] = [];
  const kept: string[] = [];
  const watched: string[] = [];
  const visit = (rules: CSSRuleList, media: string | null, sized: boolean) => {
    for (const rule of rules) {
      if ("media" in rule && "cssRules" in rule) {
        const m = (rule as CSSMediaRule).media.mediaText;
        if (NEVER.test(m) || (!widths && SIZED.test(m))) continue;
        visit((rule as CSSMediaRule).cssRules, media ? `${media} and ${m}` : m, sized || SIZED.test(m));
      } else if ("selectorText" in rule) {
        const style = (rule as CSSStyleRule).style;
        const layout: Decl[] = [], paint: Decl[] = [];
        for (let i = 0; i < style.length; i++) {
          const p = style[i]!;
          const v = style.getPropertyValue(p);
          if (v) (PAINT.test(p) || FETCHES.test(v) ? paint : layout).push([p, v, style.getPropertyPriority(p) === "important"]);
        }
        for (const selector of splitSelectors((rule as CSSStyleRule).selectorText)) {
          if (STATES.test(selector)) continue;
          if (layout.length) {
            const body = `${scoped(selector)}{${layout.map(([p, v, imp]) => `${p}:${v}${imp ? "!important" : ""}`).join(";")}}`;
            kept.push(media ? `@media ${media}{${body}}` : body);
            if (!PSEUDO.test(selector) && layout.some(([p]) => WATCHED.test(p))) watched.push(scoped(selector));
          }
          if (paint.length && !sized && !PSEUDO.test(selector)) painted.push({ selector, specificity: specificity(selector), order: painted.length, decls: paint });
        }
      }
    }
  };
  for (const style of root.querySelectorAll("style")) {
    // (a sheet's own media attribute is a query like any other: Codex review)
    const media = style.getAttribute("media")?.trim() || null;
    const rules = media && (NEVER.test(media) || (!widths && SIZED.test(media))) ? null : parseSheet(style.textContent ?? "");
    if (rules) visit(rules, media && !/^(?:all|screen)$/i.test(media) ? media : null, !!media && SIZED.test(media));
    style.remove();
  }
  // <body>'s style is the wrapper's own, with what a rule can select it by; its color attributes are hints under any rule
  for (const name of ["style", ...BODY_ATTRS]) {
    const value = root.getAttribute(name);
    if (value) wrapper.setAttribute(name, value);
  }
  const paintedRules = paintOnto(root, wrapper, painted);
  const hint = (value: string | null) => (value && /^[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(value) ? `#${value}` : value);
  const bg = hint(root.getAttribute("bgcolor")), ink = hint(root.getAttribute("text")), picture = root.getAttribute("background");
  if (bg && !wrapper.style.backgroundColor) wrapper.style.backgroundColor = bg;
  if (ink && !wrapper.style.color) wrapper.style.color = ink;
  if (picture && !wrapper.style.backgroundImage) wrapper.style.backgroundImage = `url("${picture.replace(/["\\\n]/g, "")}")`;
  wrapper.append(...root.childNodes);
  root.append(wrapper);
  // (a sheet's text is never markup: "</style>" in a value can't end the element it goes in)
  return { css: kept.join("\n").replace(/</g, "\\3c "), watched: watched.join(","), painted: paintedRules || Boolean(bg || ink || picture) };
}

interface DomTokenIndex {
  tags: Set<string>;
  classes: Set<string>;
  ids: Set<string>;
}

/** Collects lowercase tag, class and id tokens present in `root` (and its html/head/body context) in one pass. */
function indexDomTokens(root: HTMLElement): DomTokenIndex {
  const tags = new Set<string>(["html", "head", "body", root.localName.toLowerCase()]);
  const classes = new Set<string>();
  const ids = new Set<string>();
  const addAttrs = (el: Element | null) => {
    if (!el) return;
    const cls = el.getAttribute("class");
    if (cls) {
      let start = -1;
      for (let i = 0; i <= cls.length; i++) {
        const ch = i < cls.length ? cls.charCodeAt(i) : 32;
        if (ch <= 32) {
          if (start >= 0) { classes.add(cls.slice(start, i).toLowerCase()); start = -1; }
        } else if (start < 0) start = i;
      }
    }
    const id = el.getAttribute("id");
    if (id) ids.add(id.toLowerCase());
  };
  addAttrs(root);
  addAttrs(root.ownerDocument.documentElement);
  addAttrs(root.ownerDocument.head);
  for (let sib = root.previousElementSibling; sib; sib = sib.previousElementSibling) {
    tags.add(sib.localName.toLowerCase());
    addAttrs(sib);
  }
  const all = root.getElementsByTagName("*");
  for (let i = 0; i < all.length; i++) {
    const el = all[i]!;
    tags.add(el.localName.toLowerCase());
    addAttrs(el);
  }
  return { tags, classes, ids };
}

const IDENT_CHAR = (c: number) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 45 || c === 95 || c >= 128;

/**
 * Conservative O(|selector|) check: false only when a top-level required `.class`, `#id`, or element tag
 * (outside `:not()`/`:is()`/`:where()`/`:has()` parentheses and `[...]` attributes, with no CSS escapes)
 * does not exist anywhere in the document. Never produces a false negative.
 */
function selectorMayMatch(selector: string, index: DomTokenIndex): boolean {
  if (selector.includes("\\")) return true;
  let parens = 0, brackets = 0, quote = "";
  const n = selector.length;
  for (let i = 0; i < n; i++) {
    const ch = selector[i]!;
    if (quote) { if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === "(") { parens++; continue; }
    if (ch === ")") { if (parens > 0) parens--; continue; }
    if (ch === "[") { brackets++; continue; }
    if (ch === "]") { if (brackets > 0) brackets--; continue; }
    if (parens > 0 || brackets > 0) continue;
    if (ch === "." || ch === "#") {
      let j = i + 1;
      while (j < n && IDENT_CHAR(selector.charCodeAt(j))) j++;
      if (j > i + 1) {
        const token = selector.slice(i + 1, j).toLowerCase();
        if (ch === "." ? !index.classes.has(token) : !index.ids.has(token)) return false;
        i = j - 1;
      }
      continue;
    }
    // Simple type selector at start or after a combinator (not pseudo-class `:` or namespace `|`)
    const code = selector.charCodeAt(i);
    if ((code >= 97 && code <= 122) || (code >= 65 && code <= 90)) {
      const prev = i === 0 ? " " : selector[i - 1]!;
      if (prev === " " || prev === "\t" || prev === "\n" || prev === "\r" || prev === ">" || prev === "+" || prev === "~") {
        let j = i + 1;
        while (j < n && IDENT_CHAR(selector.charCodeAt(j))) j++;
        // Namespace prefix (`svg|a`) or invalid/functional token: stay conservative
        if (selector[j] !== "|") {
          const tag = selector.slice(i, j).toLowerCase();
          if (!index.tags.has(tag)) return false;
        }
        i = j - 1;
      }
    }
  }
  return true;
}

/** Max total element references retained across repeated-selector matches in one `paintOnto` call (Codex #7). */
const MAX_CACHED_REFS = 50_000;

/**
 * The cascade's paint on every element a rule reaches. Rules in their cascade order once (specificity, then order), each
 * declaration replacing what came before it per property, so an element costs its own declarations, never a sort; the
 * element's own normal style sits between the rules' normal and important declarations.
 */
function paintOnto(root: HTMLElement, wrapper: HTMLElement, painted: Painted[]): boolean {
  if (painted.length === 0) return false;
  const index = indexDomTokens(root);
  const live: Painted[] = [];
  const counts = new Map<string, number>();
  for (const rule of painted) {
    if (!selectorMayMatch(rule.selector, index)) continue;
    live.push(rule);
    counts.set(rule.selector, (counts.get(rule.selector) ?? 0) + 1);
  }
  if (live.length === 0) return false;
  live.sort((a, b) => a.specificity - b.specificity || a.order - b.order);
  const won = new Map<Element, Map<string, [value: string, important: boolean]>>();
  const selectorCache = new Map<string, Element[]>();
  let cachedRefs = 0;
  for (const { selector, decls } of live) {
    let matched = selectorCache.get(selector);
    if (!matched) {
      try {
        matched = [...root.querySelectorAll(selector)];
        if (root.matches(selector) || root.ownerDocument.documentElement.matches(selector)) matched.push(wrapper);
      } catch {
        continue; // a selector this engine doesn't know: no element has it
      }
      if ((counts.get(selector) ?? 0) > 1 && cachedRefs + matched.length <= MAX_CACHED_REFS) {
        selectorCache.set(selector, matched);
        cachedRefs += matched.length;
      }
    }
    for (const el of matched) {
      let props = won.get(el);
      if (!props) won.set(el, (props = new Map()));
      for (const [p, v, important] of decls) if (important || !props.get(p)?.[1]) props.set(p, [v, important]);
    }
  }
  for (const [el, props] of won) {
    const own = (el as HTMLElement).style;
    // (written without priority: the frame's own !important rules, a simple mail's theme, still outrank the mail's sheet)
    for (const [p, [v, important]] of props) if (own.getPropertyPriority(p) !== "important" && (important || !own.getPropertyValue(p))) own.setProperty(p, v);
  }
  return won.size > 0;
}

/** A rule's selector list, split at its top-level commas. */
export function splitSelectors(text: string): string[] {
  const out: string[] = [];
  let depth = 0, quote = "", start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === "," && depth === 0) { out.push(text.slice(start, i).trim()); start = i + 1; }
  }
  out.push(text.slice(start).trim());
  return out.filter(Boolean);
}

/**
 * Specificity as one number (ids, then classes, attributes and pseudo-classes, then types), each column capped at 255.
 * `:is()`, `:not()` and `:has()` count their most specific argument; `:where()` counts nothing.
 */
export function specificity(selector: string): number {
  let ids = 0, classes = 0, types = 0;
  let s = selector.replace(/"(?:\\.|[^"])*"|'(?:\\.|[^'])*'/g, "");
  for (let m = s.match(/:(is|not|has|matches|where)\(/i); m; m = s.match(/:(is|not|has|matches|where)\(/i)) {
    const open = m.index! + m[0].length;
    let depth = 1, end = open;
    while (end < s.length && depth) { if (s[end] === "(") depth++; else if (s[end] === ")") depth--; end++; }
    if (m[1]!.toLowerCase() !== "where") {
      const widest = Math.max(0, ...splitSelectors(s.slice(open, end - 1)).map(specificity));
      ids += widest >> 16; classes += (widest >> 8) & 255; types += widest & 255;
    }
    s = `${s.slice(0, m.index)} ${s.slice(end)}`;
  }
  s = s.replace(/\[[^\]]*\]/g, () => { classes++; return " "; });
  ids += (s.match(/#[\w-]+/g) ?? []).length;
  classes += (s.match(/(?<!:):[\w-]+/g) ?? []).length + (s.match(/\.[\w-]+/g) ?? []).length;
  types += (s.match(/::[\w-]+/g) ?? []).length;
  types += (s.replace(/#[\w-]+|\.[\w-]+|::?[\w-]+/g, " ").match(/(?:^|[\s>+~(])[a-z][\w-]*/gi) ?? []).length;
  const cap = (n: number) => Math.min(n, 255);
  return cap(ids) * 65536 + cap(classes) * 256 + cap(types);
}

/**
 * The rules in a mail's sheet, read by the engine itself (a sanitized mail lives in an inert document, which parses no
 * sheets in some engines): a constructed sheet, else one in the page for as long as it takes to read it.
 */
function parseSheet(css: string): CSSRuleList | null {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    return sheet.cssRules;
  } catch {
    const el = document.createElement("style");
    el.textContent = css;
    // (media="not all": never applies to the page, even for the moment it's in it)
    el.media = "not all";
    document.head.append(el);
    const rules = el.sheet?.cssRules ?? null;
    el.remove();
    return rules;
  }
}
