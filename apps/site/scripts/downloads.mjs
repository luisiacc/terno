// `pnpm downloads [--days=30] [--preview | --local]` (plan 363): what the site's download buttons sent where, from D1,
// beside GitHub's own count of each file. Production by default; --preview reads the preview Worker's database, --local
// the one `pnpm --filter @terno/site preview` uses. Holds no one's details: the tallies are counts by kind.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GITHUB_JQ, downloadsQuery, formatReport, githubCounts, sinceDay } from "../src/downloads-report.mjs";
import { rowsFromWrangler } from "../src/waitlist-csv.mjs";
import { REPO } from "../src/worker/download.ts";

const site = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const fail = (m) => {
  console.error(`✗ ${m}`);
  process.exit(1);
};

const days = arg("days") === undefined ? 30 : Number(arg("days"));
const preview = process.argv.includes("--preview");
const local = process.argv.includes("--local");
const now = Date.now();
const today = new Date(now).toISOString().slice(0, 10);
let since;
try {
  since = sinceDay(days, now);
} catch (e) {
  fail(e.message);
}
// room for a long report: spawnSync's default 1 MB would cut it off
const BIG = 64 * 1024 * 1024;

const database = preview ? "terno-site-waitlist-preview" : "terno-site-waitlist";
const where = local ? ["--local"] : ["--remote", "--env", preview ? "preview" : ""];
const run = spawnSync("pnpm", ["exec", "wrangler", "d1", "execute", "DB", ...where, "--json", "--command", downloadsQuery(since, today)], { cwd: site, encoding: "utf8", maxBuffer: BIG });
if (run.status !== 0) fail(`wrangler couldn't read ${local ? "the local database" : database}:\n${(run.stderr || run.stdout).trim()}\n(signed in? \`pnpm --filter @terno/site exec wrangler login\`)`);
let rows;
try {
  rows = rowsFromWrangler(run.stdout);
} catch (e) {
  fail(e.message);
}

// GitHub's side is a bonus: without gh, or with GitHub down, the site's counts still print
let github = null;
const gh = spawnSync("gh", ["api", "--paginate", `repos/${REPO}/releases?per_page=100`, "--jq", GITHUB_JQ], { encoding: "utf8", maxBuffer: BIG });
if (gh.status === 0) github = githubCounts(gh.stdout);

process.stdout.write(formatReport(rows, { days, since, today, github }));
