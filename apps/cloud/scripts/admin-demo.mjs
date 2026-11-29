/**
 * `pnpm admin:demo` (plan 305): the admin on mock data, opened at the usage dashboard. It starts the local Worker on its
 * own mock database (`dev.mjs --mock`: fictional users and a year of AI totals, on this machine only, never staging or
 * production), waits until it answers, opens /admin/usage signed in, and on Ctrl-C stops the server it started (by its
 * own PID), which removes that mock database.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dir = new URL("../", import.meta.url);
const cwd = fileURLToPath(dir);
/** the servers already running when this starts: the one it starts is the new one */
const running = () => new Set(readdirSync(dir).filter((f) => /^\.dev-admin-\d+\.json$/.test(f)));
const before = running();

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
// one process (tsx loaded into node), so its PID is the server's own launcher and nothing else
const server = spawn(process.execPath, ["--import", "tsx", "scripts/dev.mjs", "--mock"], { cwd, env, stdio: "inherit" });
let stopping = false;
const stop = (signal) => {
  if (stopping) return;
  stopping = true;
  if (server.exitCode === null) server.kill(signal);
};
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stop(signal));
server.on("exit", (code) => process.exit(stopping ? 0 : (code ?? 1)));

/** its admin file once it's written: the port, and that it's the mock run */
async function started() {
  const end = Date.now() + 120_000;
  while (Date.now() < end) {
    if (server.exitCode !== null) return null;
    for (const f of running()) {
      if (before.has(f)) continue;
      const info = new URL(f, dir);
      if (!existsSync(info)) continue;
      try {
        const { origin, mock } = JSON.parse(readFileSync(info, "utf8"));
        if (mock) return { origin, port: /(\d+)/.exec(f)[1] };
      } catch {
        // written a moment from now
      }
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

/** answering HTTP: the admin file is written before wrangler listens */
async function answering(origin) {
  const end = Date.now() + 120_000;
  while (Date.now() < end && server.exitCode === null) {
    try {
      const res = await fetch(`${origin}/admin`, { redirect: "manual", signal: AbortSignal.timeout(2_000) });
      await res.body?.cancel();
      return true;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  return false;
}

const at = await started();
if (!at || !(await answering(at.origin))) {
  console.error("admin:demo: the mock server didn't come up. Its output is above.");
  stop("SIGTERM");
} else {
  spawnSync(process.execPath, ["scripts/admin.mjs", "--port", at.port, "--path", "/admin/usage"], { cwd, env, stdio: "inherit" });
  console.log("admin:demo: running on mock data. Ctrl-C stops it and removes the mock database.");
}
