/**
 * `pnpm --filter @terno/cloud last-code <email>` (plan 298 revision 4): the latest sign-in code the local Worker
 * "mailed" to an address, read from the local D1's dev outbox (the Worker never prints codes).
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const email = (process.argv[2] ?? "").trim().toLowerCase();
// only a plain address goes into the query, so it can be quoted safely
if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) {
  console.error("usage: pnpm --filter @terno/cloud last-code <email>");
  process.exit(1);
}
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const sql = `SELECT body, created_at FROM dev_outbox WHERE to_email = '${email}' ORDER BY id DESC LIMIT 1`;
const out = spawnSync("wrangler", ["d1", "execute", "DB", "--local", "--json", "--command", sql], { cwd: fileURLToPath(new URL("../", import.meta.url)), env, encoding: "utf8" });
if (out.status !== 0) {
  console.error("last-code: couldn't read the local D1 (has `pnpm --filter @terno/cloud dev` run once?)");
  process.exit(1);
}
const row = JSON.parse(out.stdout)[0]?.results?.[0];
const code = /\b(\d{6})\b/.exec(row?.body ?? "")?.[1];
if (!code) {
  console.error(`last-code: no code for ${email} yet`);
  process.exit(1);
}
const minutes = Math.round((Date.now() - row.created_at) / 60_000);
console.log(`${code}  (sent ${minutes} min ago; codes last 10 min)`);
