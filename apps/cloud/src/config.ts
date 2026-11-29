/**
 * Plan 298 §1, plan 302: this Worker runs locally (`dev`) or on staging (`staging`), and in both only against Creem's
 * test mode. Production isn't an environment yet: every request is refused when configured for it. Plain TypeScript
 * with no imports, so the scripts check the same rules before starting or deploying.
 */

/** Creem's test-mode API: the only billing server this build may reach. */
export const CREEM_TEST_BASE = "https://test-api.creem.io";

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
  /** plan 302: who sign-in mail comes from (staging and later production) */
  MAIL_FROM?: string;
}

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
  if (env.ENVIRONMENT !== "dev" && !staging) return "ENVIRONMENT must be dev or staging: there's no production environment yet";
  if (!env.CREEM_API_KEY?.startsWith("creem_test_")) return "CREEM_API_KEY must be a Creem test key (creem_test_…)";
  if (env.CREEM_BASE_URL !== CREEM_TEST_BASE) return `CREEM_BASE_URL must be ${CREEM_TEST_BASE}`;
  if (!env.CREEM_PRODUCT_ID?.startsWith("prod_")) return "CREEM_PRODUCT_ID is missing";
  if (env.CREEM_PRODUCT_ID_YEARLY !== undefined && env.CREEM_PRODUCT_ID_YEARLY !== "") {
    if (!env.CREEM_PRODUCT_ID_YEARLY.startsWith("prod_")) return "CREEM_PRODUCT_ID_YEARLY must be a Creem product id (prod_…)";
    if (env.CREEM_PRODUCT_ID_YEARLY === env.CREEM_PRODUCT_ID) return "CREEM_PRODUCT_ID_YEARLY must be another product than CREEM_PRODUCT_ID";
  } else if (staging) return "CREEM_PRODUCT_ID_YEARLY is missing (staging sells yearly too)";
  // plan 302 revision 10: staging runs before Creem's webhook is registered; only the webhook route needs its secret
  if (!staging && (!env.CREEM_WEBHOOK_SECRET || env.CREEM_WEBHOOK_SECRET.length < 16)) return "CREEM_WEBHOOK_SECRET is missing";
  if (!env.SIGNING_KEY || !env.SIGNING_KEY_ID) return "SIGNING_KEY and SIGNING_KEY_ID are missing (pnpm --filter @terno/cloud setup:dev)";
  if (!env.CODE_HMAC_SECRET || env.CODE_HMAC_SECRET.length < 32) return "CODE_HMAC_SECRET is missing";
  if (staging) {
    if (!STAGING_ORIGIN.test(env.PUBLIC_ORIGIN ?? "")) return "PUBLIC_ORIGIN must be https://<name>.staging.terno.app on staging";
    return mailFromProblem(env.MAIL_FROM, MAIL_DOMAINS.staging);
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
  return configProblem(env);
}

/** The webhook's secret, when Creem's webhook is registered: 16 characters or more. */
export const webhookSecretOf = (env: CloudConfig): string | null =>
  env.CREEM_WEBHOOK_SECRET && env.CREEM_WEBHOOK_SECRET.length >= 16 ? env.CREEM_WEBHOOK_SECRET : null;
