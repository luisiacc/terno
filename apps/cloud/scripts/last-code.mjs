/**
 * `pnpm --filter @terno/cloud last-code <email>` (plan 298 revision 4): the latest sign-in code the local Worker
 * "mailed" to an address, read from the local D1's dev outbox (the Worker never prints codes). With `--env staging`
 * (plan 302), staging's outbox, through the developer's own Cloudflare login.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { env: { type: "string" } } });
const email = (positionals[0] ?? "").trim().toLowerCase();
const staging = values.env === "staging";
// only a plain address goes into the query, so it can be quoted safely
if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) || (values.env && !staging)) {
  console.error("usage: pnpm --filter @terno/cloud last-code [--env staging] <email>");
  process.exit(1);
}
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
// plan 302 review #6: only a code still good (codes last 10 minutes)
const sql = `SELECT body, created_at FROM dev_outbox WHERE to_email = '${email}' AND created_at > ${Date.now() - 10 * 60_000} ORDER BY id DESC LIMIT 1`;
const where = staging ? ["--remote", "--env", "staging"] : ["--local"];
const out = spawnSync("wrangler", ["d1", "execute", "DB", ...where, "--json", "--command", sql], { cwd: fileURLToPath(new URL("../", import.meta.url)), env, encoding: "utf8" });
if (out.status !== 0) {
  console.error(staging ? "last-code: couldn't read staging's D1 (is wrangler signed in?)" : "last-code: couldn't read the local D1 (has `pnpm --filter @terno/cloud dev` run once?)");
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
