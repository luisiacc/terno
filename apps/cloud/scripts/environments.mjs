/**
 * Plans 302 and 340: what each deployed environment is, in one place. The deploy, the remote admin and a test read it,
 * and every remote command is refused unless `wrangler.jsonc` names exactly this Worker, account, address and database
 * for the environment (plan 302 review #1).
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const ACCOUNT = "802fd788c38b61ced43dfa6721c72075";

export const ENVIRONMENTS = {
  staging: {
    name: "terno-cloud-staging",
    account: ACCOUNT,
    route: "cloud.staging.terno.app",
    database: "terno-cloud-staging",
    databaseId: "ab1c0dfe-45d7-4861-bc95-8ee2927de5b0",
    /** Creem's test mode */
    live: false,
    /** the signing key's public half, committed: the app trusts this environment's entitlements with it */
    publicKeyFile: "staging-public-key.json",
  },
  production: {
    name: "terno-cloud-production",
    account: ACCOUNT,
    route: "cloud.terno.app",
    database: "terno-cloud-production",
    databaseId: "d2c7544d-2218-40bd-8d4a-3c6f6173a743",
    /** Creem's live mode: real money */
    live: true,
    publicKeyFile: "production-public-key.json",
  },
};

/**
 * The phone's OAuth clients (plan 379 §5): public ids, checked in with the app (`apps/mobile/app.json`'s `extra.oauth`), so
 * the Pro server accepts the same clients the shipped phone connects mail with.
 */
export function phoneOAuth() {
  const app = JSON.parse(readFileSync(new URL("../../mobile/app.json", import.meta.url), "utf8"));
  const { google = null, microsoft = null } = app.expo?.extra?.oauth ?? {};
  return { google, microsoft };
}

/**
 * Plan 320: the OAuth clients an ID token may be for, per environment (public ids). Production: the shipped desktop
 * clients (from .env) and the shipped phone's (app.json); staging the dev builds' too (Codex's critique #4). Plan 386
 * (Astra's code review of step 3, 1): without the phone's Google client a returning Gmail subscriber who connects on the
 * iPhone never gets Pro from that sign-in, so the Terno Pro step's "Already have Pro?" ended on Get Pro again.
 */
export function providerAudiences(target, env, phone = phoneOAuth()) {
  const staging = target === "staging";
  const list = (ids) => [...new Set(ids.filter(Boolean))].join(",");
  return {
    GOOGLE_AUDIENCES: list([env.TERNO_GOOGLE_DESKTOP_ID, staging && env.TERNO_GOOGLE_DESKTOP_DEV_ID, phone.google]),
    MICROSOFT_AUDIENCES: list([env.TERNO_MICROSOFT_CLIENT_ID, staging && env.TERNO_MICROSOFT_DEV_CLIENT_ID, phone.microsoft]),
  };
}

/** The environment's private state, outside any checkout (mode 600): its Creem key, signing key, secrets. */
export const stateFileOf = (target) => join(homedir(), ".config", "terno", `${target}.json`);

/** `wrangler.jsonc` as JSON (its whole-line comments dropped). */
export const parseWranglerConfig = (text) => JSON.parse(text.replace(/^\s*\/\/.*$/gm, ""));

/** Why `wrangler.jsonc`'s env doesn't name the environment's own Worker, account, address and database, or null. */
export function wranglerProblem(config, target) {
  const want = ENVIRONMENTS[target];
  if (!want) return `no environment ${target}`;
  const env = config.env?.[target];
  if (!env) return `wrangler.jsonc has no env.${target}`;
  const db = env.d1_databases?.[0] ?? {};
  const ok =
    env.name === want.name &&
    env.account_id === want.account &&
    env.workers_dev === false &&
    env.preview_urls === false &&
    env.routes?.length === 1 &&
    env.routes[0].pattern === want.route &&
    env.routes[0].custom_domain === true &&
    env.d1_databases?.length === 1 &&
    db.binding === "DB" &&
    db.database_name === want.database &&
    db.database_id === want.databaseId &&
    env.vars?.ENVIRONMENT === target &&
    env.vars?.PUBLIC_ORIGIN === `https://${want.route}` &&
    // plan 340 (Codex's code review, 9): sign-in mail's binding, allowed to send as exactly the sender the Worker uses
    env.send_email?.length === 1 &&
    env.send_email[0].name === "EMAIL" &&
    JSON.stringify(env.send_email[0].allowed_sender_addresses) === JSON.stringify([env.vars.MAIL_FROM]);
  if (!ok) return `wrangler.jsonc's env.${target} doesn't name ${target}'s own Worker, account, address, database and sign-in mail sender`;
  return shareProblem(env) && `wrangler.jsonc's env.${target}: ${shareProblem(env)}`;
}

/**
 * Plan 320 §3.6: the share object's binding, its SQLite class migration and the daily cron, which an environment
 * doesn't inherit from the top level: each names them itself.
 */
export function shareProblem(env) {
  const bound = env.durable_objects?.bindings?.some((b) => b.name === "SHARE" && b.class_name === "AccountShare" && !b.script_name);
  if (!bound) return "no SHARE binding to AccountShare";
  if (!env.migrations?.some((m) => m.new_sqlite_classes?.includes("AccountShare"))) return "no migration making AccountShare a SQLite class";
  if (!(env.triggers?.crons?.length >= 1)) return "no daily cron (triggers.crons)";
  return null;
}
