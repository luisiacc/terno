// plan 363: `pnpm downloads`, the site's download counts as a report. Pure, so a test checks the query and the text.

export const MAX_DAYS = 3650;
const DAY_MS = 86_400_000;

/** The first UTC day of the last `days` (1 = today), or an error for anything but a whole number in range. */
export function sinceDay(days, now = Date.now()) {
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) throw new Error(`--days must be a whole number from 1 to ${MAX_DAYS}`);
  return new Date(now - (days - 1) * DAY_MS).toISOString().slice(0, 10);
}

/** the tallies since `since` (a YYYY-MM-DD from sinceDay, never a person's input), summed over the days */
export function downloadsQuery(since) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error(`not a day: ${since}`);
  return `SELECT file, dimension, value, SUM(count) AS count FROM download_counts WHERE day >= '${since}' GROUP BY file, dimension, value`;
}

/** GitHub's download count of every file of every release, by name, from `gh api …/releases` pages */
export function githubCounts(releases) {
  const counts = new Map();
  for (const r of releases) for (const a of r.assets ?? []) counts.set(a.name, a.download_count);
  return counts;
}

const KINDS = [
  [/-arm64\.dmg$/, "Mac, Apple chip (.dmg)"],
  [/-x64\.dmg$/, "Mac, Intel (.dmg)"],
  [/-linux-amd64\.deb$/, "Linux x64 (.deb)"],
  [/-linux-arm64\.deb$/, "Linux arm64 (.deb)"],
  [/-linux-x86_64\.rpm$/, "Linux x64 (.rpm)"],
  [/-linux-aarch64\.rpm$/, "Linux arm64 (.rpm)"],
];
/** the download paths, for clicks that had no file to go to */
const PATHS = {
  "/download/mac": "Mac, Apple chip",
  "/download/mac-intel": "Mac, Intel",
  "/download/linux/deb": "Linux x64 (.deb)",
  "/download/linux/deb-arm64": "Linux arm64 (.deb)",
  "/download/linux/rpm": "Linux x64 (.rpm)",
  "/download/linux/rpm-arm64": "Linux arm64 (.rpm)",
};
const kindOf = (file) => KINDS.find(([re]) => re.test(file))?.[1] ?? file;
const kindOrder = (file) => {
  const i = KINDS.findIndex(([re]) => re.test(file));
  return i < 0 ? KINDS.length : i;
};
const versionOf = (file) => /^Terno-(\d+\.\d+\.\d+)-/.exec(file)?.[1] ?? null;
const newerFirst = (a, b) => {
  const [x, y] = [a.split(".").map(Number), b.split(".").map(Number)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i];
  return 0;
};
const label = (dimension, value) => (dimension === "from" && value.startsWith("/") ? `terno.app${value}` : value);
const sorted = (m) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

/**
 * The report. `rows` are downloadsQuery's; `github` is githubCounts' map, or null when GitHub couldn't be read (then
 * its column says ?, never 0).
 */
export function formatReport(rows, { days, since, today, github }) {
  const files = new Map(); // file → { browser, bot }
  const missed = new Map(); // download path → clicks
  const breakdown = { country: new Map(), from: new Map(), os: new Map() };
  for (const r of rows) {
    const n = Number(r.count);
    if (r.file.startsWith("/")) {
      if (r.dimension === "agent") missed.set(r.file, (missed.get(r.file) ?? 0) + n);
      continue;
    }
    if (r.dimension === "agent") {
      const f = files.get(r.file) ?? { browser: 0, bot: 0 };
      if (r.value === "bot") f.bot += n;
      else f.browser += n;
      files.set(r.file, f);
    } else if (breakdown[r.dimension]) {
      const key = label(r.dimension, r.value);
      breakdown[r.dimension].set(key, (breakdown[r.dimension].get(key) ?? 0) + n);
    }
  }

  const out = [`terno.app downloads, ${days === 1 ? today : `${since} to ${today}`} (UTC)`];
  out.push("Clicks on the site's download buttons sent to a file (a browser may still not finish it); bots named themselves.");
  out.push("GitHub counts every download of the file since its release, from anywhere, crawlers included.");
  out.push("");
  if (!files.size && !missed.size) {
    out.push("No downloads in this time.");
    return `${out.join("\n")}\n`;
  }
  const byVersion = new Map();
  for (const file of files.keys()) {
    const v = versionOf(file) ?? "other";
    byVersion.set(v, [...(byVersion.get(v) ?? []), file]);
  }
  const versions = [...byVersion.keys()].sort((a, b) => (a === "other" ? 1 : b === "other" ? -1 : newerFirst(a, b)));
  const width = 24;
  out.push(`${"".padEnd(8)}${"".padEnd(width)}${"browsers".padStart(9)}${"bots".padStart(6)}${"GitHub".padStart(9)}`);
  let browsers = 0;
  let bots = 0;
  for (const v of versions) {
    byVersion.get(v).sort((a, b) => kindOrder(a) - kindOrder(b) || a.localeCompare(b)).forEach((file, i) => {
      const f = files.get(file);
      browsers += f.browser;
      bots += f.bot;
      const gh = github ? String(github.get(file) ?? 0) : "?";
      out.push(`${(i === 0 ? v : "").padEnd(8)}${kindOf(file).padEnd(width)}${String(f.browser).padStart(9)}${String(f.bot).padStart(6)}${gh.padStart(9)}`);
    });
  }
  out.push(`${"".padEnd(8)}${"Total".padEnd(width)}${String(browsers).padStart(9)}${String(bots).padStart(6)}`);
  if (!github) out.push("(GitHub's counts couldn't be read: is `gh` installed and signed in?)");
  if (missed.size) {
    out.push("");
    out.push(`No file to send (the page that says where else): ${sorted(missed).map(([p, n]) => `${PATHS[p] ?? p} ${n}`).join(" · ")}`);
  }
  const lines = [
    ["country", "Country"],
    ["from", "Came from"],
    ["os", "System"],
  ];
  if (browsers) {
    out.push("");
    out.push("Browsers sent to a file, each counted apart:");
    for (const [dimension, title] of lines) {
      const m = breakdown[dimension];
      if (m.size) out.push(`  ${`${title}:`.padEnd(12)}${sorted(m).map(([k, n]) => `${k} ${n}`).join(" · ")}`);
    }
  }
  return `${out.join("\n")}\n`;
}
