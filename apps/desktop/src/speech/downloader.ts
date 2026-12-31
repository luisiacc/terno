/**
 * Plan 587: how a speech model is fetched: Electron's network (the system's proxy) in a session of its own that reaches
 * the models' server and the storage it redirects to, and nothing else, with no cookies. Made at the first Get. The
 * page's own session still reaches nothing.
 */
import { session, type Session } from "electron";
import { inboundHeaders, outboundHeaders } from "../updates/policy";
import type { SpeechPacksDeps } from "./packs";
import { modelRequestAllowed } from "./fence";

let own: Session | null = null;

function modelSession(): Session {
  if (own) return own;
  const ses = (own = session.fromPartition("terno-speech", { cache: false }));
  ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !modelRequestAllowed(details) }));
  ses.webRequest.onBeforeSendHeaders((details, callback) => callback({ requestHeaders: outboundHeaders(details.requestHeaders) }));
  ses.webRequest.onHeadersReceived((details, callback) => callback({ responseHeaders: inboundHeaders(details.responseHeaders ?? {}) }));
  return ses;
}

export const fetchModel: SpeechPacksDeps["fetch"] = (url, init) => {
  const ses = modelSession();
  return ses.fetch(url, { ...init });
};
