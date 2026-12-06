/**
 * `pnpm deploy:staging` (plan 302) and `pnpm deploy:production` (plan 340): deploys the Pro server to
 * cloud.staging.terno.app (Creem's test mode) or cloud.terno.app (Creem's live mode).
 *
 *   --env staging|production     which one (the package scripts pass it)
 *   --creem-key-file <path>      a file holding Creem's key, TEST for staging, LIVE for production (needed once; kept
 *                                with the environment's state after)
 *   --webhook-secret-file <path> Creem's webhook signing secret for the environment's endpoint (once it's registered)
 *   --env-file <path>            where the AI keys are (default: this checkout's .env, else the main checkout's)
 *   --allow-email <address>      staging only: an address that gets real sign-in mail (repeatable; kept with the state)
 *   --disallow-email <address>   staging only: takes one off that list
 *   --new-identity               make a new signing key and code secret (only when the state is lost)
 *
 * Each environment's state (its Creem key, signing key, code secret, webhook secret, staging's mail list) lives in one
 * private file outside any checkout, `~/.config/terno/<env>.json` (review #3: every worktree deploys the same one). The
 * signing key's public half goes to `<env>-public-key.json` (committed: the app trusts the environment's entitlements with
 * it), written only once a deploy has succeeded. It checks that wrangler.jsonc names the environment's own Worker,
 * account, address and database and the Worker's own rule accepts the configuration, applies the D1 migrations and checks
 * none is left, deploys the code with its secrets in one step (a private temporary file, removed after, whatever
 * happens), waits for the new version to serve at the address, and runs the smoke without waiting for a payment. No
 * secret is printed.
 */
import { spawnSync } from "node:child_process";
import { Resolver } from "node:dns";
import { lookup } from "node:dns/promises";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { get as httpsGet } from "node:https";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { newSigningKey, signEntitlement, verifyEntitlement } from "@terno/cloud-protocol";
import { dotEnvFile, TERNO_DSN, withDotEnv } from "../../../scripts/release-env.mjs";
import { configProblem } from "../src/config.ts";
import { ENVIRONMENTS, parseWranglerConfig, stateFileOf, wranglerProblem } from "./environments.mjs";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const AI_KEYS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "JEV_API_KEY"];
const CONFIG = join(cwd, "wrangler.jsonc");

const { values } = parseArgs({
  // `pnpm deploy:staging -- --flag` passes the "--" through
  args: process.argv.slice(2).filter((a) => a !== "--"),
  options: {
    env: { type: "string" },
    "creem-key-file": { type: "string" },
    "webhook-secret-file": { type: "string" },
    "env-file": { type: "string" },
    "allow-email": { type: "string", multiple: true },
    "disallow-email": { type: "string", multiple: true },
    "new-identity": { type: "boolean", default: false },
  },
});
const target = values.env;

function fail(message) {
  console.error(`deploy:${target ?? "?"}: ${message}`);
  process.exit(1);
}
const say = (message) => console.log(`deploy:${target}: ${message}`);
if (target !== "staging" && target !== "production") fail("usage: deploy.mjs --env staging|production");
const ENV = ENVIRONMENTS[target];
const ORIGIN = `https://${ENV.route}`;
const PUBLIC_KEY_FILE = join(cwd, ENV.publicKeyFile);
const staging = target === "staging";
if (!staging && (values["allow-email"] || values["disallow-email"])) fail("--allow-email and --disallow-email are staging's: production mails anyone");

const readSecret = (path, what) => {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return fail(`can't read ${what}`);
  }
};

/** The .env with the AI keys: this checkout's, else the main checkout's (`dotEnvFile`, shared with every script). */
const defaultEnvFile = () => dotEnvFile(resolve(cwd, "../.."));

// review #1: wrangler.jsonc must name the environment's own Worker, account, address and database, before anything
const config = parseWranglerConfig(readFileSync(CONFIG, "utf8"));
const wranglerIssue = wranglerProblem(config, target);
if (wranglerIssue) fail(`${wranglerIssue}; refusing to touch anything`);
const vars = config.env[target].vars;

// the environment's state, one file for every checkout; a worktree's older copy of staging's moves there once
const stateFile = stateFileOf(target);
mkdirSync(dirname(stateFile), { recursive: true, mode: 0o700 });
const legacy = join(cwd, ".staging.json");
if (staging && !existsSync(stateFile) && existsSync(legacy)) renameSync(legacy, stateFile);
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : {};
if (values["creem-key-file"]) state.creemKey = readSecret(values["creem-key-file"], "the Creem key file");
const key = state.creemKey ?? "";
if (/\s/.test(key)) fail("the Creem key has whitespace in it");
if (ENV.live ? !key.startsWith("creem_") || key.startsWith("creem_test_") : !key.startsWith("creem_test_")) {
  fail(ENV.live ? "production needs Creem's LIVE key (creem_…, not creem_test_…): pass --creem-key-file <path>" : "staging needs Creem's TEST key (creem_test_…): pass --creem-key-file <path>");
}
if (values["webhook-secret-file"]) state.webhookSecret = readSecret(values["webhook-secret-file"], "the webhook secret file");
// plan 340: the live products made for production (kept in its state when they were made) are the ones the config sells
if (ENV.live && state.products && (state.products.month !== vars.CREEM_PRODUCT_ID || state.products.year !== vars.CREEM_PRODUCT_ID_YEARLY)) {
  fail("wrangler.jsonc's live product ids aren't the ones made for production (its state's products)");
}
if (!state.signing) {
  // review #3: an environment that has a signing key the app trusts never gets a new one by accident
  if (existsSync(PUBLIC_KEY_FILE) && !values["new-identity"]) fail(`${target}'s state (${stateFile}) has no signing key, but ${target} already has one (${ENV.publicKeyFile}). Restore that file, or pass --new-identity to make new ones (the app must then trust the new public key).`);
  const made = await newSigningKey();
  state.signing = { keyId: `${target}-${new Date().toISOString().slice(0, 10)}`, ...made };
}
state.codeHmac ??= Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
if (staging) {
  // the addresses that get real sign-in mail on staging: kept here, never in the repo
  const allowed = new Set(state.signInAllow ?? []);
  for (const a of values["allow-email"] ?? []) {
    const email = a.trim().toLowerCase();
    if (!/^[^\s@,]+@[^\s@,]+\.[a-z]{2,}$/.test(email)) fail(`not an address: ${a}`);
    allowed.add(email);
  }
  for (const a of values["disallow-email"] ?? []) allowed.delete(a.trim().toLowerCase());
  state.signInAllow = [...allowed].sort();
}
// plan 340 (Codex's critique, 4): the signing identity is checked before it's kept: what it signs, its public half verifies
const now = Date.now();
const probe = await signEntitlement({ v: 1, keyId: state.signing.keyId, accountId: "deploy-check", plan: "pro", status: "active", periodEnd: now, graceUntil: now + 60_000, renews: false, issuedAt: now }, state.signing.privateKey);
if (!(await verifyEntitlement(probe, [{ keyId: state.signing.keyId, publicKey: state.signing.publicKey }], now)).ok) fail(`${target}'s signing key and its public half don't match; nothing was deployed`);
// ...and written whole or not at all (a crash mid-write never leaves half a state)
const tempState = `${stateFile}.${process.pid}.tmp`;
writeFileSync(tempState, JSON.stringify(state, null, 2), { mode: 0o600 });
chmodSync(tempState, 0o600);
renameSync(tempState, stateFile);

const envFile = values["env-file"] ? resolve(process.cwd(), values["env-file"]) : defaultEnvFile();
const dotenv = existsSync(envFile) ? withDotEnv({}, envFile) : {};
const ai = Object.fromEntries(AI_KEYS.filter((k) => dotenv[k]).map((k) => [k, dotenv[k]]));
if (!Object.keys(ai).length) fail(`no AI keys in ${envFile} (pass --env-file)`);
// plan 340 (Codex's critique, 8): Pro's routing uses all three, so production never goes up with one missing
if (ENV.live) for (const k of AI_KEYS) if (!ai[k]) fail(`${k} is missing from ${envFile}: production needs every provider Pro routes to`);

const secrets = {
  CREEM_API_KEY: state.creemKey,
  SIGNING_KEY: state.signing.privateKey,
  SIGNING_KEY_ID: state.signing.keyId,
  CODE_HMAC_SECRET: state.codeHmac,
  ...(state.webhookSecret ? { CREEM_WEBHOOK_SECRET: state.webhookSecret } : {}),
  ...(staging ? { SIGN_IN_ALLOW: state.signInAllow.join(",") } : {}),
  // plan 303: the server's bugs to the `terno` Sentry project, set on every deploy (TERNO_SENTRY_DSN overrides it, and
  // empty turns reports off: "off" isn't a DSN, so nothing is sent)
  SENTRY_DSN: (process.env.TERNO_SENTRY_DSN ?? TERNO_DSN) || "off",
  ...ai,
};

// the Worker's own rule must accept its vars with the secrets
const problem = configProblem({ ...vars, ...secrets });
if (problem) fail(`refusing to deploy: ${problem}`);

// plan 340 (Codex's critique, 2): the products sold are Creem's, in this environment's mode, active, recurring and billed
// as the catalog says; production's also at the price the app shows before it reads the catalog ($15, $144)
const PRODUCTS = [
  { id: vars.CREEM_PRODUCT_ID, period: "every-month", cents: 1500 },
  { id: vars.CREEM_PRODUCT_ID_YEARLY, period: "every-year", cents: 14_400 },
];
for (const want of PRODUCTS) {
  let product;
  try {
    const res = await fetch(`${vars.CREEM_BASE_URL}/v1/products?product_id=${encodeURIComponent(want.id)}`, { headers: { "x-api-key": state.creemKey }, redirect: "manual", signal: AbortSignal.timeout(15_000) });
    if (res.status !== 200) fail(`Creem answered ${res.status} for ${want.id}`);
    product = await res.json();
  } catch (error) {
    fail(`Creem couldn't be asked about ${want.id} (${error.cause?.code ?? error.name})`);
  }
  const mode = ENV.live ? product.mode === "prod" : product.mode === "test" || product.mode === "sandbox";
  const billed = product.status === "active" && product.billing_type === "recurring" && product.billing_period === want.period;
  const priced = !ENV.live || (product.price === want.cents && product.currency === "USD");
  if (product.id !== want.id || !mode || !billed || !priced) fail(`${want.id} isn't an active ${want.period} product in Creem's ${ENV.live ? "live" : "test"} mode${ENV.live ? ` at ${want.cents} cents USD` : ""}`);
}
say("Creem's products checked.");

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
// review #1 and #2: nothing in the environment picks another account or Worker, and wrangler never logs what it uploads
for (const k of Object.keys(env)) if (k === "CLOUDFLARE_ACCOUNT_ID" || k === "CF_ACCOUNT_ID" || k.startsWith("WRANGLER_")) delete env[k];
env.WRANGLER_LOG_SANITIZE = "true";
const wrangler = (args, o = {}) => spawnSync("wrangler", [...args, "--config", CONFIG, "--env", target], { cwd, env, encoding: "utf8", ...o });

say(`applying migrations to the ${target} database…`);
const applied = wrangler(["d1", "migrations", "apply", "DB", "--remote"], { stdio: "inherit" });
if (applied.status !== 0) fail("the migrations didn't apply");
// revision 3: a declined prompt returns normally, so check nothing is left
const pending = wrangler(["d1", "migrations", "list", "DB", "--remote"]);
if (pending.status !== 0 || !/No migrations to apply/i.test(`${pending.stdout}${pending.stderr}`)) fail(`migrations are still pending on ${target}`);

say("deploying the code with its secrets…");
const dir = mkdtempSync(join(tmpdir(), `terno-${target}-`));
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
const HOST = ENV.route;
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
say(`waiting for ${ORIGIN} to serve version ${version}…`);
await waitFor(`${ORIGIN} didn't answer`, answers, 10);
const resolvesHere = () => lookup(HOST).then(() => true, () => false);
if (!(await resolvesHere())) {
  say(`${ORIGIN} is serving; this machine's DNS still remembers the name as missing (up to 30 minutes after it was first looked up). The smoke runs once it clears.`);
  await waitFor("this machine's DNS didn't clear", resolvesHere, 35);
}
await waitFor(`${ORIGIN} didn't serve version ${version} here`, serving(undefined), 5);

say(`smoke (an install and a checkout${ENV.live ? " in Creem's live mode, left unpaid" : ""}; no payment awaited)…`);
// production's: one monthly checkout and nothing printed of it (Codex's critique, 11)
const smoke = spawnSync(process.execPath, [join(cwd, "scripts/smoke.mjs"), "--origin", ORIGIN, "--no-wait", ...(ENV.live ? ["--live"] : [])], { cwd, env, stdio: "inherit" });
if (smoke.status !== 0) fail("the smoke failed");
say(`done. ${ORIGIN} is serving.${state.webhookSecret ? "" : " Creem's webhook isn't set up yet: register it and rerun with --webhook-secret-file."}`);
if (staging) say(`real sign-in mail goes to ${state.signInAllow.length} address${state.signInAllow.length === 1 ? "" : "es"} (--allow-email adds one); @example.com stays in the outbox.`);
