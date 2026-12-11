import { READER_CSP, READER_CSS, READER_FULL_CSS, READER_SCRIPT } from "../host/reader-bundle";
import { CONFIG_GLOBAL, PAGE_CALLS, type ReaderConfig } from "./reader-protocol";

/**
 * Plan 397 §3: a message's WebView document. The shell is fixed: the CSP (remote pictures held back until the user's
 * "Load images", or the setting, allow them: a meta CSP can't be loosened, so allowing reloads the shell, Neon's review
 * 2), the reader's CSS, an empty flow. The mail goes in by the page's script, which the WebView puts in before the
 * document with the message's config (`readerInjection`).
 */
export function readerShell(allowRemote: boolean, font: string, full = false): string {
  const policy = allowRemote ? READER_CSP.remote : READER_CSP.blocked;
  // the full view can be pinched (a wide newsletter's small print); the frame in a conversation can't
  const zoom = full ? "maximum-scale=5" : "maximum-scale=1,user-scalable=no";
  return `<!doctype html><html style="--m-font:${attr(font)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,${zoom}"><meta http-equiv="Content-Security-Policy" content="${attr(policy)}"><style>${full ? READER_FULL_CSS : READER_CSS}</style></head><body><div data-terno-flow></div></body></html>`;
}

/**
 * The only page a reader's WebView may load: its own shell (written as about:blank). Every other navigation is refused,
 * whatever asked for it; a tapped link comes to the screen by the page's message instead (Astra's step 3 review, 1).
 */
export const allowsLoad = (url: string): boolean => url === "about:blank";

/**
 * Which page a message's WebView shows. Anything the page can't take in place makes another: its body (a repaired or
 * replaced one, Astra's step 3 review 8), remote consent (a meta CSP can't be loosened), its own pictures allowed or
 * not (taken back by moving it to Spam: 9), the look, the quote, and a page the system took away (12).
 */
export function pageKey(o: { messageId: number; html: string; remote: boolean; inline: boolean; folded: boolean; original: boolean; dark: boolean; appearance: "auto" | "paper"; crashes: number }): string {
  return [o.messageId, o.html.length, textHash(o.html), o.remote, o.inline, o.folded, o.original, o.dark, o.appearance, o.crashes].join("|");
}

/** FNV-1a over the text's UTF-16 units: one pass, no copy */
function textHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** The script the WebView runs before the shell: the message's config, then the page */
export function readerInjection(config: ReaderConfig): string {
  return `${configScript(config)}${READER_SCRIPT};true;`;
}

/** The message's config as a script: data, whatever the mail holds */
export function configScript(config: ReaderConfig): string {
  return `window[${JSON.stringify(CONFIG_GLOBAL)}]=${json(config)};`;
}

/** The call that hands the page the mail's own pictures, by `ready`'s order */
export function picturesCall(sources: readonly (string | null)[]): string {
  return `window[${JSON.stringify(PAGE_CALLS.pictures)}]&&window[${JSON.stringify(PAGE_CALLS.pictures)}](${json(sources)});true;`;
}

const attr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
/** JSON as script source: a line or paragraph separator is a string's character, never the end of a line */
const json = (value: unknown) => JSON.stringify(value).replace(/[\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`);
