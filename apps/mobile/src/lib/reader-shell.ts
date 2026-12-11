import { READER_CSP, READER_CSS, READER_SCRIPT } from "../host/reader-bundle";
import { CONFIG_GLOBAL, PAGE_CALLS, type ReaderConfig } from "./reader-protocol";

/**
 * Plan 377 §3: a message's WebView document. The shell is fixed: the CSP (remote pictures held back until the user's
 * "Load images", or the setting, allow them: a meta CSP can't be loosened, so allowing reloads the shell, Neon's review
 * 2), the reader's CSS, an empty flow. The mail goes in by the page's script, which the WebView puts in before the
 * document with the message's config (`readerInjection`).
 */
export function readerShell(allowRemote: boolean, font: string): string {
  const policy = allowRemote ? READER_CSP.remote : READER_CSP.blocked;
  return `<!doctype html><html style="--m-font:${attr(font)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><meta http-equiv="Content-Security-Policy" content="${attr(policy)}"><style>${READER_CSS}</style></head><body><div data-terno-flow></div></body></html>`;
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
