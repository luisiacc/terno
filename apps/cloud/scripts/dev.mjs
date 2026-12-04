/**
 * `pnpm --filter @terno/cloud dev` (plan 298 §1): the Worker on 127.0.0.1:8789 with its local D1, after checking that
 * .dev.vars is test mode (the Worker refuses every request otherwise too) and applying the migrations locally. When 8789
 * is taken (on 127.0.0.1 or ::1), the next free port is used, with Creem's return address on it too.
 *
 * Plan 301: each run makes a fresh admin secret, kept in a private env file (never an argument), for
 * `pnpm --filter @terno/cloud admin` to sign in with. `--mock` (`pnpm --filter @terno/cloud dev:mock`) runs on a separate
 * local database, emptied and filled with mock data first, so nothing done there reaches the real test-mode rows. Plan
 * 305: one mock database per run (`.wrangler/mock-<pid>`), removed when the run ends, so two mock runs (a `dev:mock`
 * and `pnpm admin:demo`) never share or wipe one.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { devConfigProblem } from "../src/config.ts";
import { DEFAULT_PORT, devPort, holdIpv6 } from "./dev-port.mjs";
import { readDevVars } from "./dev-vars-file.mjs";
import { mockSql } from "./mock-data.mjs";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const varsFile = new URL("../.dev.vars", import.meta.url);
if (!existsSync(varsFile)) {
  console.error("dev: apps/cloud/.dev.vars is missing. Run: pnpm --filter @terno/cloud setup:dev -- --creem-key-file <path>");
  process.exit(1);
}
const problem = devConfigProblem(readDevVars(varsFile));
if (problem) {
  console.error(`dev: refusing to start: ${problem}`);
  process.exit(1);
}

const mock = process.argv.includes("--mock");

let port;
let ipv6;
try {
  port = await devPort();
  ipv6 = await holdIpv6(port);
} catch (error) {
  console.error(`dev: ${error.message}. Stop what holds ${port ?? DEFAULT_PORT}, or free a port after it.`);
  process.exit(1);
}

const MOCK_DIR = `.wrangler/mock-${process.pid}`;
const mockDir = new URL(`../${MOCK_DIR}`, import.meta.url);
const persist = mock ? ["--persist-to", MOCK_DIR] : [];

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const wrangler = (args, o = {}) => ["wrangler", args, { cwd, env, stdio: "inherit", ...o }];
const failed = (status) => {
  ipv6?.close();
  if (mock) rmSync(mockDir, { recursive: true, force: true });
  process.exit(status ?? 1);
};
if (mock) rmSync(mockDir, { recursive: true, force: true });
const migrated = spawnSync(...wrangler(["d1", "migrations", "apply", "DB", "--local", ...persist]));
if (migrated.status !== 0) failed(migrated.status);
if (mock) {
  const seedFile = new URL(`../${MOCK_DIR}/seed.sql`, import.meta.url);
  mkdirSync(new URL(".", seedFile), { recursive: true });
  writeFileSync(seedFile, mockSql(Date.now()));
  const seeded = spawnSync(...wrangler(["d1", "execute", "DB", "--local", ...persist, "--file", fileURLToPath(seedFile)], { stdio: ["ignore", "ignore", "inherit"] }));
  if (seeded.status !== 0) failed(seeded.status);
  console.log(`dev: mock data loaded into a separate local database (${MOCK_DIR}, removed when this stops); the real test-mode data is untouched.`);
}
if (port !== DEFAULT_PORT) {
  console.log(
    `dev: port ${DEFAULT_PORT} is taken, so the Worker runs on ${port}. Start the app with TERNO_CLOUD_URL=http://127.0.0.1:${port}` +
      ` and smoke-test with: pnpm --filter @terno/cloud smoke --origin http://127.0.0.1:${port}`,
  );
}
// plan 301: this run's admin secret, readable by this user only, gone when the run ends; one pair per port, so a dev and
// a mock run side by side keep their own (review #8)
const adminVars = new URL(`../.dev-admin-${port}.vars`, import.meta.url);
const adminInfo = new URL(`../.dev-admin-${port}.json`, import.meta.url);
writeFileSync(adminVars, `ADMIN_TOKEN=${randomBytes(32).toString("base64url")}\n`, { mode: 0o600 });
// plan 305: `pid` tells `pnpm admin:demo` which of the running servers is the one it started
writeFileSync(adminInfo, JSON.stringify({ origin: `http://localhost:${port}`, mock, pid: process.pid }), { mode: 0o600 });
const cleanup = () => {
  rmSync(adminVars, { force: true });
  rmSync(adminInfo, { force: true });
  if (mock) rmSync(mockDir, { recursive: true, force: true });
};
console.log(`dev: the admin page is at http://localhost:${port}/admin. Open it signed in with: pnpm --filter @terno/cloud admin${port === DEFAULT_PORT ? "" : ` -- --port ${port}`}`);

// wrangler.jsonc pins the host (127.0.0.1); --var outranks the env files, so Creem returns the browser to this port.
// Nothing here can deploy or reach Cloudflare's account.
const child = spawn(
  ...wrangler(["dev", "--local", ...persist, "--port", String(port), "--env-file", ".dev.vars", "--env-file", `.dev-admin-${port}.vars`, "--var", `PUBLIC_ORIGIN:http://localhost:${port}`]),
);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => {
  ipv6?.close();
  cleanup();
  process.exit(code ?? 0);
});
