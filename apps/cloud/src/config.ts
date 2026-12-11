/**
 * Plan 298 §1, plans 302 and 340: this Worker runs locally (`dev`), on staging (`staging`) or in production
 * (`production`). Only production takes Creem's live mode, at exactly its own address; dev and staging take only the
 * test mode, so neither can touch real money. The one exception is a local admin on production's data
 * (`ADMIN_TARGET=Production`), which serves the admin alone (index.ts). Plain TypeScript with no imports, so the
 * scripts check the same rules before starting or deploying.
 */

/** Creem's test-mode API: the only billing server dev and staging may reach. */
export const CREEM_TEST_BASE = "https://test-api.creem.io";
/** Plan 340: Creem's live API, production's alone. */
export const CREEM_LIVE_BASE = "https://api.creem.io";
/** Plan 340: production's address, exactly (the live webhook and the privacy policy name it). */
export const PRODUCTION_ORIGIN = "https://cloud.terno.app";

export interface CloudConfig {
  ENVIRONMENT?: string;
  PUBLIC_ORIGIN?: string;
  CREEM_API_KEY?: string;
  CREEM_BASE_URL?: string;
  CREEM_PRODUCT_ID?: string;
  /** plan 307: Pro billed yearly; optional in dev (a yearly checkout is refused without it), required on staging */
  CREEM_PRODUCT_ID_YEARLY?: string;
  CREEM_WEBHOOK_SECRET?: string;
  SIGNING_KEY?: string;
  SIGNING_KEY_ID?: string;
  CODE_HMAC_SECRET?: string;
  /** plan 302: who sign-in mail comes from (staging and production) */
  MAIL_FROM?: string;
  /** plan 302: a local admin on a deployed environment's data ("Staging", "Production"); it serves the admin alone */
  ADMIN_TARGET?: string;
  /** plan 320: the share object's test hooks, in the Worker's tests only */
  SHARE_TEST?: string;
  /**
   * Plan 372 revision 1: production takes the App Store's Sandbox purchases (TestFlight, App Review) only while this is
   * "1"; staging and dev take only Sandbox, whatever it says
   */
  APPLE_ALLOW_SANDBOX?: string;
  /** plan 372: the Worker's tests' own App Store root (DER, base64), in dev only; elsewhere Apple's pinned root alone */
  APPLE_TEST_ROOT?: string;
}

/**
 * Plan 340: whether this configuration deals in Creem's live mode: production, or a local admin on production's data.
 * Everything else is the test mode.
 */
export const liveBilling = (env: Pick<CloudConfig, "ENVIRONMENT" | "ADMIN_TARGET">): boolean =>
  env.ENVIRONMENT === "production" || (env.ENVIRONMENT === "dev" && env.ADMIN_TARGET === "Production");

/** Plan 340: a Creem object counts only in this configuration's own mode ("prod" live, "test" or "sandbox" else). */
export const creemModeOk = (env: Pick<CloudConfig, "ENVIRONMENT" | "ADMIN_TARGET">, mode: string): boolean =>
  liveBilling(env) ? mode === "prod" : mode === "test" || mode === "sandbox";

/**
 * Plan 302: the domain each environment sends mail from. Staging's subdomain is onboarded on its own; production sends
 * from terno.app itself, never the staging domain (the owner, 2026-11-28).
 */
export const MAIL_DOMAINS = { staging: "staging.terno.app", production: "terno.app" } as const;

/** plan 302: staging's address, exactly `https://<name>.staging.terno.app` */
const STAGING_ORIGIN = /^https:\/\/[a-z0-9-]+\.staging\.terno\.app$/;

/** What's wrong with the configuration, in words for the developer (never a value), or null when it may run. */
export function configProblem(env: CloudConfig): string | null {
  const staging = env.ENVIRONMENT === "staging";
  const production = env.ENVIRONMENT === "production";
  if (env.ENVIRONMENT !== "dev" && !staging && !production) return "ENVIRONMENT must be dev, staging or production";
  // only a local admin's Worker is marked with whose data it shows, and only the deployed environments have one
  if (env.ADMIN_TARGET !== undefined && (env.ENVIRONMENT !== "dev" || !["Staging", "Production"].includes(env.ADMIN_TARGET))) return "ADMIN_TARGET is only for a local admin (Staging or Production)";
  if (env.SHARE_TEST !== undefined && env.ENVIRONMENT !== "dev") return "SHARE_TEST is for the Worker's tests only";
  if (env.APPLE_TEST_ROOT !== undefined && env.ENVIRONMENT !== "dev") return "APPLE_TEST_ROOT is for the Worker's tests only";
  if (env.APPLE_ALLOW_SANDBOX !== undefined && env.APPLE_ALLOW_SANDBOX !== "0" && env.APPLE_ALLOW_SANDBOX !== "1") return "APPLE_ALLOW_SANDBOX must be 0 or 1";
  if (liveBilling(env)) {
    // plan 340: Creem's live keys are `creem_…`, its test keys `creem_test_…`
    if (!env.CREEM_API_KEY?.startsWith("creem_") || env.CREEM_API_KEY.startsWith("creem_test_")) return "CREEM_API_KEY must be Creem's live key in production";
    if (env.CREEM_BASE_URL !== CREEM_LIVE_BASE) return `CREEM_BASE_URL must be ${CREEM_LIVE_BASE} in production`;
  } else {
    if (!env.CREEM_API_KEY?.startsWith("creem_test_")) return "CREEM_API_KEY must be a Creem test key (creem_test_…)";
    if (env.CREEM_BASE_URL !== CREEM_TEST_BASE) return `CREEM_BASE_URL must be ${CREEM_TEST_BASE}`;
  }
  if (!env.CREEM_PRODUCT_ID?.startsWith("prod_")) return "CREEM_PRODUCT_ID is missing";
  if (env.CREEM_PRODUCT_ID_YEARLY !== undefined && env.CREEM_PRODUCT_ID_YEARLY !== "") {
    if (!env.CREEM_PRODUCT_ID_YEARLY.startsWith("prod_")) return "CREEM_PRODUCT_ID_YEARLY must be a Creem product id (prod_…)";
    if (env.CREEM_PRODUCT_ID_YEARLY === env.CREEM_PRODUCT_ID) return "CREEM_PRODUCT_ID_YEARLY must be another product than CREEM_PRODUCT_ID";
  } else if (staging || production) return `CREEM_PRODUCT_ID_YEARLY is missing (${env.ENVIRONMENT} sells yearly too)`;
  // plan 302 revision 10: staging runs before Creem's webhook is registered; only the webhook route needs its secret
  if (!staging && (!env.CREEM_WEBHOOK_SECRET || env.CREEM_WEBHOOK_SECRET.length < 16)) return "CREEM_WEBHOOK_SECRET is missing";
  if (!env.SIGNING_KEY || !env.SIGNING_KEY_ID) return "SIGNING_KEY and SIGNING_KEY_ID are missing (pnpm --filter @terno/cloud setup:dev)";
  if (!env.CODE_HMAC_SECRET || env.CODE_HMAC_SECRET.length < 32) return "CODE_HMAC_SECRET is missing";
  if (staging) {
    if (!STAGING_ORIGIN.test(env.PUBLIC_ORIGIN ?? "")) return "PUBLIC_ORIGIN must be https://<name>.staging.terno.app on staging";
    return mailFromProblem(env.MAIL_FROM, MAIL_DOMAINS.staging);
  }
  if (production) {
    if (env.PUBLIC_ORIGIN !== PRODUCTION_ORIGIN) return `PUBLIC_ORIGIN must be ${PRODUCTION_ORIGIN} in production`;
    return mailFromProblem(env.MAIL_FROM, MAIL_DOMAINS.production);
  }
  let origin: URL;
  try {
    origin = new URL(env.PUBLIC_ORIGIN ?? "");
  } catch {
    return "PUBLIC_ORIGIN must be a URL";
  }
  if (origin.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(origin.hostname)) return "PUBLIC_ORIGIN must be on loopback while this runs locally";
  return null;
}

/** A sender on exactly the environment's mail domain (not a subdomain of it, not another one), or why not. */
export function mailFromProblem(from: string | undefined, domain: string): string | null {
  if (!from) return "MAIL_FROM is missing";
  const at = from.lastIndexOf("@");
  return at > 0 && from.slice(at + 1).toLowerCase() === domain ? null : `MAIL_FROM must be an address @${domain}`;
}

/** Plan 302 revision 5: the local launcher's own check, so staging's settings never start a local server. */
export function devConfigProblem(env: CloudConfig): string | null {
  if (env.ENVIRONMENT !== "dev") return "ENVIRONMENT must be dev for a local server";
  // plan 340: the local server is never a deployed environment's admin (that's admin-remote.mjs), so never live
  if (env.ADMIN_TARGET !== undefined) return "ADMIN_TARGET is for pnpm admin:staging and admin:production, never the local server";
  return configProblem(env);
}

/** The webhook's secret, when Creem's webhook is registered: 16 characters or more. */
export const webhookSecretOf = (env: CloudConfig): string | null =>
  env.CREEM_WEBHOOK_SECRET && env.CREEM_WEBHOOK_SECRET.length >= 16 ? env.CREEM_WEBHOOK_SECRET : null;
