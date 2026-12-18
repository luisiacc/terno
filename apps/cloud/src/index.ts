/**
 * Terno's Pro server (plan 298 §3, as revised): installs, Creem checkout and reconciliation, sign-in codes, signed
 * entitlements and the AI relay. It runs locally (`pnpm --filter @terno/cloud dev`) and on staging against Creem's test
 * mode, and in production (plan 340) against its live mode; it refuses every request when configured otherwise.
 */
import { GOOGLE_WAKE_PATH, GRAPH_WAKE_PATH, MAIL_WAKE_PATH, PHONE_PATH, LIVE_PATH, DEVICE_ROUTES, devicePath, SHARE_ROUTES, sharePath } from "@terno/cloud-protocol";
import { aiCredential, checkoutReturn, entitlement, home, portal } from "./account";
import { admin, ADMIN_ROUTES, adminEnabled, isAdminPath } from "./admin";
import { appleClaim, appleNotifications, appleTransactions } from "./apple/routes";
import { webhook } from "./billing";
import { plans } from "./catalog";
import { changePlan } from "./change";
import { checkout, claimStatus, createInstall, redeem, start } from "./claims";
import { sendCode, signOut, signOutOthers, stepUpVerify, verifyCode } from "./codes";
import { configProblem } from "./config";
import type { Ctx } from "./context";
import { creemClient } from "./creem";
import { deviceCall, deviceSession } from "./device";
import type { Env } from "./env";
import { json, Refusal } from "./http";
import { logRequest } from "./log";
import { mailSinkFor } from "./mail";
import { relay, relayRoute } from "./relay";
import { reportError } from "./report";
import { providerNonce, providerSignIn } from "./provider";
import { sweepShareObjects } from "./share/cron";
import { gmail, graph, mailWakes, sweepMail } from "./push/routes";
import { phone } from "./share/phones";
import { issueTicket, subscribe } from "./share/live";
import { share } from "./share/routes";

// plan 320: the account's share object, bound as SHARE (wrangler.jsonc)
export { AccountShare } from "./share/object";

type Handler = (c: Ctx) => Promise<Response>;

const ROUTES: Readonly<Record<string, Handler>> = {
  "GET /": home,
  [`POST ${MAIL_WAKE_PATH}`]: mailWakes,
  [`POST ${GOOGLE_WAKE_PATH}`]: gmail,
  [`POST ${GRAPH_WAKE_PATH}`]: graph,
  "POST /v1/installs": createInstall,
  "POST /v1/checkout": checkout,
  "GET /v1/return": checkoutReturn,
  "POST /v1/billing/webhook": webhook,
  "POST /v1/claims/status": claimStatus,
  "POST /v1/claims/redeem": redeem,
  // plan 344
  "POST /v1/claims/start": start,
  "POST /v1/auth/code": sendCode,
  "POST /v1/auth/code/verify": verifyCode,
  // plan 320 (owner, 2026-12-08): Pro from the connected account itself
  "POST /v1/auth/provider/nonce": providerNonce,
  "POST /v1/auth/provider": providerSignIn,
  "POST /v1/auth/signout": signOut,
  "POST /v1/entitlement": entitlement,
  "POST /v1/portal": portal,
  "POST /v1/ai/credential": aiCredential,
  // plan 308
  "GET /v1/plans": plans,
  "POST /v1/subscription/change": changePlan,
  // plan 372: Pro through Apple's in-app purchase
  "POST /v1/apple/claim": appleClaim,
  "POST /v1/apple/transactions": appleTransactions,
  "POST /v1/apple/notifications": appleNotifications,
  // plan 320 §3.4
  "POST /v1/auth/step-up/verify": stepUpVerify,
  "POST /v1/auth/signout-others": signOutOthers,
  [`POST ${PHONE_PATH}`]: phone,
  [`POST ${LIVE_PATH}`]: issueTicket,
  [`GET ${LIVE_PATH}`]: subscribe,
  ...Object.fromEntries(SHARE_ROUTES.map((r) => [`POST ${sharePath(r)}`, (c: Ctx) => share(c, r)])),
  // plan 320, the one-code design (A): a device without a session, by its install credential
  "POST /v1/auth/device": deviceSession,
  ...Object.fromEntries(DEVICE_ROUTES.map((r) => [`POST ${devicePath(r)}`, (c: Ctx) => deviceCall(c, r)])),
};

export default {
  async fetch(req: Request, env: Env, exec: ExecutionContext): Promise<Response> {
    const started = Date.now();
    const rid = crypto.randomUUID();
    const url = new URL(req.url);
    const upstream = relayRoute(req.method, url);
    const key = `${req.method} ${url.pathname}`;
    const adminPath = isAdminPath(url.pathname);
    // the route's pattern, never the path as sent (nor its query: an admin search, a login code)
    const route = upstream ? `POST /v1/ai/${upstream}` : key in ROUTES || (ADMIN_ROUTES as readonly string[]).includes(key) ? key : "unknown";
    const c: Ctx = { req, url, env, exec, now: started, creem: creemClient(env), mail: mailSinkFor(env, Date.now), notes: [], rid, route };
    let res: Response;
    try {
      // plan 301: with the admin off, its paths don't exist, whatever else is wrong
      if (adminPath && !adminEnabled(env)) throw new Refusal("not_found", 404);
      // plan 302 review #1: a local admin on a deployed environment's data serves the admin and nothing else, so the
      // app's own routes (sign-in, checkout, the relay) never run here against that environment's database
      if (env.ADMIN_TARGET && !adminPath) throw new Refusal("not_found", 404);
      // plan 302: staging answers only at its own address (never a workers.dev or preview URL); plan 340: production too
      if ((env.ENVIRONMENT === "staging" || env.ENVIRONMENT === "production") && url.origin !== env.PUBLIC_ORIGIN) throw new Refusal("not_found", 404);
      if (configProblem(env)) {
        c.notes.push("config_refused");
        throw new Refusal("unavailable", 503);
      }
      const handler = upstream ? (cx: Ctx) => relay(cx, upstream) : adminPath ? admin : ROUTES[key];
      if (!handler) throw new Refusal("not_found", 404);
      res = await handler(c);
    } catch (error) {
      if (error instanceof Refusal) res = error.response();
      else if (req.signal.aborted) {
        // plan 303: the app hung up mid-request (a body cut short): not our bug, nothing to report
        c.notes.push("client_gone");
        res = json({ error: "unavailable" }, 500);
      } else {
        c.notes.push("internal_error");
        res = json({ error: "unavailable" }, 500);
        // plan 303: our bug, to Sentry after the answer has gone
        exec.waitUntil(reportError(c, error, "request", 500));
      }
    }
    logRequest({ rid, route, status: res.status, ms: Date.now() - started, ...(c.notes.length ? { notes: [...new Set(c.notes)] } : {}) });
    if (res.webSocket) return res;
    const headers = new Headers(res.headers);
    headers.set("x-request-id", rid);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  },

  /** plan 320 §3.3: the daily cron (wrangler.jsonc's `triggers.crons`) */
  async scheduled(controller: ScheduledController, env: Env, exec: ExecutionContext): Promise<void> {
    const started = Date.now();
    const rid = crypto.randomUUID();
    const route = "cron share-sweep";
    let status = 200;
    try {
      if (configProblem(env)) status = 503;
      else {
        // plan 320: provider sign-in nonces past their 15 minutes go every day at the latest (the privacy page's promise)
        await env.DB.prepare("DELETE FROM provider_nonces WHERE expires_at <= ?").bind(controller.scheduledTime).run();
        await sweepShareObjects(env, controller.scheduledTime);
        await sweepMail(env, controller.scheduledTime);
      }
    } catch (error) {
      status = 500;
      exec.waitUntil(reportError({ env, rid, route }, error, "sweep", 500));
    }
    logRequest({ rid, route, status, ms: Date.now() - started, ...(status === 500 ? { notes: ["share_sweep_failed" as const] } : {}) });
  },
} satisfies ExportedHandler<Env>;
