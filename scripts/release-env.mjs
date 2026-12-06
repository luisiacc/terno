import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// What a release build carries (plan 78). The DSN is public by design: it can
// only submit events, to the `terno` project (luisiaccorg). A release gets it
// unless TERNO_SENTRY_DSN says otherwise (empty: reports off, e.g. a fork);
// dev, demo and test builds never do.
export const TERNO_DSN = "https://94ef4113e2c6f556c30c47b6533c43d7@o4505891924738048.ingest.us.sentry.io/4512346705166336";
export const SENTRY_ORG = "luisiaccorg";
export const SENTRY_PROJECT = "terno";

/** The DSN a build bakes in: the override if set, else ours for a release, else none. */
export function buildDsn(env = process.env) {
  if (env.TERNO_SENTRY_DSN !== undefined) return env.TERNO_SENTRY_DSN;
  return env.TERNO_RELEASE === "1" ? TERNO_DSN : "";
}

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/**
 * The repo's .env (git-ignored): this checkout's, else the main checkout's. A git worktree has no .env of its own, and
 * without it a worktree's build had no Google or Microsoft client ("This copy of Terno can't connect Google accounts").
 * The main checkout is the parent of git's common directory (paths, never URLs: a name may hold # or %).
 */
export function dotEnvFile(root = ROOT) {
  const own = join(root, ".env");
  if (existsSync(own)) return own;
  const common = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root, encoding: "utf8" });
  if (common.status === 0) {
    const main = join(dirname(common.stdout.trim()), ".env");
    if (existsSync(main)) return main;
  }
  return own;
}

/** The repo's .env (dotEnvFile), under the process environment: what is already set wins. */
export function withDotEnv(env = process.env, file = dotEnvFile()) {
  let text = "";
  try { text = readFileSync(file, "utf8"); } catch { return { ...env }; }
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return { ...out, ...env };
}

/**
 * Plan 99: Terno's own Google Desktop clients, baked into a build so connecting Gmail needs
 * no setup. Every one the build has goes in (dev and release share a profile, and a refresh
 * token works only with the client that issued it); a release prefers prod, anything else dev.
 * An installed app's client secret isn't confidential (PKCE and the loopback protect the flow).
 * A release without its client fails, unless TERNO_GOOGLE_DESKTOP_ID="" says so (a fork).
 */
export function buildGoogleClients(env = withDotEnv()) {
  const release = env.TERNO_RELEASE === "1";
  const pair = (id, secret) => (id ? [{ clientId: id, clientSecret: secret ?? "" }] : []);
  const prod = pair(env.TERNO_GOOGLE_DESKTOP_ID, env.TERNO_GOOGLE_DESKTOP_SECRET);
  const dev = pair(env.TERNO_GOOGLE_DESKTOP_DEV_ID, env.TERNO_GOOGLE_DESKTOP_DEV_SECRET);
  if (release && !prod.length) {
    if (env.TERNO_GOOGLE_DESKTOP_ID === "") return null;
    throw new Error("a release needs Terno's Google client: set TERNO_GOOGLE_DESKTOP_ID and TERNO_GOOGLE_DESKTOP_SECRET (in .env), or TERNO_GOOGLE_DESKTOP_ID= for none");
  }
  const clients = release ? [...prod, ...dev] : [...dev, ...prod];
  return clients.length ? { preferred: clients[0].clientId, clients } : null;
}

/** Plan 340: Terno's Pro server in production. */
export const PRODUCTION_CLOUD = "https://cloud.terno.app";

/**
 * Plan 340: the Pro server a desktop build carries, `{ cloudUrl, entitlementKeys }`, or null. A release gets
 * production's, with the public keys its entitlements are signed with (apps/cloud/production-public-key.json, written by
 * `pnpm deploy:production` and committed); TERNO_CLOUD_URL="" says none (a fork). A release without those keys fails,
 * and so does one whose keys aren't Ed25519 public keys (32 bytes, base64url) with an id each, every id once. Dev, demo
 * and test builds get none (a dev run reads its environment instead).
 */
export function buildCloud(env = process.env, root = ROOT) {
  if (env.TERNO_RELEASE !== "1" || env.TERNO_CLOUD_URL === "") return null;
  const file = join(root, "apps/cloud/production-public-key.json");
  if (!existsSync(file)) throw new Error("a release needs production's public key (apps/cloud/production-public-key.json, written by pnpm deploy:production), or TERNO_CLOUD_URL= for none");
  let keys;
  try {
    keys = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error("apps/cloud/production-public-key.json isn't JSON");
  }
  const ids = new Set();
  const good = Array.isArray(keys) && keys.length > 0 && keys.every((k) => typeof k?.keyId === "string" && k.keyId.length > 0 && !ids.has(k.keyId) && ids.add(k.keyId) && typeof k.publicKey === "string" && /^[A-Za-z0-9_-]{43}$/.test(k.publicKey));
  if (!good) throw new Error("apps/cloud/production-public-key.json must list Ed25519 public keys (32 bytes, base64url), each with its own keyId");
  return { cloudUrl: PRODUCTION_CLOUD, entitlementKeys: keys.map(({ keyId, publicKey }) => ({ keyId, publicKey })) };
}

/**
 * Plan 123: the web build's Google client ID (public), the only way the web connects Gmail.
 * A release uses prod's, anything else dev's; a release without it fails, unless
 * TERNO_GOOGLE_WEB_ID="" says so (a fork). Test builds set TERNO_GOOGLE_WEB_DEV_ID themselves.
 */
export function buildWebGoogleClientId(env = withDotEnv()) {
  if (env.TERNO_RELEASE !== "1") return env.TERNO_GOOGLE_WEB_DEV_ID ?? "";
  if (env.TERNO_GOOGLE_WEB_ID || env.TERNO_GOOGLE_WEB_ID === "") return env.TERNO_GOOGLE_WEB_ID;
  throw new Error("a web release needs Terno's Google client: set TERNO_GOOGLE_WEB_ID (in .env), or TERNO_GOOGLE_WEB_ID= for none");
}

/**
 * Plan 259: Terno's Microsoft Entra app registrations ("Terno", "Terno Dev"), baked in like Google's: every one the
 * build has (a refresh token works only with the client that issued it), a release preferring prod, anything else dev.
 * Public clients: an id and no secret (PKCE and the loopback protect the flow). A release without its client fails,
 * unless TERNO_MICROSOFT_CLIENT_ID="" says so (a fork).
 */
export function buildMicrosoftClients(env = withDotEnv()) {
  const release = env.TERNO_RELEASE === "1";
  const one = (id) => (id ? [{ clientId: id, clientSecret: "" }] : []);
  const prod = one(env.TERNO_MICROSOFT_CLIENT_ID);
  const dev = one(env.TERNO_MICROSOFT_DEV_CLIENT_ID);
  if (release && !prod.length) {
    if (env.TERNO_MICROSOFT_CLIENT_ID === "") return null;
    throw new Error("a release needs Terno's Microsoft client: set TERNO_MICROSOFT_CLIENT_ID (in .env), or TERNO_MICROSOFT_CLIENT_ID= for none");
  }
  const clients = release ? [...prod, ...dev] : [...dev, ...prod];
  return clients.length ? { preferred: clients[0].clientId, clients } : null;
}
