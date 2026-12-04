/**
 * `pnpm --filter @terno/cloud admin` (plan 301 revision 9): opens the local admin page signed in. It reads the running
 * dev server's secret and address (written by `dev.mjs`, readable by this user only) and makes a one-time code that
 * works for a minute: the secret itself never goes into a URL.
 */
import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";

// one pair of files per running server, by port: --port picks one when several run (a dev and a mock run side by side)
const dir = new URL("../", import.meta.url);
// `pnpm … admin -- --port 8790` passes the "--" through
// --path: the admin page to land on (plan 305: `pnpm admin:demo` opens /admin/usage); the Worker takes only its own pages
const { values } = parseArgs({ args: process.argv.slice(2).filter((a) => a !== "--"), options: { port: { type: "string" }, path: { type: "string" } } });
const ports = readdirSync(dir)
  .map((f) => /^\.dev-admin-(\d+)\.json$/.exec(f)?.[1])
  .filter(Boolean);
if (!ports.length) {
  console.error("admin: no local server is running. Start one with pnpm --filter @terno/cloud dev (or dev:mock for mock data).");
  process.exit(1);
}
if (!values.port && ports.length > 1) {
  console.error(`admin: several local servers are running (ports ${ports.join(", ")}). Pick one: pnpm --filter @terno/cloud admin -- --port <port>`);
  process.exit(1);
}
const port = values.port ?? ports[0];
const vars = new URL(`.dev-admin-${port}.vars`, dir);
const info = new URL(`.dev-admin-${port}.json`, dir);
if (!existsSync(vars) || !existsSync(info)) {
  console.error(`admin: no local server is running on port ${port}.`);
  process.exit(1);
}
const token = /^ADMIN_TOKEN=(.+)$/m.exec(readFileSync(vars, "utf8"))?.[1]?.trim();
const { origin, mock } = JSON.parse(readFileSync(info, "utf8"));
if (!token || !origin) {
  console.error("admin: the running server's admin details are unreadable; restart it.");
  process.exit(1);
}

/** the same signature the Worker checks: `<expiry>.<HMAC-SHA256(token, "admin-login:<expiry>")>` */
function loginCode(secret, expiry) {
  return `${expiry}.${createHmac("sha256", secret).update(`admin-login:${expiry}`).digest("hex")}`;
}

const url = `${origin}/admin/login?code=${encodeURIComponent(loginCode(token, Date.now() + 60_000))}${values.path ? `&next=${encodeURIComponent(values.path)}` : ""}`;
const opened = process.platform === "darwin" ? spawnSync("open", [url]) : process.platform === "win32" ? spawnSync("cmd", ["/c", "start", "", url]) : spawnSync("xdg-open", [url]);
if (opened.status !== 0) console.log(`Open this within a minute (it works once): ${url}`);
else console.log(`admin: opened ${origin}${values.path ?? "/admin"}${mock ? " (mock data)" : ""}. The link works once, within a minute.`);
