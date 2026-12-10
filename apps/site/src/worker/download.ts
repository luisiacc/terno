/**
 * The downloads (plans 97, 254): each path below is a 302 to its file in the latest release on GitHub, the newest
 * that is neither a draft nor a prerelease (GitHub's own "latest release", as its API documents it). With none, a
 * missing file, or GitHub unreachable, the page that says where else to get it, in the visitor's language
 * (`?lang=es`): /download/ for either Mac, /download/linux/#unavailable (its notice) for a Linux package. One lookup
 * serves every path; it's cached for 10 minutes (a failure for 1), and clicks that arrive while it runs wait for that
 * one. It's the isolate's work, not the first click's (`waitUntil`), so a click that's cancelled can't strand the rest,
 * and GitHub gets 8 seconds to answer.
 *
 * Plan 367: Windows' download isn't GitHub's. `/download/windows` is a 302 to the Microsoft Store's web installer once
 * `WINDOWS_STORE` names Terno's product ID (no lookup); until then, /download/ as the Mac's.
 */
import { STORE_FILE, storeInstallerUrl, WINDOWS_STORE, type WindowsStore } from "../windows";

export const REPO = "luisiacc/terno";

const VERSION = String.raw`\d+\.\d+\.\d+`;
/** each download path and the release file it names (apps/desktop/scripts/release-assets.mjs makes them) */
export const TARGETS = {
  "/download/mac": new RegExp(`^Terno-${VERSION}-arm64\\.dmg$`),
  // plan 359: the Intel Mac's
  "/download/mac-intel": new RegExp(`^Terno-${VERSION}-x64\\.dmg$`),
  "/download/linux/deb": new RegExp(`^Terno-${VERSION}-linux-amd64\\.deb$`),
  "/download/linux/deb-arm64": new RegExp(`^Terno-${VERSION}-linux-arm64\\.deb$`),
  "/download/linux/rpm": new RegExp(`^Terno-${VERSION}-linux-x86_64\\.rpm$`),
  "/download/linux/rpm-arm64": new RegExp(`^Terno-${VERSION}-linux-aarch64\\.rpm$`),
} as const;
export type Target = keyof typeof TARGETS;
/** the Mac's downloads, whose fallback is /download/ (the Linux packages' is their page's notice) */
const MAC_TARGETS = new Set<Target>(["/download/mac", "/download/mac-intel"]);
/** plan 367: Windows' path, the Store's (never a release file) */
export const WINDOWS_TARGET = "/download/windows";
/** every download path the Worker answers: the release files' and Windows' */
export type DownloadPath = Target | typeof WINDOWS_TARGET;
export const isTarget = (path: string): path is DownloadPath => Object.hasOwn(TARGETS, path) || path === WINDOWS_TARGET;

interface Release {
  draft: boolean;
  prerelease: boolean;
  assets: { name: string; browser_download_url: string }[];
}
/** each target's file: where it is, and the name that matched (plan 363 counts by it) */
export interface Asset {
  url: string;
  name: string;
}
type Picks = Partial<Record<Target, Asset>>;

/** The release's file for each target: only a stable release's, and only from GitHub's own download host. */
export function pickAssets(release: Release | null): Picks {
  const picks: Picks = {};
  if (!release || release.draft || release.prerelease) return picks;
  for (const [target, file] of Object.entries(TARGETS) as [Target, RegExp][]) {
    const asset = release.assets.find((a) => file.test(a.name));
    if (asset?.browser_download_url.startsWith(`https://github.com/${REPO}/releases/download/`)) picks[target] = { url: asset.browser_download_url, name: asset.name };
  }
  return picks;
}

// versioned by the shape it holds (plan 363 added the name), so a deploy never reads the one before
const CACHE_KEY = "https://cache.terno.app/download/latest-2";
/** how long a lookup is kept: a found release, and a failure (an outage or GitHub's rate limit isn't hit per click) */
export const KEEP_FOUND_S = 600;
export const KEEP_FAILED_S = 60;
const GITHUB_TIMEOUT_MS = 8_000;
/** the lookup in flight in this isolate: a rush of clicks on a cold cache asks GitHub once */
let inflight: Promise<Picks> | null = null;

async function lookup(fetcher: typeof fetch, cache: Cache | null): Promise<Picks> {
  const cached = await cache?.match(new Request(CACHE_KEY));
  if (cached) return (await cached.json()) as Picks;
  let picks: Picks = {};
  let ttl = KEEP_FAILED_S;
  try {
    const res = await fetcher(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { accept: "application/vnd.github+json", "user-agent": "terno.app" }, signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS) });
    if (res.ok) {
      picks = pickAssets((await res.json()) as Release);
      ttl = KEEP_FOUND_S;
    }
  } catch {}
  await cache?.put(new Request(CACHE_KEY), Response.json(picks, { headers: { "Cache-Control": `max-age=${ttl}` } }));
  return picks;
}

export interface DownloadDeps {
  fetcher?: typeof fetch;
  cache?: Cache | null;
  /** the Worker's `ctx.waitUntil`: the shared lookup runs to the end whatever happens to the click that began it */
  waitUntil?: (work: Promise<unknown>) => void;
  /** told what this click was sent to (plan 363): the file's name, or null for the page that says where else */
  served?: (file: string | null) => void;
  /** plan 367: the Store's product ID (`WINDOWS_STORE`; a test passes its own) */
  store?: WindowsStore | null;
}

export async function handleDownload(req: Request, { fetcher = fetch, cache = typeof caches !== "undefined" ? caches.default : null, waitUntil, served, store = WINDOWS_STORE }: DownloadDeps = {}): Promise<Response> {
  const url = new URL(req.url);
  const lang = url.searchParams.get("lang") === "es" ? "/es" : "";
  if (url.pathname === WINDOWS_TARGET) {
    served?.(store ? STORE_FILE : null);
    return Response.redirect(store ? storeInstallerUrl(store) : `${url.origin}${lang}/download/`, 302);
  }
  const target = url.pathname as Target;
  if (!inflight) {
    inflight = lookup(fetcher, cache).finally(() => (inflight = null));
    waitUntil?.(inflight);
  }
  const found = (await inflight)[target];
  served?.(found?.name ?? null);
  if (found) return Response.redirect(found.url, 302);
  return Response.redirect(`${url.origin}${lang}${MAC_TARGETS.has(target) ? "/download/" : "/download/linux/#unavailable"}`, 302);
}
