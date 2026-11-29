/**
 * `pnpm --filter @terno/cloud deploy:staging` (plan 302): deploys the Pro server to cloud.staging.terno.app, Creem's test
 * mode only.
 *
 *   --creem-key-file <path>      a file holding Creem's TEST key (needed once; kept with staging's state after)
 *   --webhook-secret-file <path> Creem's webhook signing secret for the staging endpoint (once it's registered)
 *   --env-file <path>            where the AI keys are (default: this checkout's .env, else the main checkout's)
 *   --allow-email <address>      an address that gets real sign-in mail on staging (repeatable; kept with the state)
 *   --disallow-email <address>   takes one off that list
 *   --new-identity               make staging a new signing key and code secret (only when its state is lost)
 *
 * Staging's state (its Creem key, signing key, code secret, webhook secret and mail list) lives in one private file
 * outside any checkout, `~/.config/terno/staging.json` (review #3: every worktree deploys the same staging). The signing
 * key's public half goes to `staging-public-key.json` (committed: the app trusts staging's entitlements with it), written
 * only once a deploy has succeeded. It checks that wrangler.jsonc names staging's own Worker, account, address and
 * database and the Worker's own rule accepts the configuration, applies the D1 migrations and checks none is left,
 * deploys the code with its secrets in one step (a private temporary file, removed after, whatever happens), waits for
 * the new version to serve at the address, and runs the smoke without waiting for a payment. No secret is printed.
 */
import { spawnSync } from "node:child_process";
import { Resolver } from "node:dns";
import { lookup } from "node:dns/promises";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { get as httpsGet } from "node:https";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { newSigningKey } from "@terno/cloud-protocol";
import { TERNO_DSN, withDotEnv } from "../../../scripts/release-env.mjs";
import { configProblem } from "../src/config.ts";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const ORIGIN = "https://cloud.staging.terno.app";
const AI_KEYS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "JEV_API_KEY"];
/** review #1: what staging is, checked in wrangler.jsonc before anything remote is touched */
const STAGING = { name: "terno-cloud-staging", account: "802fd788c38b61ced43dfa6721c72075", route: "cloud.staging.terno.app", database: "terno-cloud-staging", databaseId: "ab1c0dfe-45d7-4861-bc95-8ee2927de5b0" };
const CONFIG = join(cwd, "wrangler.jsonc");
const PUBLIC_KEY_FILE = join(cwd, "staging-public-key.json");

const { values } = parseArgs({
  // `pnpm deploy:staging -- --flag` passes the "--" through
  args: process.argv.slice(2).filter((a) => a !== "--"),
  options: {
    "creem-key-file": { type: "string" },
    "webhook-secret-file": { type: "string" },
    "env-file": { type: "string" },
    "allow-email": { type: "string", multiple: true },
    "disallow-email": { type: "string", multiple: true },
    "new-identity": { type: "boolean", default: false },
  },
});

function fail(message) {
  console.error(`deploy:staging: ${message}`);
  process.exit(1);
}
const readSecret = (path, what) => {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return fail(`can't read ${what}`);
  }
};

/**
 * The .env with the AI keys: this checkout's, else the main checkout's (a git worktree has no .env of its own). The
 * main checkout is the parent of git's common directory (paths, never URLs: a name may hold # or %).
 */
function defaultEnvFile() {
  const own = resolve(cwd, "../../.env");
  if (existsSync(own)) return own;
  const common = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, encoding: "utf8" });
  if (common.status === 0) {
    const main = join(dirname(common.stdout.trim()), ".env");
    if (existsSync(main)) return main;
  }
  return own;
}

// staging's state, one file for every checkout; a worktree's older copy moves there once
const stateDir = join(homedir(), ".config", "terno");
const stateFile = join(stateDir, "staging.json");
const legacy = join(cwd, ".staging.json");
mkdirSync(stateDir, { recursive: true, mode: 0o700 });
if (!existsSync(stateFile) && existsSync(legacy)) renameSync(legacy, stateFile);
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : {};
if (values["creem-key-file"]) state.creemKey = readSecret(values["creem-key-file"], "the Creem key file");
if (!state.creemKey?.startsWith("creem_test_") || /\s/.test(state.creemKey)) fail("staging needs Creem's TEST key (creem_test_…): pass --creem-key-file <path>");
if (values["webhook-secret-file"]) state.webhookSecret = readSecret(values["webhook-secret-file"], "the webhook secret file");
if (!state.signing) {
  // review #3: staging already has an identity the app trusts; never replace it by accident
  if (existsSync(PUBLIC_KEY_FILE) && !values["new-identity"]) fail(`staging's state (${stateFile}) is missing, but staging already has a signing key. Restore that file, or pass --new-identity to make new ones (the app must then trust the new public key).`);
  const made = await newSigningKey();
  state.signing = { keyId: `staging-${new Date().toISOString().slice(0, 10)}`, ...made };
}
state.codeHmac ??= Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
// the addresses that get real sign-in mail on staging: kept here, never in the repo
const allowed = new Set(state.signInAllow ?? []);
for (const a of values["allow-email"] ?? []) {
  const email = a.trim().toLowerCase();
  if (!/^[^\s@,]+@[^\s@,]+\.[a-z]{2,}$/.test(email)) fail(`not an address: ${a}`);
  allowed.add(email);
}
for (const a of values["disallow-email"] ?? []) allowed.delete(a.trim().toLowerCase());
state.signInAllow = [...allowed].sort();
writeFileSync(stateFile, JSON.stringify(state, null, 2), { mode: 0o600 });
chmodSync(stateFile, 0o600);

const envFile = values["env-file"] ? resolve(process.cwd(), values["env-file"]) : defaultEnvFile();
const dotenv = existsSync(envFile) ? withDotEnv({}, envFile) : {};
const ai = Object.fromEntries(AI_KEYS.filter((k) => dotenv[k]).map((k) => [k, dotenv[k]]));
if (!Object.keys(ai).length) fail(`no AI keys in ${envFile} (pass --env-file)`);

const secrets = {
  CREEM_API_KEY: state.creemKey,
  SIGNING_KEY: state.signing.privateKey,
  SIGNING_KEY_ID: state.signing.keyId,
  CODE_HMAC_SECRET: state.codeHmac,
  ...(state.webhookSecret ? { CREEM_WEBHOOK_SECRET: state.webhookSecret } : {}),
  SIGN_IN_ALLOW: state.signInAllow.join(","),
  // plan 303: the server's bugs to the `terno` Sentry project, set on every deploy (TERNO_SENTRY_DSN overrides it, and
  // empty turns reports off: "off" isn't a DSN, so nothing is sent)
  SENTRY_DSN: (process.env.TERNO_SENTRY_DSN ?? TERNO_DSN) || "off",
  ...ai,
};

// review #1: wrangler.jsonc must name staging's own Worker, account, address and database, and the Worker's own rule
// must accept its vars with the secrets
const config = JSON.parse(readFileSync(CONFIG, "utf8").replace(/^\s*\/\/.*$/gm, ""));
const staging = config.env?.staging ?? {};
const db = staging.d1_databases?.[0] ?? {};
if (staging.name !== STAGING.name || staging.account_id !== STAGING.account || staging.routes?.length !== 1 || staging.routes[0].pattern !== STAGING.route || staging.d1_databases?.length !== 1 || db.database_name !== STAGING.database || db.database_id !== STAGING.databaseId) {
  fail("wrangler.jsonc's env.staging doesn't name staging's own Worker, account, address and database; refusing to touch anything");
}
const problem = configProblem({ ...staging.vars, ...secrets });
if (problem) fail(`refusing to deploy: ${problem}`);

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
// review #1 and #2: nothing in the environment picks another account or Worker, and wrangler never logs what it uploads
for (const k of Object.keys(env)) if (k === "CLOUDFLARE_ACCOUNT_ID" || k === "CF_ACCOUNT_ID" || k.startsWith("WRANGLER_")) delete env[k];
env.WRANGLER_LOG_SANITIZE = "true";
const wrangler = (args, o = {}) => spawnSync("wrangler", [...args, "--config", CONFIG, "--env", "staging"], { cwd, env, encoding: "utf8", ...o });

console.log("deploy:staging: applying migrations to the staging database…");
const applied = wrangler(["d1", "migrations", "apply", "DB", "--remote"], { stdio: "inherit" });
if (applied.status !== 0) fail("the migrations didn't apply");
// revision 3: a declined prompt returns normally, so check nothing is left
const pending = wrangler(["d1", "migrations", "list", "DB", "--remote"]);
if (pending.status !== 0 || !/No migrations to apply/i.test(`${pending.stdout}${pending.stderr}`)) fail("migrations are still pending on staging");

console.log("deploy:staging: deploying the code with its secrets…");
const dir = mkdtempSync(join(tmpdir(), "terno-staging-"));
const secretsFile = join(dir, "secrets.json");
let deployed;
try {
  writeFileSync(secretsFile, JSON.stringify(secrets), { mode: 0o600 });
  deployed = wrangler(["deploy", "--secrets-file", secretsFile], { stdio: ["ignore", "pipe", "inherit"] });
} finally {
  // review #2: removed before anything can exit
  rmSync(dir, { recursive: true, force: true });
}
process.stdout.write(deployed.stdout ?? "");
if (deployed.status !== 0) fail("wrangler deploy failed");
const version = /Current Version ID:\s*([0-9a-f-]{36})/.exec(deployed.stdout ?? "")?.[1];
if (!version) fail("wrangler didn't say which version it deployed");
// the app trusts this key from now on (review #3: only once the deploy has succeeded)
writeFileSync(PUBLIC_KEY_FILE, `${JSON.stringify([{ keyId: state.signing.keyId, publicKey: state.signing.publicKey }], null, 2)}\n`);

// revision 2: the custom domain's DNS record and certificate can take a few minutes the first time. Asked through a
// public resolver: this machine's may still hold "no such name" from before the record existed (terno.app caches that
// for 30 minutes), which says nothing about the deploy.
const HOST = new URL(ORIGIN).hostname;
const publicDns = new Resolver();
publicDns.setServers(["1.1.1.1", "1.0.0.1"]);
const lookupPublic = (hostname, options, callback) =>
  publicDns.resolve4(hostname, (error, addresses) => (error ? callback(error) : options.all ? callback(null, addresses.map((address) => ({ address, family: 4 }))) : callback(null, addresses[0], 4)));
/** review #7: the home page names the version serving; this deploy's, not the one before */
const serving = (lookupFn) => () =>
  new Promise((done) => {
    const req = httpsGet(`${ORIGIN}/`, { lookup: lookupFn, timeout: 10_000 }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => done(res.statusCode === 200 && body.includes(`<code>${version.slice(0, 8)}</code>`)));
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => done(false));
  });
const answers = serving(lookupPublic);
const waitFor = async (what, check, minutes) => {
  const deadline = Date.now() + minutes * 60_000;
  while (!(await check())) {
    if (Date.now() > deadline) fail(`${what} within ${minutes} minutes`);
    await new Promise((r) => setTimeout(r, 5_000));
  }
};
console.log(`deploy:staging: waiting for ${ORIGIN} to serve version ${version}…`);
await waitFor(`${ORIGIN} didn't answer`, answers, 10);
const resolvesHere = () => lookup(HOST).then(() => true, () => false);
if (!(await resolvesHere())) {
  console.log(`deploy:staging: ${ORIGIN} is serving; this machine's DNS still remembers the name as missing (up to 30 minutes after it was first looked up). The smoke runs once it clears.`);
  await waitFor("this machine's DNS didn't clear", resolvesHere, 35);
}
await waitFor(`${ORIGIN} didn't serve version ${version} here`, serving(undefined), 5);

console.log("deploy:staging: smoke (an install and a checkout; no payment awaited)…");
const smoke = spawnSync(process.execPath, [join(cwd, "scripts/smoke.mjs"), "--origin", ORIGIN, "--no-wait"], { cwd, env, stdio: "inherit" });
if (smoke.status !== 0) fail("the smoke failed");
console.log(`deploy:staging: done. ${ORIGIN} is serving.${state.webhookSecret ? "" : " Creem's webhook isn't set up yet: register it and rerun with --webhook-secret-file."}`);
console.log(`deploy:staging: real sign-in mail goes to ${state.signInAllow.length} address${state.signInAllow.length === 1 ? "" : "es"} (--allow-email adds one); @example.com stays in the outbox.`);
