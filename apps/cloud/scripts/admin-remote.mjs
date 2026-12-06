/**
 * `pnpm admin:staging` (and `pnpm admin:production`, plan 302): the admin page for a deployed environment, run on this
 * machine. A local Worker on a free loopback port, bound to that environment's own D1 database through wrangler's remote
 * bindings (the developer's Cloudflare login), opened signed in. Nothing is exposed on the environment's public address;
 * the page's header says whose data it is.
 *
 * It uses the environment's private state (~/.config/terno/<env>.json, written by its deploy) for its Creem key (test
 * for staging, live for production: plan 340), so "Read again from Creem" asks the same Creem account. A fresh admin secret each run, in a private temporary env file
 * that's removed when the admin stops (Ctrl-C). It serves the admin and nothing else (the app's routes answer 404).
 * Wrangler's DevTools inspector stays on loopback for this user (the CLI can't turn it off).
 */
import { spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { devPort, holdIpv6 } from "./dev-port.mjs";
import { ENVIRONMENTS, parseWranglerConfig, stateFileOf, wranglerProblem } from "./environments.mjs";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const { values } = parseArgs({ args: process.argv.slice(2).filter((a) => a !== "--"), options: { env: { type: "string" } } });
const target = values.env;

function fail(message) {
  console.error(`admin:${target ?? "?"}: ${message}`);
  process.exit(1);
}
if (target !== "staging" && target !== "production") fail("usage: admin-remote.mjs --env staging|production");

const config = parseWranglerConfig(readFileSync(join(cwd, "wrangler.jsonc"), "utf8"));
// plan 340 (Codex's critique, 1): the same check as the deploy, so the admin is on exactly this environment's database
const problem = wranglerProblem(config, target);
if (problem) fail(`${problem}. Nothing was started.`);
const deployed = config.env[target];
const database = deployed.d1_databases[0];

const stateFile = stateFileOf(target);
if (!existsSync(stateFile)) fail(`${stateFile} is missing: deploy ${target} from this machine first (pnpm deploy:${target}).`);
let state;
try {
  state = JSON.parse(readFileSync(stateFile, "utf8"));
} catch {
  // a parse error would print part of the file (Codex's code review, 11)
  fail(`${stateFile} isn't readable JSON (its contents aren't shown).`);
}
if (!state.signing || !state.codeHmac) fail(`${stateFile} has no signing key yet: deploy ${target} from this machine first (pnpm deploy:${target}).`);
// the local Worker runs as `dev` (the only environment with the admin); production's data takes its live key, which the
// Worker's rule accepts only with ADMIN_TARGET=Production, serving the admin alone
const live = ENVIRONMENTS[target].live;
if (live ? !state.creemKey?.startsWith("creem_") || state.creemKey.startsWith("creem_test_") : !state.creemKey?.startsWith("creem_test_")) fail(`${target}'s Creem key isn't ${live ? "a live" : "a test"} key.`);

const port = await devPort();
const ipv6 = await holdIpv6(port);
const origin = `http://localhost:${port}`;
const name = target === "staging" ? "Staging" : "Production";
const token = randomBytes(32).toString("base64url");

const dir = mkdtempSync(join(tmpdir(), `terno-admin-${target}-`));
let cleaned = false;
/** review #4: once, whatever ends the run (wrangler exiting, failing to start, or a signal) */
const cleanup = () => {
  if (cleaned) return;
  cleaned = true;
  rmSync(dir, { recursive: true, force: true });
  ipv6?.close();
};
const configFile = join(dir, "wrangler.json");
const varsFile = join(dir, "admin.vars");
writeFileSync(
  configFile,
  JSON.stringify({
    name: `terno-cloud-admin-${target}`,
    main: join(cwd, "src/index.ts"),
    compatibility_date: config.compatibility_date,
    compatibility_flags: config.compatibility_flags,
    account_id: deployed.account_id,
    workers_dev: false,
    dev: { ip: "127.0.0.1", port, local_protocol: "http" },
    // the environment's own database, reached remotely: what the admin reads and changes is the real thing
    d1_databases: [{ binding: "DB", database_name: database.database_name, database_id: database.database_id, remote: true }],
  }),
);
const vars = {
  ENVIRONMENT: "dev",
  PUBLIC_ORIGIN: origin,
  CREEM_BASE_URL: deployed.vars.CREEM_BASE_URL,
  CREEM_PRODUCT_ID: deployed.vars.CREEM_PRODUCT_ID,
  // the same catalog as the deployed Worker (Codex's critique, 2)
  CREEM_PRODUCT_ID_YEARLY: deployed.vars.CREEM_PRODUCT_ID_YEARLY ?? "",
  CREEM_API_KEY: state.creemKey,
  CREEM_WEBHOOK_SECRET: state.webhookSecret ?? randomBytes(24).toString("hex"),
  SIGNING_KEY: state.signing.privateKey,
  SIGNING_KEY_ID: state.signing.keyId,
  CODE_HMAC_SECRET: state.codeHmac,
  ADMIN_TOKEN: token,
  ADMIN_TARGET: name,
};
writeFileSync(varsFile, `${Object.entries(vars).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join("\n")}\n`, { mode: 0o600 });

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
for (const k of Object.keys(env)) if (k === "CLOUDFLARE_ACCOUNT_ID" || k === "CF_ACCOUNT_ID" || k.startsWith("WRANGLER_")) delete env[k];
env.WRANGLER_LOG_SANITIZE = "true";

console.log(`admin:${target}: starting the admin on ${origin}, on ${target}'s database…`);
const child = spawn("wrangler", ["dev", "--config", configFile, "--env-file", varsFile, "--port", String(port)], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
let opened = false;
const watch = (chunk) => {
  const text = chunk.toString();
  if (!opened && /Ready on/.test(text)) {
    opened = true;
    const expiry = Date.now() + 60_000;
    const code = `${expiry}.${createHmac("sha256", token).update(`admin-login:${expiry}`).digest("hex")}`;
    const url = `${origin}/admin/login?code=${encodeURIComponent(code)}`;
    const open = spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], { stdio: "ignore" });
    open.on("error", () => console.log(`Open this within a minute (it works once): ${url}`));
    console.log(`admin:${target}: opened ${origin}/admin, on ${target}'s data. Every page says so. Ctrl-C stops it.`);
  }
  if (/\bERROR\b|✘/.test(text)) process.stderr.write(text);
};
child.stdout.on("data", watch);
child.stderr.on("data", watch);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("error", (error) => {
  cleanup();
  fail(`couldn't start wrangler (${error.code ?? error.message})`);
});
child.on("close", (code) => {
  cleanup();
  if (!opened) console.error(`admin:${target}: the local admin didn't start (wrangler exited ${code}).`);
  process.exit(code ?? 0);
});
