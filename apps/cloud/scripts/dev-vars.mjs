/**
 * `pnpm --filter @terno/cloud setup:dev -- --creem-key-file <path>` (plan 298 §1): writes apps/cloud/.dev.vars, the
 * local Worker's secrets, and .dev-public-key.json, the public key a dev build of the app trusts. Both are
 * git-ignored. No secret is ever printed: only which names were written.
 *
 *   --creem-key-file <path>  Creem's TEST API key (creem_test_…); required
 *   --product <id>           Creem's test product (default: Terno Pro's)
 *   --product-yearly <id>    Creem's yearly test product (plan 307; default: Terno Pro (yearly)'s)
 *   --env-file <path>        where the developer's AI keys are (default: the repo's .env)
 *   --rotate                 a new signing key and secrets even if .dev.vars has them
 */
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { newSigningKey } from "@terno/cloud-protocol";
import { dotEnvFile, withDotEnv } from "../../../scripts/release-env.mjs";
import { CREEM_TEST_BASE } from "../src/config.ts";
import { readDevVars } from "./dev-vars-file.mjs";

const here = new URL("../", import.meta.url);
const { values } = parseArgs({
  options: {
    "creem-key-file": { type: "string" },
    product: { type: "string", default: "prod_6GGmbR31PwG8GghNUzop5N" },
    "product-yearly": { type: "string", default: "prod_7i6cYKd2eqKkr6K6JHi370" },
    "env-file": { type: "string" },
    rotate: { type: "boolean", default: false },
  },
});

function fail(message) {
  console.error(`setup:dev: ${message}`);
  process.exit(1);
}

if (!values["creem-key-file"]) fail("--creem-key-file <path> is required (a file holding Creem's test API key)");
let creemKey;
try {
  creemKey = readFileSync(values["creem-key-file"], "utf8").trim();
} catch {
  fail("can't read the Creem key file");
}
// test mode only: a live key is refused before anything is written
if (!creemKey.startsWith("creem_test_") || /\s/.test(creemKey)) fail("the key file doesn't hold a Creem TEST key (creem_test_…); nothing was written");
if (!values.product.startsWith("prod_")) fail("--product must be a Creem product id (prod_…)");
if (!values["product-yearly"].startsWith("prod_")) fail("--product-yearly must be a Creem product id (prod_…)");

const varsFile = new URL(".dev.vars", here);
const keyFile = new URL(".dev-public-key.json", here);
const previous = existsSync(varsFile) && !values.rotate ? readDevVars(varsFile) : {};

let signing = previous.SIGNING_KEY && previous.SIGNING_KEY_ID ? { keyId: previous.SIGNING_KEY_ID, privateKey: previous.SIGNING_KEY, publicKey: null } : null;
if (!signing || !existsSync(keyFile)) {
  const made = await newSigningKey();
  signing = { keyId: `dev-${new Date().toISOString().slice(0, 10)}`, ...made };
}

// this checkout's .env, else the main checkout's (a worktree has none of its own)
const envFile = values["env-file"] ? fileURLToPath(new URL(values["env-file"], `file://${process.cwd()}/`)) : dotEnvFile(fileURLToPath(new URL("../../", here)));
const dotenv = existsSync(envFile) ? withDotEnv({}, envFile) : {};
const aiKeys = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "JEV_API_KEY"].filter((name) => dotenv[name]);

const vars = {
  ENVIRONMENT: "dev",
  // Creem's success URL must name a host, not an address; the browser reaches the Worker's 127.0.0.1 through it
  PUBLIC_ORIGIN: "http://localhost:8789",
  CREEM_BASE_URL: CREEM_TEST_BASE,
  CREEM_API_KEY: creemKey,
  CREEM_PRODUCT_ID: values.product,
  CREEM_PRODUCT_ID_YEARLY: values["product-yearly"],
  // Creem signs webhooks with the store's secret; locally nothing delivers them unless tunnelled, so a placeholder
  // the tests and a tunnel can share (replace it with the dashboard's when one is registered)
  CREEM_WEBHOOK_SECRET: previous.CREEM_WEBHOOK_SECRET ?? `whsec_dev_${randomBytes(24).toString("hex")}`,
  SIGNING_KEY: signing.privateKey,
  SIGNING_KEY_ID: signing.keyId,
  CODE_HMAC_SECRET: previous.CODE_HMAC_SECRET ?? randomBytes(32).toString("base64url"),
  ...Object.fromEntries(aiKeys.map((name) => [name, dotenv[name]])),
};
for (const [name, value] of Object.entries(vars)) if (/["\n\r]/.test(value)) fail(`${name} can't be written as a .dev.vars value`);

writeFileSync(varsFile, `# Written by \`pnpm --filter @terno/cloud setup:dev\` (plan 298). Secrets: never commit, never share.\n${Object.entries(vars).map(([k, v]) => `${k}="${v}"`).join("\n")}\n`, { mode: 0o600 });
chmodSync(varsFile, 0o600);
if (signing.publicKey) writeFileSync(keyFile, `${JSON.stringify({ keyId: signing.keyId, publicKey: signing.publicKey }, null, 2)}\n`);

console.log(`Wrote apps/cloud/.dev.vars (${Object.keys(vars).join(", ")})`);
console.log(signing.publicKey ? `Wrote apps/cloud/.dev-public-key.json (signing key ${signing.keyId}, new)` : `Kept signing key ${signing.keyId} and apps/cloud/.dev-public-key.json`);
if (!aiKeys.length) console.log(`No AI keys found in ${envFile}: the relay answers 503 until .env has ANTHROPIC_API_KEY, OPENAI_API_KEY or JEV_API_KEY (or pass --env-file).`);
