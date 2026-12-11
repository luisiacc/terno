/**
 * The print document: one self-contained, script-less HTML page built from a
 * conversation and the print sheet's options. It is always paper (near-black
 * on white, whatever the app's theme) and the same document everywhere: the
 * sheet previews it, fits wide mail to the page, and prints or exports
 * exactly what it previewed. Only the print sheet imports it.
 */
import type { Address, MessageDetail } from "@terno/core";
import { localeTag, t } from "@terno/i18n";
import { PRINT_INK as INK } from "@terno/ui/themes/print";
import DOMPurify from "dompurify";
import { formatBytes, fullDate } from "~/lib/format";
import { csp, cssUrls, fitMailWrap, WRAP_CSS } from "@terno/reader/mail";
import { applyMailStyles, MAIL_BODY_ATTR } from "@terno/reader/mail-css";
import { splitTextQuote } from "@terno/client/quote";
import { stripTrailingQuote } from "@terno/reader/quote-html";
import { keepAnswers } from "~/lib/inline-answers";
import { exposeForTests, renderProbe } from "~/lib/render-probe";

export type Paper = "letter" | "a4";

export interface PrintOptions {
  /** "headers": subject, sender, date, recipients, attachments; "body": only what the mail says */
  content: "headers" | "body";
  quoted: "hide" | "show";
  paper: Paper;
}

export interface PrintMessage {
  id: number;
  from: Address;
  to: Address[];
  cc: Address[];
  date: number;
  bodyHtml: string | null;
  bodyText: string | null;
  attachments: readonly { filename: string; size: number }[];
  /** the reader's answer for this message: the setting or its "Cargar contenido", never in local mode */
  allowRemote: boolean;
  /** plan 394: the earlier message it quotes, when the conversation holds it (answers inside the history stay) */
  original?: Pick<MessageDetail, "bodyHtml" | "bodyText"> | null;
}

/** Paper and margins, in mm: one geometry for the preview, the browser's print and the desktop PDF. */
export const PAGE: Record<Paper, { width: number; height: number }> = { letter: { width: 215.9, height: 279.4 }, a4: { width: 210, height: 297 } };
export const MARGIN = { top: 18, bottom: 18, side: 16 };
export const printableWidth = (paper: Paper): number => Math.round((PAGE[paper].width - 2 * MARGIN.side) * 100) / 100;
/** Below this, wide mail stops shrinking and wraps instead (still never cut off). */
export const MIN_ZOOM = 0.5;

/** Regions on US Letter (CLDR); everywhere else prints on A4. */
const LETTER_REGIONS = new Set(["US", "CA", "MX", "BZ", "CL", "CO", "CR", "GT", "NI", "PA", "PH", "PR", "SV", "VE"]);

export function defaultPaper(locale: string): Paper {
  try {
    const region = new Intl.Locale(locale).maximize().region;
    return region && LETTER_REGIONS.has(region) ? "letter" : "a4";
  } catch {
    return "a4";
  }
}

/** At most 80 characters and 200 UTF-8 bytes (file systems allow 255 per name, ".pdf" included), cut between graphemes, never inside one. */
function capName(s: string): string {
  const enc = new TextEncoder();
  let out = "";
  let bytes = 0;
  let count = 0;
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)) {
    const b = enc.encode(segment).length;
    if (count === 80 || bytes + b > 200) break;
    out += segment;
    bytes += b;
    count++;
  }
  return out.trim();
}

/** A file name from the subject: no path or reserved characters, length-capped, "Email" (in the locale) when nothing is left. */
export function printFileName(subject: string): string {
  const clean = subject
    // oxlint-disable-next-line no-control-regex -- control characters are exactly what a file name can't hold
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+|[\s.]+$/g, "");
  return capName(clean) || t("print.fileName");
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const URL_RE = /(https?:\/\/[^\s<>"')]+)/g;
/** Plain text as HTML: escaped, links kept as links. */
function textToHtml(text: string): string {
  return text
    .split(URL_RE)
    .map((part, i) => (i % 2 ? `<a href="${esc(part)}">${esc(part)}</a>` : esc(part)))
    .join("");
}

const REMOTE_URL = /^\s*https?:\/\//i;
/** Attributes whose value the browser may fetch (links, which only navigate, are kept apart). */
const URL_ATTRS = new Set(["src", "href", "xlink:href", "background", "poster", "srcset", "data", "action", "formaction", "lowsrc", "dynsrc", "ping", "codebase", "archive", "longdesc", "manifest", "icon"]);

/** An image that won't print, as its description (if it has one). */
function replaceWithAlt(img: Element) {
  const alt = img.getAttribute("alt")?.trim();
  if (alt) {
    const span = img.ownerDocument.createElement("span");
    span.className = "img-alt";
    span.textContent = alt;
    img.replaceWith(span);
  } else img.remove();
}

/**
 * The reader's sanitizer config (no <style>, no srcset; scripts and handlers
 * never survive DOMPurify), plus everything that fetches by nature and has no
 * place on paper.
 */
const PURIFY = { FORBID_TAGS: ["link", "meta", "base", "video", "audio", "source", "track", "object", "embed", "iframe", "frame", "frameset", "portal"], FORBID_ATTR: ["srcset"], ADD_ATTR: ["target"] };

/** May this URL load in a message? data: always, the web only where the message may load remote content, nothing else (relative, protocol-relative, cid:, other schemes). */
const loads = (url: string, allowRemote: boolean) => /^\s*data:/i.test(url) || (allowRemote && REMOTE_URL.test(url));

/** CSS with every url() that may not load replaced by none (fragment references stay: they point inside the page); image-set() can name images without url(): it goes. */
function cleanCss(css: string, allowRemote: boolean): string {
  return cssUrls(css, (url) => (url.startsWith("#") || loads(url, allowRemote) ? null : "none")).css.replace(/(?:-webkit-)?image-set\([^)]*\)?/gi, "none");
}

/**
 * Per message, an allowlist: every attribute that can fetch keeps only what
 * may load (links keep their href: they only navigate), and so does every
 * url() in a style or an SVG attribute. An image that may not load prints as
 * its description. A CSS escape could spell url() in disguise: such a style
 * goes whole.
 */
function stripResources(root: ParentNode, allowRemote: boolean) {
  // querySelectorAll is static: replacing an image doesn't disturb the loop
  for (const el of root.querySelectorAll("*")) {
    const tag = el.tagName.toLowerCase();
    if (tag === "img") {
      el.removeAttribute("loading");
      // cid: (attachment content isn't fetched), relative or unknown sources: a broken-image icon otherwise
      if (!(/^\s*data:image\//i.test(el.getAttribute("src") ?? "") || (allowRemote && REMOTE_URL.test(el.getAttribute("src") ?? "")))) {
        replaceWithAlt(el);
        continue;
      }
    }
    const link = tag === "a" || tag === "area";
    // a copy: attributes is live, and this removes some
    for (const { name, value } of Array.from(el.attributes)) {
      const n = name.toLowerCase();
      if (link && (n === "href" || n === "xlink:href")) continue;
      // a URL attribute loads or goes as a whole (a data: URI is self-contained: what it holds is never rewritten)
      if (URL_ATTRS.has(n)) {
        if (!loads(value, allowRemote)) el.removeAttribute(name);
      } else if (n === "style" || value.toLowerCase().includes("url(")) {
        if (value.includes("\\")) el.removeAttribute(name);
        else el.setAttribute(name, cleanCss(value, allowRemote));
      }
    }
  }
}

/**
 * One HTML body, safe and print-ready: remote resources only where allowed, cid: images as their alt text, lazy loading
 * off. Plan 315: its stylesheet as the reader applies it, its layout scoped to this message (`scope`) for the head.
 */
function htmlBody(html: string, allowRemote: boolean, hideQuoted: boolean, scope: string, keep: (history: readonly string[]) => boolean): { html: string; css: string } {
  const body = DOMPurify.sanitize(html, { ...PURIFY, FORCE_BODY: true, RETURN_DOM: true }) as HTMLElement;
  // (no width queries: the preview frame and the printed page aren't one width, and both must show the same layout)
  const { css } = applyMailStyles(body, scope, { widths: false });
  if (hideQuoted) stripTrailingQuote(body, keep);
  stripResources(body, allowRemote);
  return { html: body.innerHTML, css };
}

function textBody(text: string, hideQuoted: boolean, keep: (history: readonly string[]) => boolean): string {
  const { main, quoted } = splitTextQuote(text, keep);
  if (!quoted) return `<div class="body-text">${textToHtml(text)}</div>`;
  return `<div class="body-text">${textToHtml(main)}</div>${hideQuoted ? "" : `<div class="body-text quote">${textToHtml(quoted)}</div>`}`;
}

const person = (a: Address) => (a.name && a.name !== a.email ? `${esc(a.name)} <span class="addr">&lt;${esc(a.email)}&gt;</span>` : esc(a.email));

function messageHtml(m: PrintMessage, o: PrintOptions, scope: string): { html: string; css: string } {
  const hide = o.quoted === "hide";
  const keep = keepAnswers(m.original);
  const rich = m.bodyHtml ? htmlBody(m.bodyHtml, m.allowRemote, hide, scope, keep) : null;
  const css = rich?.css ?? "";
  const body = rich ? `<div class="body-html"${m.allowRemote ? " data-remote" : ""}>${rich.html}</div>` : m.bodyText !== null ? textBody(m.bodyText, hide, keep) : `<p class="missing">${esc(t("print.doc.notDownloaded"))}</p>`;
  if (o.content === "body") return { html: `<article class="msg">${body}</article>`, css };
  const line = (label: string, list: Address[]) => (list.length ? `<div class="line"><span class="k">${esc(label)}</span> ${list.map(person).join(", ")}</div>` : "");
  const head = `<header class="head"><div class="from"><span class="name">${esc(m.from.name || m.from.email)}</span>${m.from.name && m.from.name !== m.from.email ? `<span class="addr">${esc(m.from.email)}</span>` : ""}<span class="date">${esc(fullDate(m.date))}</span></div>${line(t("print.doc.to"), m.to)}${line(t("print.doc.cc"), m.cc)}</header>`;
  const atts = m.attachments.length ? `<div class="atts"><span class="k">${esc(t("print.doc.attachments"))}</span> ${m.attachments.map((a) => `<span class="att">${esc(a.filename)} <span class="size">${esc(formatBytes(a.size))}</span></span>`).join("")}</div>` : "";
  return { html: `<article class="msg">${head}${body}${atts}</article>`, css };
}

const FONT = `-apple-system, BlinkMacSystemFont, "Helvetica Neue", "Segoe UI", Roboto, "Noto Sans", "PingFang SC", "Hiragino Sans", "Apple SD Gothic Neo", "Noto Sans CJK SC", sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji"`;

function css(paper: Paper): string {
  const m = `${MARGIN.top}mm ${MARGIN.side}mm ${MARGIN.bottom}mm`;
  return [
    `@page{size:${paper === "a4" ? "A4" : "letter"};margin:${m}}`,
    `:root{color-scheme:light}`,
    `html{background:${INK.paper}}`,
    `body{margin:0;color:${INK.text};font:10.5pt/1.5 ${FONT};-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;text-rendering:optimizeLegibility;overflow-wrap:anywhere;-webkit-print-color-adjust:exact;print-color-adjust:exact;-webkit-text-size-adjust:none}`,
    // a definite printable width on screen too, so the fit pass measures what the page will hold
    `.doc{width:${printableWidth(paper)}mm}`,
    `@media screen{body{padding:${m}}}`,
    `@media print{.doc{width:auto}}`,
    `.subject{margin:0 0 16pt;font-size:16pt;font-weight:600;line-height:1.25;letter-spacing:-.01em;text-wrap:balance}`,
    `.msg{break-inside:auto}`,
    `.msg.keep{break-inside:avoid}`,
    `p,li,.body-text,.body-html div{orphans:3;widows:3}`,
    `.msg+.msg{margin-top:20pt;padding-top:16pt;border-top:.75pt solid ${INK.rule}}`,
    `.body-only .msg+.msg{margin-top:22pt;padding-top:20pt;border-top-color:${INK.ruleSoft}}`,
    `.head{margin-bottom:11pt;font-size:9pt;line-height:1.45;color:${INK.secondary};break-inside:avoid;break-after:avoid}`,
    `.from{display:flex;align-items:baseline;gap:6pt;margin-bottom:1.5pt}`,
    `.name{font-size:10.5pt;font-weight:600;color:${INK.text}}`,
    `.date{margin-left:auto;padding-left:12pt;white-space:nowrap;font-variant-numeric:tabular-nums}`,
    `.k{margin-right:3pt;font-weight:500;color:${INK.text}}`,
    `.addr{color:${INK.tertiary}}`,
    `.body-text{white-space:pre-wrap}`,
    `.quote{margin-top:9pt;padding-left:9pt;border-left:1.5pt solid ${INK.rule};color:${INK.secondary}}`,
    // plan 314: a mail wraps at its words, as in the reader, unless that runs it past the page (the header's fields don't)
    `.body-html{overflow-wrap:break-word}`,
    WRAP_CSS,
    `.body-html img{max-width:100%;height:auto}`,
    `.body-html pre{white-space:pre-wrap}`,
    `.body-html blockquote[type=cite],.body-html .gmail_quote{margin:6pt 0 6pt 2pt;padding-left:9pt;border-left:1.5pt solid ${INK.rule};color:${INK.quote}}`,
    // past the smallest zoom: everything wraps to the page instead of running off it
    `.fit-wrap *{max-width:100%!important;min-width:0!important}`,
    `.fit-wrap table{table-layout:fixed;width:100%!important}`,
    `.img-alt{color:${INK.tertiary};font-style:italic}`,
    `.img-alt::before{content:"["}.img-alt::after{content:"]"}`,
    `.missing{margin:0;color:${INK.tertiary};font-style:italic}`,
    `.atts{margin-top:11pt;font-size:9pt;color:${INK.secondary};break-inside:avoid}`,
    `.att{display:inline-block;margin-right:10pt}`,
    `.size{color:${INK.tertiary}}`,
    `a{color:${INK.link};text-decoration:underline;text-decoration-thickness:.5pt;text-underline-offset:1.5pt}`,
  ].join("");
}

/**
 * The whole page for the given messages. Everything from the mail is
 * escaped or sanitized; remote resources only load where `allowRemote` says
 * (the CSP allows them only if one message may), and nothing scripts.
 */
export function buildPrintDocument(input: { subject: string; messages: PrintMessage[] }, options: PrintOptions): string {
  // test builds count builds (the sheet must not build per keystroke or click)
  renderProbe("buildPrintDocument");
  const subject = input.subject.trim() || t("common.noSubject");
  const headers = options.content === "headers";
  const remote = input.messages.some((m) => m.allowRemote && m.bodyHtml);
  // (each message's sheet scoped to it: one sender's rules never reach another message)
  const messages = input.messages.map((m, i) => messageHtml(m, options, `m${i}`));
  const body = (headers ? `<h1 class="subject">${esc(subject)}</h1>` : "") + messages.map((m) => m.html).join("");
  const sheets = messages.map((m) => m.css).filter(Boolean).join("\n");
  return `<!doctype html><html lang="${localeTag()}" data-print-doc data-paper="${options.paper}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp(remote)}"><title>${esc(subject)}</title><style>${css(options.paper)}</style>${sheets ? `<style>${sheets}</style>` : ""}</head><body class="${headers ? "with-headers" : "body-only"}"><main class="doc">${body}</main></body></html>`;
}

/**
 * Fits HTML mail wider than the printable width: each block that runs past
 * it (a 1000px table, a fixed-width layout) gets a zoom that brings it down
 * to it, so the text around it keeps its size; never below MIN_ZOOM (past
 * that it wraps). Short messages are kept on one page. Runs on the loaded
 * preview (same-origin, no scripts inside) and starts over on every build.
 */
export function fitPrintDocument(doc: Document): void {
  for (const el of doc.querySelectorAll<HTMLElement>("[data-fit]")) {
    el.style.zoom = "";
    el.classList.remove("fit-wrap", "keep");
    el.removeAttribute("data-fit");
  }
  const zoomTo = (el: HTMLElement, room: number, need: number) => {
    const zoom = Math.floor((room / need) * 1000) / 1000;
    el.dataset.fit = "";
    el.style.zoom = String(Math.max(zoom, MIN_ZOOM));
    if (zoom < MIN_ZOOM) el.classList.add("fit-wrap");
  };
  for (const body of doc.querySelectorAll<HTMLElement>(".body-html")) {
    const room = body.clientWidth;
    if (!room) continue;
    fitMailWrap(body, room);
    if (body.scrollWidth <= room + 0.5) continue;
    const left = body.getBoundingClientRect().left;
    // (the mail's own blocks: plan 315 wraps them, with what its <body> said, in one element)
    const blocks = body.querySelector<HTMLElement>(`:scope > [${MAIL_BODY_ATTR}]`) ?? body;
    for (const child of blocks.children as HTMLCollectionOf<HTMLElement>) {
      const box = child.getBoundingClientRect();
      const need = box.left - left + Math.max(box.width, child.scrollWidth);
      if (need > room + 0.5) zoomTo(child, room, need);
    }
    // what still runs over (inline content, offsets): the whole body
    if (body.scrollWidth > room + 0.5) zoomTo(body, room, body.scrollWidth);
  }
  // a message shorter than a third of a page never splits across two
  const paper: Paper = doc.documentElement.dataset.paper === "a4" ? "a4" : "letter";
  const third = ((PAGE[paper].height - MARGIN.top - MARGIN.bottom) * (96 / 25.4)) / 3;
  for (const msg of doc.querySelectorAll<HTMLElement>(".msg")) {
    if (msg.getBoundingClientRect().height < third) {
      msg.dataset.fit = "";
      msg.classList.add("keep");
    }
  }
}

/** Waits (bounded) until what changes the layout has settled: fonts, and every image decoded or failed. */
export async function settlePrintDocument(doc: Document, timeoutMs = 4000): Promise<void> {
  const images = [...doc.images].map((img) => (img.complete ? Promise.resolve() : img.decode().catch(() => {})));
  await Promise.race([Promise.all([doc.fonts.ready, ...images]), new Promise((r) => setTimeout(r, timeoutMs))]);
}

/** Images still loading (a stalled server) print as their description: nothing waits on them again. */
export function dropPendingImages(doc: Document): void {
  // a copy: doc.images is live, and this removes some
  for (const img of Array.from(doc.images)) if (!img.complete) replaceWithAlt(img);
}

/** The fitted page as printed or exported, in standards mode. */
export function serializePrintDocument(doc: Document): string {
  return `<!doctype html>${doc.documentElement.outerHTML}`;
}

/**
 * Remote URLs the desktop's print window may load: those of approved
 * messages only (data-remote), so a URL the stripping missed in a blocked
 * message is still refused by main.
 */
export function remoteUrls(doc: Document): string[] {
  const urls = new Set<string>();
  const add = (u: string) => {
    if (!REMOTE_URL.test(u)) return;
    try {
      urls.add(new URL(u.trim()).href);
    } catch {
      /* not a URL: it won't load either */
    }
  };
  for (const el of doc.querySelectorAll(".body-html[data-remote] *")) {
    const link = el.tagName === "A" || el.tagName === "AREA";
    for (const { name, value } of el.attributes) {
      const n = name.toLowerCase();
      if (URL_ATTRS.has(n) && !(link && (n === "href" || n === "xlink:href"))) add(value);
      if (/url\(/i.test(value)) for (const url of cssUrls(value).urls) add(url);
    }
  }
  return [...urls];
}

exposeForTests({ buildPrintDocument });
