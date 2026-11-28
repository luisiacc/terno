/**
 * `pnpm --filter @terno/cloud dev` (plan 298 §1): the Worker on 127.0.0.1:8789 with its local D1, after checking that
 * .dev.vars is test mode (the Worker refuses every request otherwise too) and applying the migrations locally. When 8789
 * is taken (on 127.0.0.1 or ::1), the next free port is used, with Creem's return address on it too.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { configProblem } from "../src/config.ts";
import { DEFAULT_PORT, devPort, holdIpv6 } from "./dev-port.mjs";
import { readDevVars } from "./dev-vars-file.mjs";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const varsFile = new URL("../.dev.vars", import.meta.url);
if (!existsSync(varsFile)) {
  console.error("dev: apps/cloud/.dev.vars is missing. Run: pnpm --filter @terno/cloud setup:dev -- --creem-key-file <path>");
  process.exit(1);
}
const problem = configProblem(readDevVars(varsFile));
if (problem) {
  console.error(`dev: refusing to start: ${problem}`);
  process.exit(1);
}

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const wrangler = (args, o = {}) => ["wrangler", args, { cwd, env, stdio: "inherit", ...o }];
const migrated = spawnSync(...wrangler(["d1", "migrations", "apply", "DB", "--local"]));
if (migrated.status !== 0) process.exit(migrated.status ?? 1);

let port;
let ipv6;
try {
  port = await devPort();
  ipv6 = await holdIpv6(port);
} catch (error) {
  console.error(`dev: ${error.message}. Stop what holds ${port ?? DEFAULT_PORT}, or free a port after it.`);
  process.exit(1);
}
if (port !== DEFAULT_PORT) {
  console.log(
    `dev: port ${DEFAULT_PORT} is taken, so the Worker runs on ${port}. Start the app with TERNO_CLOUD_URL=http://127.0.0.1:${port}` +
      ` and smoke-test with: pnpm --filter @terno/cloud smoke --origin http://127.0.0.1:${port}`,
  );
}
// wrangler.jsonc pins the host (127.0.0.1); --var outranks .dev.vars, so Creem returns the browser to this port.
// Nothing here can deploy or reach Cloudflare's account.
const child = spawn(...wrangler(["dev", "--local", "--port", String(port), "--var", `PUBLIC_ORIGIN:http://localhost:${port}`]));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => {
  ipv6?.close();
  process.exit(code ?? 0);
});
