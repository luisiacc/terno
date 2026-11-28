/**
 * `pnpm --filter @terno/cloud deploy:staging` (plan 302): deploys the Pro server to cloud.staging.terno.app, Creem's test
 * mode only.
 *
 *   --creem-key-file <path>      a file holding Creem's TEST key (needed once; kept in .staging.json after)
 *   --webhook-secret-file <path> Creem's webhook signing secret for the staging endpoint (once it's registered)
 *   --env-file <path>            where the AI keys are (default: the repo's .env)
 *
 * It makes staging's own signing key and code secret on the first run and keeps them, with the Creem key, in
 * `.staging.json` (this user only, gitignored); the signing key's public half goes to `staging-public-key.json`
 * (committed: the app trusts staging's entitlements with it). Then it checks the configuration with the Worker's own rule,
 * applies the D1 migrations and checks none is left, deploys the code with its secrets in one step (a private temporary
 * file, removed after), waits for HTTPS on the custom domain, and runs the smoke without waiting for a payment. No secret
 * is printed. Rerunning deploys new code with the same secrets; there's no blanket rotation (plan 302 revision 12).
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const { values } = parseArgs({ options: { "creem-key-file": { type: "string" }, "webhook-secret-file": { type: "string" }, "env-file": { type: "string" } } });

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
writeFileSync(stateFile, JSON.stringify(state, null, 2), { mode: 0o600 });
chmodSync(stateFile, 0o600);
writeFileSync(new URL("staging-public-key.json", here), `${JSON.stringify([{ keyId: state.signing.keyId, publicKey: state.signing.publicKey }], null, 2)}\n`);

const envFile = values["env-file"] ? new URL(values["env-file"], `file://${process.cwd()}/`) : new URL("../../.env", here);
const dotenv = existsSync(envFile) ? withDotEnv({}, envFile) : {};
const ai = Object.fromEntries(AI_KEYS.filter((k) => dotenv[k]).map((k) => [k, dotenv[k]]));
if (!Object.keys(ai).length) fail(`no AI keys in ${fileURLToPath(envFile)} (pass --env-file)`);

const secrets = {
  CREEM_API_KEY: state.creemKey,
  SIGNING_KEY: state.signing.privateKey,
  SIGNING_KEY_ID: state.signing.keyId,
  CODE_HMAC_SECRET: state.codeHmac,
  ...(state.webhookSecret ? { CREEM_WEBHOOK_SECRET: state.webhookSecret } : {}),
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

// revision 2: the custom domain's certificate can take a few minutes the first time
console.log(`deploy:staging: waiting for ${ORIGIN} over HTTPS…`);
const deadline = Date.now() + 10 * 60_000;
for (;;) {
  try {
    const res = await fetch(`${ORIGIN}/v1/not-a-route`, { redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (res.status === 404 && res.headers.get("x-request-id")) break;
  } catch {
    // not reachable yet
  }
  if (Date.now() > deadline) fail(`${ORIGIN} didn't answer within 10 minutes`);
  await new Promise((r) => setTimeout(r, 5_000));
}

console.log("deploy:staging: smoke (an install and a checkout; no payment awaited)…");
const smoke = spawnSync(process.execPath, [fileURLToPath(new URL("scripts/smoke.mjs", here)), "--origin", ORIGIN, "--no-wait"], { cwd, env, stdio: "inherit" });
if (smoke.status !== 0) fail("the smoke failed");
console.log(`deploy:staging: done. ${ORIGIN} is serving.${state.webhookSecret ? "" : " Creem's webhook isn't set up yet: register it and rerun with --webhook-secret-file."}`);
