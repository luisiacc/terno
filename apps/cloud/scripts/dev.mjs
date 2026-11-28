/**
 * `pnpm --filter @terno/cloud dev` (plan 298 §1): the Worker on 127.0.0.1:8789 with its local D1, after checking that
 * .dev.vars is test mode (the Worker refuses every request otherwise too) and applying the migrations locally.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { configProblem } from "../src/config.ts";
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

// wrangler.jsonc pins the address (127.0.0.1:8789); nothing here can deploy or reach Cloudflare's account
const child = spawn(...wrangler(["dev", "--local"]));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 0));
