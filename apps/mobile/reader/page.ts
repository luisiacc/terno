/**
 * Plan 397 §3: the phone's mail page, run in each message's WebView before its document loads (bundled by
 * scripts/build-reader.ts into src/host/reader-bundle.ts). It takes the message from the screen (`ReaderConfig` on
 * `__ternoReader`) and does what the desktop's reader does in its frame, with the same code (@terno/reader): sanitize it
 * into an inert document, write its stylesheet's paint onto its elements, find whether it's designed and has remote
 * pictures, fold its quoted history, convert a designed mail for dark (plan 295), fit it to the width (plan 315), and
 * keep a picture that didn't load at its height. Then it reports its height whenever that changes, and hands every
 * tapped link to the screen, which decides what opens: the page navigates nowhere. Mail can't run scripts (the shell's
 * CSP has no script-src); this one runs because the WebView puts it in, before the document.
 */
import DOMPurify from "dompurify";
import { FRAME_MAX_HEIGHT, freezeViewportUnits, holdHeight, pictureSettled, sanitizeReaderBody, watchedIn } from "@terno/reader/frame";
import { fitMailWrap, forgetMailWrap } from "@terno/reader/mail";
import { darkenMail, darkenPictures } from "@terno/reader/mail-dark";
import { prepareMailHtml } from "@terno/reader/mail-prepare";
import { menuLink } from "@terno/reader/menu-link";
import { CONFIG_GLOBAL, PAGE_CALLS, type MailColors, type ReaderConfig, type ReaderEvent } from "../src/lib/reader-protocol";

interface Bridge {
  postMessage(message: string): void;
}

const page = window as unknown as Record<string, unknown> & { ReactNativeWebView?: Bridge };

/** The screen's way in, held before any mail is in the document */
function bridge(): (event: ReaderEvent) => void {
  const native = page.ReactNativeWebView;
  const post = native ? native.postMessage.bind(native) : () => {};
  return (event) => post(JSON.stringify(event));
}

/** How the mail looks: on paper (its own colors), in the theme's, or darkened onto them (the desktop's lookOf) */
function look(mail: "paper" | "themed" | "dark", config: ReaderConfig): void {
  const paper = mail === "paper";
  const c: MailColors = paper ? config.colors.paper : config.colors.themed;
  const root = document.documentElement;
  const vars: Record<string, string> = { "--m-bg": c.bg, "--m-fg": c.fg, "--m-quiet": c.quiet, "--m-link": c.link, "--m-mark": c.mark, "--m-scheme": paper ? "light" : config.dark ? "dark" : "light", "--m-pad": paper ? `16px ${config.gutter}px` : `0 ${config.gutter}px` };
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.dataset.mail = mail;
}

/** Runs once the document is there (exported for its test) */
export function start(): void {
  const send = bridge();
  const config = page[CONFIG_GLOBAL] as ReaderConfig | undefined;
  const flow = document.querySelector<HTMLElement>("[data-terno-flow]");
  if (!config || !flow) return;
  const purify = DOMPurify(window);
  const prepared = prepareMailHtml(config.html, (html) => sanitizeReaderBody(purify, html), { section: false, protocolRelative: false, cache: null });
  const folded = config.folded && prepared.main !== null;
  const remote = folded ? prepared.remoteMain : prepared.remoteFull;
  // its viewport-relative lengths as the screen's (Astra's step 3 review, 10): the frame grows to fit the mail, so a
  // `100vh` of its own would grow with it
  const freeze = (css: string) => freezeViewportUnits(css, screen.width, screen.height);
  if (prepared.styles.css) {
    const sheet = document.createElement("style");
    sheet.textContent = freeze(prepared.styles.css);
    document.head.append(sheet);
  }
  // the mail's own pictures wait for the screen's data (nothing fetches cid:): their sources, in order
  flow.innerHTML = folded ? prepared.main! : prepared.clean;
  for (const el of flow.querySelectorAll<HTMLElement>("[style]")) {
    const style = el.getAttribute("style")!;
    const frozen = freeze(style);
    if (frozen !== style) el.setAttribute("style", frozen);
  }
  const own = [...flow.querySelectorAll("img")].filter((img) => /^cid:/i.test(img.getAttribute("src") ?? ""));
  const cids = own.map((img) => img.getAttribute("src")!);
  for (const img of own) {
    img.removeAttribute("src");
    holdHeight(img);
  }

  // plan 295: a designed mail is converted for dark, unless the reader asked for the original or it's better on paper;
  // a themed one is on the dark page already, and only its pictures are read
  // (judged on what the page shows: a plain reply folded over a designed history is a plain mail, unless the reader asked
  // for the mail as written)
  const designed = folded && !config.original ? prepared.designedMain : prepared.designed;
  const work = !config.dark || config.appearance === "paper" ? "none" : designed ? (config.original ? "none" : "dark") : "pictures";
  let darkened = false;
  if (work === "dark") {
    const t = config.colors.themed;
    darkened = darkenMail(flow, { background: t.bg, card: t.card, foreground: t.fg, muted: t.quiet, link: t.link, border: t.border }).converted;
  }
  if (work !== "none" && (work === "pictures" || darkened)) darkenPictures(flow, config.colors.paper.bg, config.colors.themed.bg);
  look(darkened ? "dark" : config.appearance === "paper" || designed ? "paper" : "themed", config);

  // plan 315: what the mail's sheet positions or crops, read once; a box of its own that scrolls is cut to its height
  // here (the frame never scrolls inside), and says the mail is clipped (the desktop's, Astra's step 3 review 11)
  const positioned: HTMLElement[] = [];
  const cropped: HTMLElement[] = [];
  for (const el of new Set([...watchedIn(flow, prepared.styles.watched), ...flow.querySelectorAll<HTMLElement>("[style]")])) {
    const cs = getComputedStyle(el);
    if (cs.position === "absolute" || cs.position === "fixed") positioned.push(el);
    if (cs.overflowY === "auto" || cs.overflowY === "scroll" || cs.overflowY === "hidden" || cs.overflowY === "clip") cropped.push(el);
  }
  if (!config.full) for (const el of cropped) if (getComputedStyle(el).overflowY !== "hidden" && getComputedStyle(el).overflowY !== "clip") el.style.setProperty("overflow-y", "clip", "important");
  let last = "";
  const measure = () => {
    const body = document.body;
    if (!config.full) body.style.height = "auto";
    const pad = getComputedStyle(body);
    const side = Number.parseFloat(pad.paddingLeft) + Number.parseFloat(pad.paddingRight);
    fitMailWrap(flow, document.documentElement.clientWidth - side, true);
    // the full view scrolls in its own page: nothing to report
    if (config.full) return;
    const zoom = Number(flow.style.zoom) || 1;
    const content = Math.ceil(Math.max(Math.max(flow.getBoundingClientRect().height, flow.scrollHeight * zoom) + Number.parseFloat(pad.paddingTop) + Number.parseFloat(pad.paddingBottom), positioned.reduce((bottom, el) => Math.max(bottom, el.getBoundingClientRect().bottom), 0)));
    const height = Math.min(FRAME_MAX_HEIGHT, content);
    const clipped = content > FRAME_MAX_HEIGHT || cropped.some((el) => el.scrollHeight > el.clientHeight + 1);
    body.style.height = `${height}px`;
    const said = `${height}|${clipped}`;
    if (said === last) return;
    last = said;
    send({ kind: "height", height, clipped });
  };
  // a picture that loaded, or failed, changes the mail's height and maybe what runs past its width
  const settled = (event: Event) => {
    pictureSettled(event);
    forgetMailWrap(flow);
    measure();
  };
  document.addEventListener("load", settled, true);
  document.addEventListener("error", settled, true);
  for (const img of flow.querySelectorAll("img")) if (img.complete && !img.naturalWidth && img.getAttribute("src")) holdHeight(img);
  new ResizeObserver(measure).observe(flow);

  // every link goes to the screen, which opens it outside or writes to the address: the page itself never navigates
  document.addEventListener(
    "click",
    (event) => {
      // a link or an image map's area (Astra's step 3 review, 1): none navigates the page; the screen decides
      const anchor = (event.target as Element | null)?.closest?.("a, area");
      if (!anchor) return;
      event.preventDefault();
      const href = anchor.getAttribute("href")?.trim();
      const link = href ? menuLink(href) : null;
      if (link) send({ kind: "link", link });
    },
    true,
  );

  page[PAGE_CALLS.pictures] = (sources: (string | null)[]) => {
    own.forEach((img, i) => {
      const src = sources[i];
      if (src) img.setAttribute("src", src);
    });
  };
  send({ kind: "ready", designed, darkened, remote, quote: prepared.main !== null, cids });
  measure();
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
else start();
