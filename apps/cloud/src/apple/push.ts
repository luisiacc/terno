import { ALERT_TTL_MS, toBase64Url, type PhoneTarget } from "@terno/cloud-protocol";
interface Env {
  ENVIRONMENT: string;
  SHARE_TEST?: string;
  APNS_KEY_ID?: string;
  APNS_PRIVATE_KEY?: string;
}

/** Plan 490. No badge, sender, mailbox, record identifier or device credential in the payload. */
export const WAKE_BODY = JSON.stringify({ aps: { "content-available": 1 }, terno: "sync" });
const topic = "dev.terno.mobile";
const utf8 = new TextEncoder();
const part = (value: unknown) => toBase64Url(utf8.encode(JSON.stringify(value)));

/** plan 540 stage 3: a notice sealed for one phone; what Apple and this server see of it */
export interface Alert {
  id: string;
  epoch: number;
  ct: string;
}

/**
 * What goes to Apple. A wake is silent and says nothing. An alert says only that something needs the person, in the
 * phone's own language (`loc-key`, in the app's strings), until the phone's extension opens the sealed words.
 */
function pushOf(what: "sync" | "mail" | Alert) {
  if (typeof what === "string") return { type: "background", priority: "5", collapse: "terno-" + what, ttl: 3_600_000, body: what === "sync" ? WAKE_BODY : JSON.stringify({ aps: { "content-available": 1 }, terno: what }) };
  const { id, epoch, ct } = what;
  return { type: "alert", priority: "10", collapse: id, ttl: ALERT_TTL_MS, body: JSON.stringify({ aps: { alert: { "loc-key": "notice.generic" }, sound: "default", "mutable-content": 1 }, terno: "alert", id, epoch, ct }) };
}

export type Delivery = "accepted" | "expired" | "retry" | "refused";

/** Apple rejects provider tokens older than an hour and frequent rotations on a single connection. */
let cached: { id: string; at: number; token: Promise<string> } | undefined;
async function sign(id: string, pem: string, now: number) {
  const bytes = Uint8Array.from(atob(pem.replace(/-----[A-Z ]+-----|\s/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", bytes, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const text = part({ alg: "ES256", kid: id }) + "." + part({ iss: "49B5PS2NA3", iat: Math.floor(now / 1000) });
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8.encode(text));
  return text + "." + toBase64Url(new Uint8Array(signature));
}

export function configured(env: Env, target: PhoneTarget) {
  return probe(env, target) || Boolean(env.APNS_KEY_ID && env.APNS_PRIVATE_KEY);
}

// The reserved all-zero sandbox address is a receipt sink on staging and in local tests only.
function probe(env: Env, target: PhoneTarget) {
  return (env.ENVIRONMENT === "staging" || (env.ENVIRONMENT === "dev" && env.SHARE_TEST === "1")) && target.sandbox && target.token === "0".repeat(64);
}

export async function deliver(env: Env, target: PhoneTarget, current: () => boolean, send: typeof fetch = fetch, what: "sync" | "mail" | Alert = "sync"): Promise<Delivery> {
  if (probe(env, target)) return current() ? "accepted" : "refused";
  const id = env.APNS_KEY_ID;
  if (!id || !env.APNS_PRIVATE_KEY) return "refused";
  const now = Date.now();
  if (!cached || cached.id !== id || now - cached.at >= 45 * 60_000)
    cached = { id, at: now, token: sign(id, env.APNS_PRIVATE_KEY, now) };
  const signing = cached;
  const jwt = await signing.token.catch((error: unknown) => {
    if (cached === signing) cached = undefined;
    throw error;
  });
  if (!current()) return "refused";
  const host = target.sandbox ? "api.sandbox.push.apple.com" : "api.push.apple.com";
  const push = pushOf(what);
  const response = await send(`https://${host}/3/device/${target.token}`, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(8000),
    headers: {
      authorization: `bearer ${jwt}`, "apns-topic": topic, "apns-push-type": push.type, "apns-priority": push.priority,
      "apns-collapse-id": push.collapse, "apns-expiration": String(Math.floor((now + push.ttl) / 1000)),
      "content-type": "application/json",
    },
    body: push.body,
  });
  if ([200, 410, 429].includes(response.status) || response.status >= 500) await response.body?.cancel();
  if (response.status === 200) return "accepted";
  if (response.status === 410) return "expired";
  if (response.status === 429 || response.status >= 500) return "retry";
  const { reason } = (await response.json().catch(() => ({}))) as { reason?: string };
  if (reason === "BadDeviceToken" || reason === "DeviceTokenNotForTopic") return "expired";
  if (reason === "ExpiredProviderToken") { cached = undefined; return "retry"; }
  return "refused";
}
