// plan 363: `pnpm downloads`, the site's download counts as a report. Pure, so a test checks the query and the text.

export const MAX_DAYS = 3650;
const DAY_MS = 86_400_000;

/** The first UTC day of the last `days` (1 = today), or an error for anything but a whole number in range. */
export function sinceDay(days, now = Date.now()) {
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) throw new Error(`--days must be a whole number from 1 to ${MAX_DAYS}`);
  return new Date(now - (days - 1) * DAY_MS).toISOString().slice(0, 10);
}

/**
 * the tallies from `since` to `until` (YYYY-MM-DD days the script works out, never a person's input), summed over
 * the days; the upper bound keeps a click after midnight out of a report that began before it
 */
export function downloadsQuery(since, until) {
  for (const day of [since, until]) if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`not a day: ${day}`);
  return `SELECT file, dimension, value, SUM(count) AS count FROM download_counts WHERE day BETWEEN '${since}' AND '${until}' GROUP BY file, dimension, value`;
}

/** what `gh api` is asked to print: one line per release file, its name and GitHub's count (a small output) */
export const GITHUB_JQ = ".[] | .assets[] | [.name, .download_count] | @tsv";
/** GitHub's download count of every file of every release, by name, from GITHUB_JQ's lines */
export function githubCounts(tsv) {
  const counts = new Map();
  for (const line of tsv.split("\n")) {
    const [name, n] = line.split("\t");
    if (name && /^\d+$/.test(n ?? "")) counts.set(name, Number(n));
  }
  return counts;
}

const KINDS = [
  [/-arm64\.dmg$/, "Mac, Apple chip (.dmg)"],
  [/-x64\.dmg$/, "Mac, Intel (.dmg)"],
  // plan 367: a click sent to the Microsoft Store's web installer (src/windows.ts STORE_FILE; not a GitHub file)
  [/^microsoft-store$/, "Windows (Microsoft Store)"],
  [/-linux-amd64\.deb$/, "Linux x64 (.deb)"],
  [/-linux-arm64\.deb$/, "Linux arm64 (.deb)"],
  [/-linux-x86_64\.rpm$/, "Linux x64 (.rpm)"],
  [/-linux-aarch64\.rpm$/, "Linux arm64 (.rpm)"],
];
/** the download paths, for clicks that had no file to go to */
const PATHS = {
  "/download/mac": "Mac, Apple chip",
  "/download/mac-intel": "Mac, Intel",
  "/download/windows": "Windows",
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
/** a stable release's version (a nightly's file, Terno-1.0.3-nightly.1-…, has none) */
const versionOf = (file) => /^Terno-(\d+\.\d+\.\d+)-(?!nightly)/.exec(file)?.[1] ?? null;
/** a stable release's installer (never a nightly's, an update zip or a blockmap) */
const isInstaller = (file) => versionOf(file) !== null && KINDS.some(([re]) => re.test(file));
/** plan 367: the Store's installer has no version of ours (the Store serves its newest) */
const STORE = "microsoft-store";
const platformOf = (file) => (file.endsWith(".dmg") ? "Mac" : file === STORE ? "Windows" : file.endsWith(".deb") || file.endsWith(".rpm") ? "Linux" : "other");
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
  const odd = new Map(); // an agent value this report doesn't know → clicks, never read as a browser
  const missed = new Map(); // download path → clicks
  const breakdown = new Map(); // platform → { country, from, os }
  for (const r of rows) {
    const n = Number(r.count);
    if (r.file.startsWith("/")) {
      if (r.dimension === "agent") missed.set(r.file, (missed.get(r.file) ?? 0) + n);
      continue;
    }
    if (r.dimension === "agent") {
      const f = files.get(r.file) ?? { browser: 0, bot: 0 };
      if (r.value === "browser" || r.value === "bot") f[r.value] += n;
      else odd.set(r.value, (odd.get(r.value) ?? 0) + n);
      files.set(r.file, f);
    } else if (["country", "from", "os"].includes(r.dimension)) {
      const platform = platformOf(r.file);
      const b = breakdown.get(platform) ?? { country: new Map(), from: new Map(), os: new Map() };
      const key = label(r.dimension, r.value);
      b[r.dimension].set(key, (b[r.dimension].get(key) ?? 0) + n);
      breakdown.set(platform, b);
    }
  }
  // GitHub's side of the same versions, and of the newest release even when the site sent nobody to it
  if (github) {
    const installers = [...github.keys()].filter(isInstaller);
    const versions = new Set([...files.keys()].map(versionOf).filter(Boolean));
    const newest = installers.map(versionOf).sort(newerFirst)[0];
    if (newest) versions.add(newest);
    for (const file of installers) if (versions.has(versionOf(file)) && !files.has(file)) files.set(file, { browser: 0, bot: 0 });
  }

  const out = [`terno.app downloads, ${days === 1 ? today : `${since} to ${today}`} (UTC)`];
  out.push("Clicks on the site's download buttons sent to a file (a browser may still not finish it); bots named themselves.");
  out.push("GitHub counts every download of the file since its release, from anywhere, crawlers included.");
  out.push("");
  if (!files.size && !missed.size) {
    out.push("No downloads in this time.");
    if (!github) out.push("(GitHub's counts couldn't be read: is `gh` installed and signed in?)");
    return `${out.join("\n")}\n`;
  }
  const byVersion = new Map();
  for (const file of files.keys()) {
    const v = versionOf(file) ?? (file === STORE ? "Store" : "other");
    byVersion.set(v, [...(byVersion.get(v) ?? []), file]);
  }
  // releases newest first, then the Store's, then anything else
  const rank = (v) => (v === "other" ? 2 : v === "Store" ? 1 : 0);
  const versions = [...byVersion.keys()].sort((a, b) => rank(a) - rank(b) || newerFirst(a, b));
  const width = 24;
  out.push(`${"".padEnd(8)}${"".padEnd(width)}${"browsers".padStart(9)}${"bots".padStart(6)}${"GitHub".padStart(9)}`);
  let browsers = 0;
  let bots = 0;
  for (const v of versions) {
    byVersion.get(v).sort((a, b) => kindOrder(a) - kindOrder(b) || a.localeCompare(b)).forEach((file, i) => {
      const f = files.get(file);
      browsers += f.browser;
      bots += f.bot;
      // ? when GitHub couldn't be read or doesn't list the file (deleted, say): never a zero it didn't give
      // (the Store's isn't GitHub's: a dash, never a count or a ?)
      const gh = file === STORE ? "–" : github?.has(file) ? String(github.get(file)) : "?";
      out.push(`${(i === 0 ? v : "").padEnd(8)}${kindOf(file).padEnd(width)}${String(f.browser).padStart(9)}${String(f.bot).padStart(6)}${gh.padStart(9)}`);
    });
  }
  out.push(`${"".padEnd(8)}${"Total".padEnd(width)}${String(browsers).padStart(9)}${String(bots).padStart(6)}`);
  if (!github) out.push("(GitHub's counts couldn't be read: is `gh` installed and signed in?)");
  if (odd.size) out.push(`Agents this report doesn't know (not in the columns): ${sorted(odd).map(([k, n]) => `${k} ${n}`).join(" · ")}`);
  if (missed.size) {
    out.push("");
    out.push(`No file to send (the page that says where else): ${sorted(missed).map(([p, n]) => `${PATHS[p] ?? p} ${n}`).join(" · ")}`);
  }
  const lines = [
    ["country", "Country"],
    ["from", "Came from"],
    ["os", "System"],
  ];
  for (const platform of ["Mac", "Windows", "Linux", "other"]) {
    const b = breakdown.get(platform);
    if (!b) continue;
    out.push("");
    out.push(`Browsers sent to a ${platform === "other" ? "file of another kind" : `${platform} file`}, each counted apart:`);
    for (const [dimension, title] of lines) {
      const m = b[dimension];
      if (m.size) out.push(`  ${`${title}:`.padEnd(12)}${sorted(m).map(([k, n]) => `${k} ${n}`).join(" · ")}`);
    }
  }
  return `${out.join("\n")}\n`;
}
