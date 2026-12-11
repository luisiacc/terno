// Plan 387: the globals imapflow and its dependencies use without importing them, bound inside the bundle (esbuild
// `inject`) rather than installed on the phone's globalThis.
import process from "process/browser.js";

export { Buffer } from "buffer";
export { process };
