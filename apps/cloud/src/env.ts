import type { CloudConfig } from "./config";
import type { AccountShare } from "./share/object";

/** The Worker's bindings and `.dev.vars` (plan 298 §1). */
export interface Env extends CloudConfig {
  DB: D1Database;
  /** Apple provider authentication, separate from App Store Connect. */
  PUBSUB_IDENTITY?: string;
  PUBSUB_PUSH_IDENTITY?: string;
  PUBSUB_PROJECT?: string;
  PUBSUB_KEY?: string;
  APNS_KEY_ID?: string;
  APNS_PRIVATE_KEY?: string;
  ENVIRONMENT: string;
  PUBLIC_ORIGIN: string;
  CREEM_API_KEY: string;
  CREEM_BASE_URL: string;
  CREEM_PRODUCT_ID: string;
  /** absent on staging until Creem's webhook is registered (plan 302) */
  CREEM_WEBHOOK_SECRET?: string;
  /** Ed25519, PKCS#8 base64url */
  SIGNING_KEY: string;
  SIGNING_KEY_ID: string;
  CODE_HMAC_SECRET: string;
  /** the developer's own upstream keys while this runs locally; a missing one makes that relay path unavailable */
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  JEV_API_KEY?: string;
  /** plan 302: Cloudflare Email Service on staging, its sender address, and the addresses that may get real mail */
  EMAIL?: SendEmail;
  MAIL_FROM?: string;
  SIGN_IN_ALLOW?: string;
  /** plan 302: which deploy is serving (shown on staging's home page) */
  CF_VERSION_METADATA?: WorkerVersionMetadata;
  /** plan 303: the `terno` Sentry project's public DSN; absent or not a DSN, nothing is reported */
  SENTRY_DSN?: string;
  /** plan 301: the admin page's secret for this run (32+ characters); absent, the admin doesn't exist */
  ADMIN_TOKEN?: string;
  /** plan 302: whose database a local admin shows (`pnpm admin:staging`), marked on every page */
  ADMIN_TARGET?: string;
  /**
   * Plan 320 (owner, 2026-12-08): Terno's own desktop OAuth client ids an ID token may be for, comma-separated, per
   * deployment (production: the shipped clients only); and, in dev only (tests), the providers' keys instead of a fetch
   */
  GOOGLE_AUDIENCES?: string;
  MICROSOFT_AUDIENCES?: string;
  PROVIDER_TEST_JWKS?: string;
  /** plan 372: see CloudConfig */
  APPLE_ALLOW_SANDBOX?: string;
  APPLE_TEST_ROOT?: string;
  /** plan 320: one share object per Terno account */
  SHARE: DurableObjectNamespace<AccountShare>;
}
