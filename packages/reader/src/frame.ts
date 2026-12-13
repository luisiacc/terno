/**
 * What every reader puts around a prepared mail, the desktop's iframe and the phone's WebView alike: the sanitizer's
 * options, the document's base styles, and the pictures that keep their height while they don't load.
 */
import type { Config, DOMPurify } from "dompurify";
import { QUIET_ATTR, WRAP_CSS } from "./mail";

/** The most an HTML mail's frame shows (it clips past it, and never scrolls inside). */
export const FRAME_MAX_HEIGHT = 20_000;

/** The reader's DOMPurify options: no stylesheet links, no `srcset` (one source, the one consent governs), no `data-pm-slice` (a sender's paste context, plan 426), links keep `target`. */
export const READER_SANITIZE = { WHOLE_DOCUMENT: false, FORCE_BODY: true, FORBID_TAGS: ["link"], FORBID_ATTR: ["srcset", "data-pm-slice"], ADD_ATTR: ["target"], RETURN_DOM: true } satisfies Config;

/** A mail's body as the reader takes it: sanitized into an element of `purify`'s own (inert) document. */
export function sanitizeReaderBody(purify: DOMPurify, html: string): HTMLElement {
  return purify.sanitize(html, READER_SANITIZE) as unknown as HTMLElement;
}

/**
 * A simple mail in the theme's colors: its greys and white page give way to the theme's ink, quiet ink and page, its
 * links to the theme's link (and no picture or gradient behind: a simple mail has none, and a darkened mail's full view
 * would put the theme's ink on them). Keyed on the root's data-mail, so "Always paper" shows it as written, without a
 * rebuild.
 */
export const THEMED_CSS = `html[data-mail=themed] [data-terno-flow] *:not(:where(mark[data-reader-match],mark[data-reader-part])){color:inherit!important;background-color:transparent!important;background-image:none!important}html[data-mail=themed] [data-terno-flow] a,html[data-mail=themed] [data-terno-flow] a *{color:var(--m-link)!important}html[data-mail=themed] [data-terno-flow] [${QUIET_ATTR}]{color:var(--m-quiet)!important}`;

/**
 * The mail document's own page: the look's colors (`--m-*` on the root), the reader's `font`, pictures and tables that
 * fit, quoted history's rule. `clip`: the body stops at FRAME_MAX_HEIGHT (a whole mail; a full view's section runs on).
 */
export function mailBaseCss(font: string, clip: boolean): string {
  return `html{overflow-y:clip}html,body{margin:0;padding:0;background:var(--m-bg);color:var(--m-fg);font:${font};-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;text-rendering:optimizeLegibility;overflow-wrap:break-word;color-scheme:var(--m-scheme)}${WRAP_CSS}body{padding:var(--m-pad);${clip ? `max-height:${FRAME_MAX_HEIGHT}px;overflow:clip;box-sizing:border-box;position:relative;contain:paint` : ""}}[data-terno-flow]{display:flow-root}img{max-width:100%;height:auto;overflow-wrap:normal}a{color:var(--m-link)}table{max-width:100%}[data-terno-flow] blockquote[type=cite]{margin:0 0 0 .8ex;padding-left:1ex;border-left:1px solid color-mix(in srgb,currentColor 30%,transparent)}[data-terno-flow] pre{white-space:pre-wrap}`;
}

const VIEWPORT_UNIT = /(-?(?:\d+\.?\d*|\.\d+))(s|l|d)?(vh|vmin|vmax)\b/gi;

/**
 * Plan 397 (Astra's step 3 review, 10): a mail's viewport-relative lengths as pixels of a fixed viewport. A frame as
 * tall as its mail makes `100vh` the mail's own height: a section of it, then a footer, measures taller each time the
 * frame grows to fit, up to the cap. `width` and `height`: the viewport they stand for (the screen's).
 */
export function freezeViewportUnits(css: string, width: number, height: number): string {
  if (!/v(?:h|min|max)/i.test(css)) return css;
  return css.replace(VIEWPORT_UNIT, (_all, n: string, _kind: string | undefined, unit: string) => {
    const u = unit.toLowerCase();
    const base = u === "vh" ? height : u === "vmin" ? Math.min(width, height) : Math.max(width, height);
    return `${Math.round(Number(n) * base) / 100}px`;
  });
}

/** Plan 315: the elements a mail's sheet positions or crops (a selector list from `applyMailStyles`). */
export function watchedIn(body: HTMLElement, watched: string): HTMLElement[] {
  if (!watched) return [];
  try {
    return [...body.querySelectorAll<HTMLElement>(watched)];
  } catch {
    return []; // (one selector the engine refuses refuses the list: none of them positions anything here then)
  }
}

/** Plan 315: a picture whose height the frame took from its tag, while it isn't loaded. */
const HELD_HEIGHT = "data-terno-held-height";
/**
 * Plan 315: a picture that didn't load (blocked until "Load content", refused, gone) keeps the height its tag gives it,
 * as in any browser. The frame's `height:auto` (there so a picture scaled to fit keeps its shape) would otherwise let a
 * mail's own `width:auto` stretch it into a blank square as wide as the mail, or wrap its description a letter a line.
 */
export function holdHeight(img: HTMLImageElement): void {
  const height = img.getAttribute("height")?.trim();
  if (!height || !/^\d+(?:\.\d+)?$/.test(height) || img.style.height) return;
  img.style.height = `${height}px`;
  img.setAttribute(HELD_HEIGHT, "");
}

/** A picture's load or failure (heard in the capture phase): one that loads after all gets its own shape back. */
export function pictureSettled(event: Event): void {
  const img = event.target as HTMLImageElement | null;
  if (img?.nodeName !== "IMG") return;
  if (event.type === "error") holdHeight(img);
  else if (img.hasAttribute(HELD_HEIGHT)) { img.style.removeProperty("height"); img.removeAttribute(HELD_HEIGHT); }
}
