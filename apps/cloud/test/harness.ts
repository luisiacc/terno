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
/** plan 340: production's shape (a live key is `creem_…`, never `creem_test_…`) */
const LIVE_KEY = "creem_live_shaped_fake_key";
/** plan 340: production's own values, for `startWorker({ production: true })` */
export const PRODUCTION_VARS = { ENVIRONMENT: "production", PUBLIC_ORIGIN: "https://cloud.terno.app", CREEM_API_KEY: LIVE_KEY, CREEM_BASE_URL: "https://api.creem.io", MAIL_FROM: "signin@terno.app" };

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
  /** plan 320: an account's share object, for its test hooks (`debug`) */
  shareObject(accountId: string): Promise<ShareStub>;
  /** plan 320: the daily cron, as Cloudflare would run it at `scheduledTime` */
  scheduled(scheduledTime?: number): Promise<void>;
  dispose(): Promise<void>;
}

/** the object's test hooks: move its clock, read its storage, run its alarm */
export interface ShareStub {
  debug(op: { advance?: number; sql?: string; params?: unknown[]; alarm?: true }): Promise<unknown>;
  /** a change notice the provider's route has checked (plan 491) */
  mail(epoch: number, holds: string, events: string[]): Promise<boolean>;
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

/**
 * Plan 340: the network a request comes from, as Cloudflare says (`cf-connecting-ip`): each install on its own, as people
 * are, so a file's many tests never add up on one network's limits; a test that's about a network passes its own header.
 */
function networkFor(auth: string | undefined): string {
  const h = createHmac("sha256", "network").update(auth ?? "no-install").digest();
  return `198.18.${h[0]}.${h[1]}`;
}

/**
 * Plan 550 / 555: the Worker with its D1 trips, prepared SQL and share-object mail wakes counted. Each response reports
 * `x-d1-trips` (a standalone statement or a batch is one trip), `x-call-trace` (completion order of DB trips and
 * `SHARE.mail`) and `x-d1-queries` (executed read SQL and bound params). Sending `x-before-trip-2` runs that SQL
 * immediately before the second DB trip; sending `x-fail-mail-once: 1` rejects the first `SHARE.mail` call in that
 * request to test partial-failure recovery.
 */
const COUNTED = `
import worker from "./worker.mjs";
export * from "./worker.mjs";
export default {
  scheduled(event, env, exec) {
    return worker.scheduled(event, env, exec);
  },
  async fetch(req, env, exec) {
    let trips = 0;
    const trace = [];
    const queries = [];
    const between = req.headers.get("x-before-trip-2");
    let failMail = req.headers.get("x-fail-mail-once") === "1";
    const trip = async (tag, run) => {
      if (++trips === 2 && between) await env.DB.prepare(between).run();
      const res = await run();
      trace.push(tag);
      return res;
    };
    const own = new Map();
    const counted = (s, sql, params) => {
      const kind = /^\\s*UPDATE\\b/i.test(sql) ? "update" : "read";
      const record = () => { if (kind === "read") queries.push({ sql, params }); };
      const w = {
        bind: (...v) => counted(s.bind(...v), sql, v),
        first: (...a) => { record(); return trip("db:" + kind, () => s.first(...a)); },
        all: () => { record(); return trip("db:" + kind, () => s.all()); },
        run: () => { record(); return trip("db:" + kind, () => s.run()); },
      };
      own.set(w, { stmt: s, kind, sql, params });
      return w;
    };
    const DB = {
      prepare: (sql) => counted(env.DB.prepare(sql), sql, []),
      batch: (list) => {
        for (const w of list) {
          const info = own.get(w);
          if (info.kind === "read") queries.push({ sql: info.sql, params: info.params });
        }
        return trip(
          list.some((w) => own.get(w).kind === "update") ? "db:batch:update" : "db:batch:read",
          () => env.DB.batch(list.map((w) => own.get(w).stmt)),
        );
      },
    };
    const SHARE = {
      idFromName: (n) => env.SHARE.idFromName(n),
      get: (id) => {
        const stub = env.SHARE.get(id);
        return new Proxy({}, {
          get(_t, prop) {
            if (prop === "mail") {
              return (...args) => {
                trace.push("do:mail");
                if (failMail) {
                  failMail = false;
                  return Promise.reject(new Error("simulated DO mail failure"));
                }
                return stub.mail(...args);
              };
            }
            return (...args) => stub[prop](...args);
          },
        });
      },
    };
    const res = await worker.fetch(req, { ...env, DB, SHARE }, exec);
    if (res.webSocket) return res;
    const headers = new Headers(res.headers);
    headers.set("x-d1-trips", String(trips));
    headers.set("x-call-trace", trace.join(","));
    headers.set("x-d1-queries", JSON.stringify(queries));
    return new Response(res.body, { status: res.status, headers });
  },
};`;

export async function startWorker(o: { countTrips?: boolean; pubsub?: (request: Request) => Promise<Response>; vars?: Record<string, string>; base?: string; production?: boolean; email?: string[] } = {}): Promise<Harness> {
  // plan 340: production is Creem's live API, a live key and live ("prod") objects, at production's own address
  const creem = new FakeCreem(o.production ? LIVE_KEY : API_KEY, PRODUCT, PRODUCT_YEARLY, o.production ? "prod" : "test");
  if (o.production) o = { ...o, vars: { ...PRODUCTION_VARS, ...o.vars }, base: o.base ?? PRODUCTION_VARS.PUBLIC_ORIGIN };
  const logs: string[] = [];
  const upstreamCalls: UpstreamCall[] = [];
  const sentryCalls: UpstreamCall[] = [];
  let sentry: Upstream = () => new Response("{}", { status: 200 });
  let upstream: Upstream = () => Response.json({ error: "no upstream in this test" }, { status: 500 });
  const key = await newSigningKey();
  const keyId = "test-key";
  // the bundle as source: a path outside the working directory would name its module "../…", which workerd refuses
  const script = readFileSync(inject("workerBundle"), "utf8");
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      ...(o.countTrips
        ? { modules: [{ type: "ESModule" as const, path: "counted.mjs", contents: COUNTED }, { type: "ESModule" as const, path: "worker.mjs", contents: script }] }
        : { modules: true as const, script }),
      compatibilityDate: "2026-10-01",
      compatibilityFlags: ["enable_request_signal"],
      d1Databases: { DB: "terno-cloud-test" },
      // plan 320: the account's share object, on SQLite as wrangler.jsonc's migration makes it
      durableObjects: { SHARE: { className: "AccountShare", useSQLite: true } },
      // plan 340: a real `send_email` binding (Miniflare keeps what it's given), allowed to send as these addresses only
      ...(o.email ? { email: { send_email: [{ name: "EMAIL", allowed_sender_addresses: o.email }] } } : {}),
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
        // plan 320: the share object's test hooks, which configProblem allows on dev alone
        ...((o.vars?.ENVIRONMENT ?? "dev") === "dev" ? { SHARE_TEST: "1" } : {}),
        ...o.vars,
      },
      outboundService: async (req: Request) => {
        const url = new URL(req.url);
        if (o.pubsub && ["oauth2.googleapis.com", "pubsub.googleapis.com"].includes(url.host)) return o.pubsub(req);
        if (url.host === (o.production ? "api.creem.io" : "test-api.creem.io")) return creem.handle(req);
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
      fetch(path, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": networkFor(auth), ...(auth ? { authorization: auth } : {}), ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }),
    db,
    creem,
    logs,
    upstreamCalls,
    sentryCalls,
    setSentry: (fn) => (sentry = fn),
    setUpstream: (fn) => (upstream = fn),
    publicKey: { keyId, publicKey: key.publicKey },
    shareObject: async (accountId) => {
      const ns = await mf.getDurableObjectNamespace("SHARE");
      return ns.get(ns.idFromName(accountId)) as unknown as ShareStub;
    },
    scheduled: async (scheduledTime = Date.now()) => {
      const worker = await mf.getWorker();
      await worker.scheduled({ cron: "17 4 * * *", scheduledTime: new Date(scheduledTime) });
    },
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
