import { readdirSync, readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { newSigningKey } from "@terno/cloud-protocol";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { inject } from "vitest";
import { FakeCreem } from "./fake-creem";

export const PRODUCT = "prod_test_terno_pro";
/** plan 307: Terno Pro (yearly) */
export const PRODUCT_YEARLY = "prod_test_terno_pro_yearly";
export const WEBHOOK_SECRET = "whsec_test_0123456789abcdef";
const API_KEY = "creem_test_fake_key_for_tests";

/** What the fake AI providers saw: method, URL and headers (tests look for what must and mustn't be forwarded). */
export interface UpstreamCall {
  url: string;
  headers: Record<string, string>;
  body: string;
}
export type Upstream = (req: Request) => Response | Promise<Response>;

type D1 = Awaited<ReturnType<Miniflare["getD1Database"]>>;

export interface Harness {
  /** the Worker's real HTTP address (for a client that hangs up mid-answer) */
  origin: string;
  fetch(path: string, init?: RequestInit): Promise<Response>;
  post(path: string, body: unknown, auth?: string, headers?: Record<string, string>): Promise<Response>;
  db: D1;
  creem: FakeCreem;
  /** every line the Worker logged */
  logs: string[];
  upstreamCalls: UpstreamCall[];
  /** plan 303: what reached a fake Sentry ingest (*.ingest.sentry.io, or a redirect's target) */
  sentryCalls: UpstreamCall[];
  /** how the fake ingest answers (200 by default) */
  setSentry(fn: Upstream): void;
  setUpstream(fn: Upstream): void;
  publicKey: { keyId: string; publicKey: string };
  dispose(): Promise<void>;
}

/** A SQL file's statements (comment lines dropped), as wrangler would run them. */
export function statements(sql: string): string[] {
  const body = sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
  return body.split(/;\s*\n/).map((s) => s.trim().replace(/;$/, "")).filter(Boolean);
}

/** Every migration in order, run on the local D1 as wrangler would. */
function migration(): string[] {
  const dir = new URL("../migrations/", import.meta.url);
  return readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .flatMap((f) => statements(readFileSync(new URL(f, dir), "utf8")));
}

export async function startWorker(o: { vars?: Record<string, string>; base?: string } = {}): Promise<Harness> {
  const creem = new FakeCreem(API_KEY, PRODUCT, PRODUCT_YEARLY);
  const logs: string[] = [];
  const upstreamCalls: UpstreamCall[] = [];
  const sentryCalls: UpstreamCall[] = [];
  let sentry: Upstream = () => new Response("{}", { status: 200 });
  let upstream: Upstream = () => Response.json({ error: "no upstream in this test" }, { status: 500 });
  const key = await newSigningKey();
  const keyId = "test-key";
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      // the bundle as source: a path outside the working directory would name its module "../…", which workerd refuses
      script: readFileSync(inject("workerBundle"), "utf8"),
      compatibilityDate: "2026-10-01",
      compatibilityFlags: ["enable_request_signal"],
      d1Databases: { DB: "terno-cloud-test" },
      bindings: {
        ENVIRONMENT: "dev",
        PUBLIC_ORIGIN: "http://localhost:8789",
        CREEM_API_KEY: API_KEY,
        CREEM_BASE_URL: "https://test-api.creem.io",
        CREEM_PRODUCT_ID: PRODUCT,
        CREEM_PRODUCT_ID_YEARLY: PRODUCT_YEARLY,
        CREEM_WEBHOOK_SECRET: WEBHOOK_SECRET,
        SIGNING_KEY: key.privateKey,
        SIGNING_KEY_ID: keyId,
        CODE_HMAC_SECRET: "code-hmac-secret-for-tests-0123456789abcdef",
        ANTHROPIC_API_KEY: "sk-ant-upstream-key",
        OPENAI_API_KEY: "sk-openai-upstream-key",
        JEV_API_KEY: "jev-upstream-key",
        ...o.vars,
      },
      outboundService: async (req: Request) => {
        const url = new URL(req.url);
        if (url.host === "test-api.creem.io") return creem.handle(req);
        if (["api.anthropic.com", "api.openai.com", "api.typesafe.ai"].includes(url.host)) {
          const body = await req.clone().text();
          upstreamCalls.push({ url: req.url, headers: Object.fromEntries(req.headers), body });
          return upstream(req);
        }
        if (url.host.endsWith(".ingest.sentry.io") || url.host === "elsewhere.example") {
          sentryCalls.push({ url: req.url, headers: Object.fromEntries(req.headers), body: await req.clone().text() });
          return sentry(req);
        }
        return new Response("no network in tests", { status: 599 });
      },
      handleStructuredLogs: (log: { message: string }) => logs.push(log.message),
    }),
  );
  const origin = (await mf.ready).origin;
  const db = await mf.getD1Database("DB");
  await db.batch(migration().map((s) => db.prepare(s)));
  // the address requests are made at (staging answers only at its own, plan 302)
  const base = o.base ?? "http://127.0.0.1:8789";
  const fetch = (path: string, init?: RequestInit) => mf.dispatchFetch(`${base}${path}`, init as never) as unknown as Promise<Response>;
  return {
    origin,
    fetch,
    post: (path, body, auth, headers = {}) =>
      fetch(path, { method: "POST", headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}), ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }),
    db,
    creem,
    logs,
    upstreamCalls,
    sentryCalls,
    setSentry: (fn) => (sentry = fn),
    setUpstream: (fn) => (upstream = fn),
    publicKey: { keyId, publicKey: key.publicKey },
    dispose: () => mf.dispose(),
  };
}

export const sign = (body: string, secret = WEBHOOK_SECRET) => createHmac("sha256", secret).update(body).digest("hex");

/** Creem delivering an event, signed. */
export function deliver(h: Harness, event: { id: string; eventType: string; object: Record<string, unknown> }, o: { signature?: string } = {}) {
  const body = JSON.stringify({ created_at: Date.now(), ...event });
  return h.fetch("/v1/billing/webhook", { method: "POST", headers: { "content-type": "application/json", "creem-signature": o.signature ?? sign(body) }, body });
}

export interface Install {
  id: string;
  secret: string;
  auth: string;
}

export async function install(h: Harness): Promise<Install> {
  const res = await h.post("/v1/installs", {});
  const { installId, installSecret } = (await res.json()) as { installId: string; installSecret: string };
  return { id: installId, secret: installSecret, auth: `Install ${installId}:${installSecret}` };
}

export interface Purchase {
  claimId: string;
  claimSecret: string;
  checkoutUrl: string;
  checkoutId: string;
}

export async function buy(h: Harness, ins: Install, interval?: "month" | "year", tier?: string): Promise<Purchase> {
  const res = await h.post("/v1/checkout", { ...(interval ? { interval } : {}), ...(tier ? { tier } : {}) }, ins.auth);
  if (res.status !== 200) throw new Error(`checkout: ${res.status}`);
  const body = (await res.json()) as Omit<Purchase, "checkoutId">;
  return { ...body, checkoutId: body.checkoutUrl.split("/").pop()! };
}

/** The last code the dev mail sink holds for an address. */
export async function lastCode(h: Harness, email: string): Promise<string> {
  const row = await h.db.prepare("SELECT body FROM dev_outbox WHERE to_email = ? ORDER BY id DESC LIMIT 1").bind(email).first<{ body: string }>();
  return /\b(\d{6})\b/.exec(row?.body ?? "")?.[1] ?? "";
}

export async function signIn(h: Harness, ins: Install, email: string): Promise<{ session: string; accountId: string }> {
  await h.post("/v1/auth/code", { email }, ins.auth);
  const res = await h.post("/v1/auth/code/verify", { email, code: await lastCode(h, email) }, ins.auth);
  if (res.status !== 200) throw new Error(`verify: ${res.status}`);
  return (await res.json()) as { session: string; accountId: string };
}

export interface ProAccount {
  ins: Install;
  purchase: Purchase;
  session: string;
  accountId: string;
  subscriptionId: string;
  credential: string;
}

/** Bought, paid, signed in, redeemed, and an AI credential: Pro end to end. */
export async function proAccount(h: Harness, email: string, o: { now?: number; interval?: "month" | "year"; tier?: string } = {}): Promise<ProAccount> {
  const ins = await install(h);
  const purchase = await buy(h, ins, o.interval, o.tier);
  const sub = h.creem.pay(purchase.checkoutId, { now: o.now });
  const { session, accountId } = await signIn(h, ins, email);
  const redeemed = await h.post("/v1/claims/redeem", { claimId: purchase.claimId, claimSecret: purchase.claimSecret }, `Session ${session}`);
  if (redeemed.status !== 200) throw new Error(`redeem: ${redeemed.status}`);
  const cred = await h.post("/v1/ai/credential", {}, `Session ${session}`);
  const { token } = (await cred.json()) as { token: string };
  return { ins, purchase, session, accountId, subscriptionId: sub.id, credential: token };
}
