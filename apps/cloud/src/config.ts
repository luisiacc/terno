/**
 * Plan 298 §1: this Worker runs only locally while it's built, against Creem's test mode. Plain TypeScript with no
 * imports, so `scripts/dev.mjs` checks the same rule before starting wrangler.
 */

/** Creem's test-mode API: the only billing server this build may reach. */
export const CREEM_TEST_BASE = "https://test-api.creem.io";

export interface CloudConfig {
  ENVIRONMENT?: string;
  PUBLIC_ORIGIN?: string;
  CREEM_API_KEY?: string;
  CREEM_BASE_URL?: string;
  CREEM_PRODUCT_ID?: string;
  CREEM_WEBHOOK_SECRET?: string;
  SIGNING_KEY?: string;
  SIGNING_KEY_ID?: string;
  CODE_HMAC_SECRET?: string;
}

/** What's wrong with the configuration, in words for the developer (never a value), or null when it may run. */
export function configProblem(env: CloudConfig): string | null {
  if (env.ENVIRONMENT !== "dev") return "ENVIRONMENT must be dev: this Worker has no other environment yet";
  if (!env.CREEM_API_KEY?.startsWith("creem_test_")) return "CREEM_API_KEY must be a Creem test key (creem_test_…)";
  if (env.CREEM_BASE_URL !== CREEM_TEST_BASE) return `CREEM_BASE_URL must be ${CREEM_TEST_BASE}`;
  if (!env.CREEM_PRODUCT_ID?.startsWith("prod_")) return "CREEM_PRODUCT_ID is missing";
  if (!env.CREEM_WEBHOOK_SECRET || env.CREEM_WEBHOOK_SECRET.length < 16) return "CREEM_WEBHOOK_SECRET is missing";
  if (!env.SIGNING_KEY || !env.SIGNING_KEY_ID) return "SIGNING_KEY and SIGNING_KEY_ID are missing (pnpm --filter @terno/cloud setup:dev)";
  if (!env.CODE_HMAC_SECRET || env.CODE_HMAC_SECRET.length < 32) return "CODE_HMAC_SECRET is missing";
  let origin: URL;
  try {
    origin = new URL(env.PUBLIC_ORIGIN ?? "");
  } catch {
    return "PUBLIC_ORIGIN must be a URL";
  }
  if (origin.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(origin.hostname)) return "PUBLIC_ORIGIN must be on loopback while this runs locally";
  return null;
}
