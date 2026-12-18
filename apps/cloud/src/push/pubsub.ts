import { GOOGLE_WAKE_PATH, toBase64Url } from "@terno/cloud-protocol";
import type { Env } from "../env";
import { Refusal } from "../http";

const utf8 = new TextEncoder();
const part = (obj: unknown) => toBase64Url(utf8.encode(JSON.stringify(obj)));
const grant = "https://oauth2.googleapis.com/token";
const unavailable = () => new Refusal("unavailable", 503);
let cached: { identity: string; expires: number; bearer: string } | undefined;

export function project(env: Env) {
  if (!env.PUBSUB_PROJECT || !env.PUBSUB_IDENTITY || !env.PUBSUB_KEY || !env.PUBSUB_PUSH_IDENTITY) throw unavailable();
  return `projects/${env.PUBSUB_PROJECT}`;
}

/** This is a Google Cloud infrastructure identity. It has no mailbox scopes. */
let signing: Promise<string> | undefined;
function credential(env: Env) {
  return signing ??= issue(env).finally(() => { signing = undefined; });
}

async function issue(env: Env) {
  const identity = env.PUBSUB_IDENTITY!;
  const now = Math.floor(Date.now() / 1000);
  if (cached?.identity === identity && cached.expires > now + 120) return cached.bearer;
  const bytes = Uint8Array.from(atob(env.PUBSUB_KEY!.replace(/-----[A-Z ]+-----|\s/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", bytes, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const text = part({ alg: "RS256", typ: "JWT" }) + "." + part({
    iss: identity, scope: "https://www.googleapis.com/auth/pubsub", aud: grant, iat: now, exp: now + 3600,
  });
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, utf8.encode(text));
  const response = await fetch(grant, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(6000),
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: text + "." + toBase64Url(new Uint8Array(signature)) }),
  });
  if (!response.ok) { await response.body?.cancel(); throw unavailable(); }
  const data = await response.json<{ access_token: string; expires_in: number }>();
  if (!data.access_token || !data.expires_in) throw unavailable();
  cached = { identity, expires: now + data.expires_in, bearer: data.access_token };
  return cached.bearer;
}

export function resources(env: Env, route: string) {
  const prefix = project(env);
  return { topic: prefix + "/topics/terno-" + route, subscription: prefix + "/subscriptions/terno-" + route };
}

export async function provision(env: Env, route: string, remove = false) {
  const { topic, subscription } = resources(env, route);
  const token = await credential(env);
  const request = async (name: string, method: string, body?: object) => {
    const response = await fetch("https://pubsub.googleapis.com/v1/" + name, {
      method, headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      redirect: "manual", signal: AbortSignal.timeout(6000), body: body && JSON.stringify(body),
    });
    await response.body?.cancel();
    if (response.status === 401 && cached?.bearer === token) cached = undefined;
    if (!response.ok && !(method === "DELETE" && response.status === 404) && !(method === "PUT" && response.status === 409)) throw unavailable();
  };
  if (remove) {
    await request(subscription, "DELETE");
    await request(topic, "DELETE");
    return;
  }
  const endpoint = env.PUBLIC_ORIGIN + GOOGLE_WAKE_PATH;
  await request(topic, "PUT", {});
  await request(topic + ":setIamPolicy", "POST", { policy: { bindings: [
    { role: "roles/pubsub.publisher", members: ["serviceAccount:gmail-api-push@system.gserviceaccount.com"] },
  ] } });
  await request(subscription, "PUT", {
    topic, messageRetentionDuration: "600s", expirationPolicy: {},
    pushConfig: { pushEndpoint: endpoint, oidcToken: { serviceAccountEmail: env.PUBSUB_PUSH_IDENTITY, audience: endpoint } },
  });
}
