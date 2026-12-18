import { toBase64Url, type PhoneTarget } from "@terno/cloud-protocol";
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

export async function deliver(env: Env, target: PhoneTarget, current: () => boolean, send: typeof fetch = fetch, kind: "sync" | "mail" = "sync"): Promise<Delivery> {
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
  const response = await send(`https://${host}/3/device/${target.token}`, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(8000),
    headers: {
      authorization: `bearer ${jwt}`, "apns-topic": topic, "apns-push-type": "background", "apns-priority": "5",
      "apns-collapse-id": "terno-" + kind, "apns-expiration": String(Math.floor(now / 1000) + 3600),
      "content-type": "application/json",
    },
    body: kind === "sync" ? WAKE_BODY : JSON.stringify({ aps: { "content-available": 1 }, terno: kind }),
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
