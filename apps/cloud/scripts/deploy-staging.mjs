/**
 * `pnpm --filter @terno/cloud deploy:staging` (plan 302): deploys the Pro server to cloud.staging.terno.app, Creem's test
 * mode only.
 *
 *   --creem-key-file <path>      a file holding Creem's TEST key (needed once; kept in .staging.json after)
 *   --webhook-secret-file <path> Creem's webhook signing secret for the staging endpoint (once it's registered)
 *   --env-file <path>            where the AI keys are (default: this checkout's .env, else the main checkout's)
 *   --allow-email <address>      an address that gets real sign-in mail on staging (repeatable; kept in .staging.json)
 *   --disallow-email <address>   takes one off that list
 *
 * It makes staging's own signing key and code secret on the first run and keeps them, with the Creem key, in
 * `.staging.json` (this user only, gitignored); the signing key's public half goes to `staging-public-key.json`
 * (committed: the app trusts staging's entitlements with it). Then it checks the configuration with the Worker's own rule,
 * applies the D1 migrations and checks none is left, deploys the code with its secrets in one step (a private temporary
 * file, removed after), waits for HTTPS on the custom domain, and runs the smoke without waiting for a payment. No secret
 * is printed. Rerunning deploys new code with the same secrets; there's no blanket rotation (plan 302 revision 12).
 */
import { spawnSync } from "node:child_process";
import { Resolver } from "node:dns";
import { lookup } from "node:dns/promises";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { get as httpsGet } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { newSigningKey } from "@terno/cloud-protocol";
import { withDotEnv } from "../../../scripts/release-env.mjs";
import { configProblem } from "../src/config.ts";

const here = new URL("../", import.meta.url);
const cwd = fileURLToPath(here);
const ORIGIN = "https://cloud.staging.terno.app";
const AI_KEYS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "JEV_API_KEY"];

const { values } = parseArgs({
  // `pnpm deploy:staging -- --flag` passes the "--" through
  args: process.argv.slice(2).filter((a) => a !== "--"),
  options: {
    "creem-key-file": { type: "string" },
    "webhook-secret-file": { type: "string" },
    "env-file": { type: "string" },
    "allow-email": { type: "string", multiple: true },
    "disallow-email": { type: "string", multiple: true },
  },
});

/**
 * The .env with the AI keys: this checkout's, else the main checkout's (a git worktree has no .env of its own). The
 * main checkout is the parent of git's common directory.
 */
function defaultEnvFile() {
  const own = new URL("../../.env", here);
  if (existsSync(own)) return own;
  const common = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: fileURLToPath(here), encoding: "utf8" });
  if (common.status === 0) {
    const main = new URL("../.env", `file://${common.stdout.trim()}/`);
    if (existsSync(main)) return main;
  }
  return own;
}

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

// staging's own secrets, kept for the next deploy
const stateFile = new URL(".staging.json", here);
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : {};
if (values["creem-key-file"]) state.creemKey = readSecret(values["creem-key-file"], "the Creem key file");
if (!state.creemKey?.startsWith("creem_test_") || /\s/.test(state.creemKey)) fail("staging needs Creem's TEST key (creem_test_…): pass --creem-key-file <path>");
if (values["webhook-secret-file"]) state.webhookSecret = readSecret(values["webhook-secret-file"], "the webhook secret file");
if (!state.signing) {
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
writeFileSync(new URL("staging-public-key.json", here), `${JSON.stringify([{ keyId: state.signing.keyId, publicKey: state.signing.publicKey }], null, 2)}\n`);

const envFile = values["env-file"] ? new URL(values["env-file"], `file://${process.cwd()}/`) : defaultEnvFile();
const dotenv = existsSync(envFile) ? withDotEnv({}, envFile) : {};
const ai = Object.fromEntries(AI_KEYS.filter((k) => dotenv[k]).map((k) => [k, dotenv[k]]));
if (!Object.keys(ai).length) fail(`no AI keys in ${fileURLToPath(envFile)} (pass --env-file)`);

const secrets = {
  CREEM_API_KEY: state.creemKey,
  SIGNING_KEY: state.signing.privateKey,
  SIGNING_KEY_ID: state.signing.keyId,
  CODE_HMAC_SECRET: state.codeHmac,
  ...(state.webhookSecret ? { CREEM_WEBHOOK_SECRET: state.webhookSecret } : {}),
  SIGN_IN_ALLOW: state.signInAllow.join(","),
  ...ai,
};

// the staging vars, read from wrangler.jsonc, with the secrets: the Worker's own rule must accept them
const config = JSON.parse(readFileSync(new URL("wrangler.jsonc", here), "utf8").replace(/^\s*\/\/.*$/gm, ""));
const problem = configProblem({ ...config.env.staging.vars, ...secrets });
if (problem) fail(`refusing to deploy: ${problem}`);

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const wrangler = (args, o = {}) => spawnSync("wrangler", args, { cwd, env, encoding: "utf8", ...o });

console.log("deploy:staging: applying migrations to the staging database…");
const applied = wrangler(["d1", "migrations", "apply", "DB", "--remote", "--env", "staging"], { stdio: "inherit" });
if (applied.status !== 0) fail("the migrations didn't apply");
// revision 3: a declined prompt returns normally, so check nothing is left
const pending = wrangler(["d1", "migrations", "list", "DB", "--remote", "--env", "staging"]);
if (pending.status !== 0 || !/No migrations to apply/i.test(`${pending.stdout}${pending.stderr}`)) fail("migrations are still pending on staging");

console.log("deploy:staging: deploying the code with its secrets…");
const dir = mkdtempSync(join(tmpdir(), "terno-staging-"));
const secretsFile = join(dir, "secrets.json");
try {
  writeFileSync(secretsFile, JSON.stringify(secrets), { mode: 0o600 });
  const deployed = wrangler(["deploy", "--env", "staging", "--secrets-file", secretsFile], { stdio: "inherit" });
  if (deployed.status !== 0) fail("wrangler deploy failed");
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// revision 2: the custom domain's DNS record and certificate can take a few minutes the first time. Asked through a
// public resolver: this machine's may still hold "no such name" from before the record existed (terno.app caches that
// for 30 minutes), which says nothing about the deploy.
const HOST = new URL(ORIGIN).hostname;
const publicDns = new Resolver();
publicDns.setServers(["1.1.1.1", "1.0.0.1"]);
const lookupPublic = (hostname, options, callback) =>
  publicDns.resolve4(hostname, (error, addresses) => (error ? callback(error) : options.all ? callback(null, addresses.map((address) => ({ address, family: 4 }))) : callback(null, addresses[0], 4)));
/** the Worker's own 404 for a route that doesn't exist: it's deployed and serving at its address */
const answers = () =>
  new Promise((resolve) => {
    const req = httpsGet(`${ORIGIN}/v1/not-a-route`, { lookup: lookupPublic, timeout: 10_000 }, (res) => {
      res.resume();
      resolve(res.statusCode === 404 && Boolean(res.headers["x-request-id"]));
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(false));
  });
const waitFor = async (what, check, minutes) => {
  const deadline = Date.now() + minutes * 60_000;
  while (!(await check())) {
    if (Date.now() > deadline) fail(`${what} within ${minutes} minutes`);
    await new Promise((r) => setTimeout(r, 5_000));
  }
};
console.log(`deploy:staging: waiting for ${ORIGIN} over HTTPS…`);
await waitFor(`${ORIGIN} didn't answer`, answers, 10);
const resolvesHere = () => lookup(HOST).then(() => true, () => false);
if (!(await resolvesHere())) {
  console.log(`deploy:staging: ${ORIGIN} is serving; this machine's DNS still remembers the name as missing (up to 30 minutes after it was first looked up). The smoke runs once it clears.`);
  await waitFor("this machine's DNS didn't clear", resolvesHere, 35);
}

console.log("deploy:staging: smoke (an install and a checkout; no payment awaited)…");
const smoke = spawnSync(process.execPath, [fileURLToPath(new URL("scripts/smoke.mjs", here)), "--origin", ORIGIN, "--no-wait"], { cwd, env, stdio: "inherit" });
if (smoke.status !== 0) fail("the smoke failed");
console.log(`deploy:staging: done. ${ORIGIN} is serving.${state.webhookSecret ? "" : " Creem's webhook isn't set up yet: register it and rerun with --webhook-secret-file."}`);
console.log(`deploy:staging: real sign-in mail goes to ${state.signInAllow.length} address${state.signInAllow.length === 1 ? "" : "es"} (--allow-email adds one); @example.com stays in the outbox.`);
