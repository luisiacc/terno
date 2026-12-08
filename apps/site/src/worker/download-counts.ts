/**
 * Counting downloads (plan 363): a click on a download path adds one to that day's tallies for the file it was sent
 * to: browsers or bots, and for browsers, apart from each other, the country, where the click came from and the
 * system. Every value is a closed set, so no row can hold an address, and no row ties one tally to another. The whole
 * of it runs after the response, and anything that fails is dropped: a count never costs a download.
 */
import { BLOG_PATH, FIXED_PAGES, LANGS, pathIn } from "../paths";

export interface CountEnv {
  DB: D1Database;
  DOWNLOAD_LIMIT?: RateLimit;
}

export type Dimension = "agent" | "country" | "from" | "os";
export interface Tally {
  dimension: Dimension;
  value: string;
}

/** a GET that a person (or a bot) asked for: never a HEAD, a form post, a preflight or a browser's prefetch */
export function countable(req: Request): boolean {
  if (req.method !== "GET") return false;
  const purpose = `${req.headers.get("sec-purpose") ?? ""} ${req.headers.get("purpose") ?? ""} ${req.headers.get("x-moz") ?? ""}`;
  return !/prefetch|prerender/i.test(purpose);
}

/** agents that say what they are: crawlers, scanners and tools; no agent at all counts as one too */
// link previewers too (Facebook's, WhatsApp's, Embedly's…): they fetch a shared link before anyone clicks it
const BOT = /bot|crawl|spider|slurp|scan|fetch|preview|monitor|headless|curl|wget|python|go-http|java\/|okhttp|axios|node-fetch|undici|libwww|httpie|aiohttp|facebookexternalhit|facebookcatalog|meta-externalagent|whatsapp|embedly|iframely|^$/i;
export const isBot = (ua: string) => BOT.test(ua.trim());

/** the system, from the user agent; order matters (iPhones say "like Mac OS X", Android says Linux) */
export function osOf(ua: string): string {
  if (/iPhone|iPad|iPod/.test(ua)) return "ios";
  if (/Android/.test(ua)) return "android";
  if (/CrOS/.test(ua)) return "chromeos";
  if (/Windows/.test(ua)) return "windows";
  if (/Macintosh|Mac OS X/.test(ua)) return "mac";
  if (/Linux|X11|BSD/.test(ua)) return "linux";
  return "other";
}

/** Cloudflare's two-letter country (T1 is Tor), or XX */
export const countryOf = (cf: unknown) => {
  const c = (cf as { country?: unknown } | undefined)?.country;
  return typeof c === "string" && /^[A-Z][A-Z0-9]$/.test(c) ? c : "XX";
};

/** known sources, by the host's last labels; anything else is "other", never its name */
const SOURCES: [RegExp, string][] = [
  [/(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/, "google"],
  [/(^|\.)bing\.com$/, "bing"],
  [/(^|\.)duckduckgo\.com$/, "duckduckgo"],
  [/(^|\.)ecosia\.org$/, "ecosia"],
  [/(^|\.)search\.brave\.com$/, "brave"],
  [/(^|\.)kagi\.com$/, "kagi"],
  [/(^|\.)yahoo\.com$/, "yahoo"],
  [/(^|\.)yandex\.[a-z]{2,3}$/, "yandex"],
  [/(^|\.)github\.com$/, "github"],
  [/^news\.ycombinator\.com$/, "hackernews"],
  [/(^|\.)reddit\.com$/, "reddit"],
  [/^(t\.co|x\.com|twitter\.com|mobile\.twitter\.com)$/, "x"],
  [/(^|\.)linkedin\.com$|^lnkd\.in$/, "linkedin"],
  [/(^|\.)facebook\.com$/, "facebook"],
  [/(^|\.)threads\.(net|com)$/, "threads"],
  [/^bsky\.app$/, "bluesky"],
  [/(^|\.)youtube\.com$/, "youtube"],
  [/(^|\.)producthunt\.com$/, "producthunt"],
  [/^lobste\.rs$/, "lobsters"],
  [/^(chatgpt\.com|chat\.openai\.com)$/, "chatgpt"],
  [/(^|\.)perplexity\.ai$/, "perplexity"],
  [/^claude\.ai$/, "claude"],
];
/** the site's fixed pages, by path, in every language */
const OWN_PAGES = new Set<string>(LANGS.flatMap((lang) => FIXED_PAGES.map((page) => pathIn(lang, page))));
/** an own page by its path; the blog, index and posts, as one (a closed set, whatever the path says) */
const ownPage = (path: string) => (OWN_PAGES.has(path) ? path : path.startsWith(BLOG_PATH) ? BLOG_PATH : "terno.app");

/** where a click came from: a fixed page by its path, the blog, a known source, "terno.app", "other" or "none" */
export function fromOf(referer: string | null, ownHost: string): string {
  if (!referer) return "none";
  let ref: URL;
  try {
    ref = new URL(referer);
  } catch {
    return "other";
  }
  if (ref.protocol !== "https:" && ref.protocol !== "http:") return "other";
  if (ref.hostname === ownHost) return ownPage(ref.pathname);
  return SOURCES.find(([host]) => host.test(ref.hostname))?.[1] ?? "other";
}

/** a download's tallies: bots only as bots; a click with no file to send, only as what it was */
export function talliesOf(req: Request, served: boolean): Tally[] {
  const ua = req.headers.get("user-agent") ?? "";
  if (isBot(ua)) return [{ dimension: "agent", value: "bot" }];
  const browser: Tally = { dimension: "agent", value: "browser" };
  if (!served) return [browser];
  return [
    browser,
    { dimension: "country", value: countryOf((req as { cf?: unknown }).cf) },
    { dimension: "from", value: fromOf(req.headers.get("referer"), new URL(req.url).hostname) },
    { dimension: "os", value: osOf(ua) },
  ];
}

export const DAY = (now: number) => new Date(now).toISOString().slice(0, 10);
const UPSERT = "INSERT INTO download_counts (day, file, dimension, value, count) VALUES (?1, ?2, ?3, ?4, 1) ON CONFLICT (day, file, dimension, value) DO UPDATE SET count = count + 1";

/**
 * Counts one download, best effort: `file` is the release file it was sent to, or the download path when there was
 * none. Never throws, so it's safe to hand straight to `waitUntil`.
 */
export async function countDownload(req: Request, file: string, served: boolean, env: CountEnv, now = Date.now()): Promise<void> {
  try {
    if (!countable(req)) return;
    if (env.DOWNLOAD_LIMIT) {
      // the IP is the limiter's key for a moment, never stored
      const { success } = await env.DOWNLOAD_LIMIT.limit({ key: req.headers.get("cf-connecting-ip") ?? "unknown" });
      if (!success) return;
    }
    const day = DAY(now);
    await env.DB.batch(talliesOf(req, served).map((t) => env.DB.prepare(UPSERT).bind(day, file, t.dimension, t.value)));
  } catch {}
}
