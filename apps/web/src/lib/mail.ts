/** Rules for rendering HTML mail, kept apart from the component (the CSP and remote checks are tested in Node, the color check in the browser). */
import { exposeForTests } from "~/lib/render-probe";

/**
 * Remote images load only once the user opts in (tracking pixels included);
 * remote CSS and fonts never (plan 37: images are what "Load content" and the
 * setting promise, in either mode).
 */
export function csp(allowRemote: boolean): string {
  const remote = allowRemote ? " https: http:" : "";
  return `default-src 'none'; img-src data: cid:${remote}; style-src 'unsafe-inline'; font-src data:; media-src 'none'; frame-src 'none'; form-action 'none'`;
}

/** Attributes that fetch an image (an <a>/<area> href only navigates). */
const IMAGE_ATTRS = new Set(["src", "background", "poster", "lowsrc", "dynsrc", "href", "xlink:href"]);

/**
 * Every `url(…)` in CSS text as the browser reads it: a quoted one runs to its closing quote (parentheses and all), an
 * unquoted one to its `)`. `replace` gets each URL and says what stands in for the whole `url(…)` (null: it stays).
 */
export function cssUrls(css: string, replace?: (url: string) => string | null): { urls: string[]; css: string } {
  const urls: string[] = [];
  let out = "", from = 0;
  for (let at = nextUrl(css, 0); at >= 0; at = nextUrl(css, from)) {
    let i = at + 4;
    while (/\s/.test(css[i] ?? "")) i++;
    let url = "";
    const q = css[i];
    if (q === '"' || q === "'") {
      for (i++; i < css.length && css[i] !== q; i++) {
        if (css[i] === "\\") { const [ch, next] = unescapeAt(css, i); url += ch; i = next - 1; } else url += css[i];
      }
      i++;
      while (i < css.length && css[i] !== ")") i++;
    } else {
      for (; i < css.length && css[i] !== ")"; i++) {
        if (css[i] === "\\") { const [ch, next] = unescapeAt(css, i); url += ch; i = next - 1; } else url += css[i];
      }
    }
    const end = Math.min(i + 1, css.length);
    urls.push(url.trim());
    const instead = replace?.(url.trim()) ?? null;
    out += css.slice(from, at) + (instead ?? css.slice(at, end));
    from = end;
  }
  return { urls, css: out + css.slice(from) };
}
/** A CSS escape at `at` (a backslash): its character, and where the text goes on ("\\68 " is "h", as the browser reads it). */
function unescapeAt(css: string, at: number): [string, number] {
  const hex = /^[0-9a-f]{1,6}/i.exec(css.slice(at + 1, at + 7));
  if (!hex) return [css[at + 1] ?? "", at + 2];
  const code = Number.parseInt(hex[0], 16);
  let next = at + 1 + hex[0].length;
  if (/\s/.test(css[next] ?? "")) next++;
  return [code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd", next];
}
const URL_START = /url\(/gi;
const nextUrl = (css: string, from: number) => {
  URL_START.lastIndex = from;
  return URL_START.exec(css)?.index ?? -1;
};

export const REMOTE_HINT = /https?:|\/\/|&#|&[a-z]+;/i;

/** DOM-direct remote content check on an already-parsed mail body (plan 360: avoids re-parsing). */
export function hasRemoteContentDom(body: HTMLElement, protocolRelative = false): boolean {
  const remote = protocolRelative ? /^\s*(?:https?:)?\/\//i : /^\s*https?:/i;
  const elements = body.getElementsByTagName("*");
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i]!;
    const link = el.localName === "a" || el.localName === "area";
    const attrs = el.attributes;
    for (let j = 0; j < attrs.length; j++) {
      const { name, value } = attrs[j]!;
      const n = name.toLowerCase();
      if (IMAGE_ATTRS.has(n) && !(link && n.endsWith("href")) && remote.test(value)) return true;
      if (/url\(/i.test(value) && cssUrls(value).urls.some((url) => remote.test(url))) return true;
      // (image-set() takes a picture's address as a plain string too: Codex review)
      if (/image-set\(/i.test(value)) for (const set of value.matchAll(/image-set\(([^)]*)\)/gi)) for (const q of set[1]!.matchAll(/(["'])(.*?)\1/g)) if (remote.test(q[2]!)) return true;
    }
  }
  return false;
}

/**
 * Would the mail load something from the web once allowed (so the reader
 * offers "Load content")? Parsed, so entities and quoting are read as the
 * browser reads them, and linear in the mail's size (Codex code review: a
 * regex over raw markup missed `&#104;ttps:` and could go quadratic).
 * `//host/…` counts where it reaches the web: in the browser; the desktop
 * resolves it to app://, which never leaves the Mac.
 */
export function hasRemoteContent(html: string, protocolRelative = false): boolean {
  // most mail names no URL at all: no parse
  if (!REMOTE_HINT.test(html)) return false;
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}</body>`, "text/html");
  return hasRemoteContentDom(doc.body, protocolRelative);
}

/** Neutral named colors, as a grey level (0 to 255). Any other name is a color of its own. */
const GREYS: Record<string, number> = { black: 0, dimgray: 105, dimgrey: 105, gray: 128, grey: 128, darkgray: 169, darkgrey: 169, silver: 192, lightgray: 211, lightgrey: 211, gainsboro: 220, whitesmoke: 245, white: 255 };

/**
 * A color as the mail wrote it ("#888", "rgb(17, 17, 17)", "white", a legacy attribute's "888"): none (transparent, a
 * keyword that names no color), a grey and how light it is (0 to 1), or a hue of its own.
 */
export function greyOf(value: string): { kind: "none" } | { kind: "grey"; light: number } | { kind: "hue" } {
  const v = value.trim().toLowerCase();
  if (!v || v === "transparent" || v === "inherit" || v === "initial" || v === "unset" || v === "currentcolor" || v === "none") return { kind: "none" };
  let rgb: number[] | null = null;
  let alpha = 1;
  const fn = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(v);
  const hex = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(v);
  if (fn) {
    rgb = [fn[1], fn[2], fn[3]].map(Number);
    if (fn[4]) alpha = fn[4].endsWith("%") ? parseFloat(fn[4]) / 100 : Number(fn[4]);
  } else if (hex) {
    const h = hex[1]!.length <= 4 ? [...hex[1]!].map((c) => c + c).join("") : hex[1]!;
    rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
    if (h.length === 8) alpha = parseInt(h.slice(6, 8), 16) / 255;
  } else if (v in GREYS) {
    rgb = [GREYS[v]!, GREYS[v]!, GREYS[v]!];
  }
  if (!rgb || rgb.some((n) => Number.isNaN(n))) return { kind: "hue" };
  if (alpha === 0) return { kind: "none" };
  const max = Math.max(...rgb), min = Math.min(...rgb);
  return max - min <= 24 ? { kind: "grey", light: (max + min) / 2 / 255 } : { kind: "hue" };
}

/** A grey this light or lighter behind the mail is just its page: a white page, not a design. */
const PAGE = 0.92;
/** Text greys in between are the mail's quiet text (a footer, a date); darker or lighter ones are its ink. */
const QUIET = [0.3, 0.8] as const;
const NO_IMAGE = new Set(["none", "initial", "unset", "inherit", "revert"]);
/** What marks quiet text in a simple mail: the theme gives it its own quiet ink. */
export const QUIET_ATTR = "data-terno-quiet";

export const DESIGN_HINT = /color|background|text=|bgcolor|<svg/i;

/**
 * DOM-direct design check on an already-parsed mail body (plan 360).
 * Quiet-text markings are deferred until the full scan confirms simple mail, so a designed mail
 * on a shared DOM never retains partial `data-terno-quiet` attributes (Codex critique #5).
 */
export function mailDesignDom(body: HTMLElement): { designed: boolean; quiet: boolean } {
  // drawn art paints its own fills and strokes, which no color rule reaches: it keeps the page it was drawn on
  if (body.getElementsByTagName("svg").length > 0) return { designed: true, quiet: false };
  const quietEls: HTMLElement[] = [];
  const elements = body.getElementsByTagName("*");
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i] as HTMLElement;
    const s = el.style;
    // a color the mail insists on (!important inline) outranks any sheet: such mail keeps its paper, where it reads as written
    if (s && s.length > 0 && (s.getPropertyPriority("color") === "important" || s.getPropertyPriority("background-color") === "important" || s.getPropertyPriority("background") === "important" || s.getPropertyPriority("background-image") === "important")) {
      return { designed: true, quiet: false };
    }
    // the shorthand ("background:#fff") leaves its image "initial": a picture is only a real value
    if ((s?.backgroundImage && !NO_IMAGE.has(s.backgroundImage)) || el.hasAttribute("background") || s?.webkitTextFillColor) return { designed: true, quiet: false };
    const bgAttr = el.getAttribute("bgcolor");
    if (bgAttr) {
      const c = greyOf(bgAttr);
      if (c.kind === "hue" || (c.kind === "grey" && c.light < PAGE)) return { designed: true, quiet: false };
    }
    const bgStyle = s?.backgroundColor;
    if (bgStyle) {
      const c = greyOf(bgStyle);
      if (c.kind === "hue" || (c.kind === "grey" && c.light < PAGE)) return { designed: true, quiet: false };
    }
    const ink = s?.color || el.getAttribute("color") || el.getAttribute("text");
    if (!ink || el.closest("a")) continue;
    const c = greyOf(ink);
    if (c.kind === "hue") return { designed: true, quiet: false };
    if (c.kind === "grey" && c.light >= QUIET[0] && c.light <= QUIET[1]) quietEls.push(el);
  }
  for (const el of quietEls) el.setAttribute(QUIET_ATTR, "");
  return { designed: false, quiet: quietEls.length > 0 };
}

/**
 * Plan 158: does the (already sanitized) mail have a design of its own? Then "Match theme" keeps its colors, on the light
 * paper card. A design is a surface or a hue: a background that isn't a white page (a color or a picture behind), or text
 * in a color that isn't a grey (a link's own color doesn't count: links take the theme's). A simple mail (black or grey
 * text on white, a newsletter written like a letter) takes the theme's colors, its grey text marked quiet (`html`).
 * Parsed into an inert document and read through each element's CSSStyleDeclaration, so quoting, shorthands and ordering
 * in style attributes don't matter. <style> blocks never get here: the sanitizer drops them, so their colors don't apply.
 */
export function mailDesign(cleanHtml: string): { designed: boolean; html: string } {
  // most mail names no color at all: no parse
  if (!DESIGN_HINT.test(cleanHtml)) return { designed: false, html: cleanHtml };
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${cleanHtml}</body>`, "text/html");
  const { designed, quiet } = mailDesignDom(doc.body);
  return { designed, html: !designed && quiet ? doc.body.innerHTML : cleanHtml };
}

/**
 * Plan 314: how mail wraps. At its words, as Apple Mail does (`overflow-wrap: break-word`, the document's own rule): a word
 * too long for its line still breaks, but a table cell never narrows below its longest word, so a column beside a
 * `width:100%` one (a receipt's amounts) keeps "$80.00" on one line, where `anywhere` stacks it a letter a line. Where
 * the mail still runs past its room, the innermost tables that do (a long link in a cell), or the whole mail when no table
 * does, break inside words (this attribute), each only if that makes it narrower: the rest keep their words.
 */
export const WRAP_ANYWHERE_ATTR = "data-terno-wrap-anywhere";
export const WRAP_CSS = `[${WRAP_ANYWHERE_ATTR}]{overflow-wrap:anywhere}`;

/** Plan 315: the smallest a mail is scaled to fit its frame (print's floor too); past it, its right edge is cut. */
export const MIN_FIT_ZOOM = 0.5;

const wrapped = new WeakMap<HTMLElement, { room: number; words: number; on: HTMLElement[]; zoom: number }>();
/** Forgets the choice for `root`, for content that changed at the same width (a picture that loaded). */
export function forgetMailWrap(root: HTMLElement): void {
  // (stale, not gone: what it put on the mail is still taken off before the mail is measured again)
  const state = wrapped.get(root);
  if (state) state.room = -1;
}
/**
 * Chooses how the mail in `root` wraps in `room` px, and with `zoom`, scales one still wider down to it (plan 315: a
 * frame never scrolls inside, and a cut-off edge hides what's there). A mail that fits costs one read of its width; one
 * that runs over costs a layout or two more, once per width when something was done about it, else when its width changes.
 */
export function fitMailWrap(root: HTMLElement, room: number, zoom = false): void {
  const last = wrapped.get(root);
  if (last?.room === room && (last.on.length || last.zoom !== 1)) return;
  for (const el of last?.on ?? []) el.removeAttribute(WRAP_ANYWHERE_ATTR);
  if (last && last.zoom !== 1) root.style.removeProperty("zoom");
  const words = root.scrollWidth;
  const on: HTMLElement[] = [];
  const state = { room, words, on, zoom: 1 };
  wrapped.set(root, state);
  // (in, or found no narrower by breaking inside words at this room before)
  if (words <= room + 0.5 || (last?.room === room && last.words === words)) return;
  const edge = root.getBoundingClientRect().left + room + 0.5;
  const over = [...root.querySelectorAll("table")].filter((table) => table.getBoundingClientRect().right > edge);
  const tried: HTMLElement[] = over.filter((table) => !over.some((other) => other !== table && table.contains(other)));
  if (!tried.length) tried.push(root);
  // (read together, written together, read together: one layout for the trial)
  const width = (el: HTMLElement) => (el === root ? root.scrollWidth : el.getBoundingClientRect().width);
  const before = tried.map(width);
  for (const el of tried) el.setAttribute(WRAP_ANYWHERE_ATTR, "");
  const after = tried.map(width);
  tried.forEach((el, i) => { if (after[i]! < before[i]! - 0.5) on.push(el); else el.removeAttribute(WRAP_ANYWHERE_ATTR); });
  if (!zoom) return;
  const still = root.scrollWidth;
  if (still <= room + 0.5) return;
  state.zoom = Math.max(MIN_FIT_ZOOM, Math.floor((room / still) * 1000) / 1000);
  root.style.zoom = String(state.zoom);
}

exposeForTests({ mailDesign, hasRemoteContent });
