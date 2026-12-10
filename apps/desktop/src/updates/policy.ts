/**
 * The updater's rules, apart from Electron so they're unit-tested in Node:
 * when it may touch the network (local mode, the setting, the user's
 * grants), where it may go (GitHub's release hosts, or a test build's own
 * feed), which copies can update themselves, and the feed itself.
 */
import { compareVersions, validVersion, type UnsupportedReason, type UpdateChannel, type UpdateErrorKind, type UpdateMode } from "@terno/core/updates";

// ───────────────────────────── when: local mode × setting × grants ─────────────────────────────

export type Trigger = "auto" | "manual";

/**
 * Checks run in both modes (manual mode only offers); downloads run on their
 * own in automatic mode, and otherwise when the user asks. Local mode only
 * means mail is stored here (plan 97): it doesn't stop updates.
 */
export function mayDownload(o: { mode: UpdateMode; trigger: Trigger }): boolean {
  return o.trigger === "manual" || o.mode === "auto";
}

/**
 * The open grants: the updater's session lets a request through only while
 * one is open, i.e. while a check or a download the controller started is
 * running; nothing else in the session reaches the network.
 */
export class Grants {
  private open = new Map<number, Trigger>();
  private seq = 0;

  grant(trigger: Trigger): number {
    const id = ++this.seq;
    this.open.set(id, trigger);
    return id;
  }

  release(id: number | null): void {
    if (id !== null) this.open.delete(id);
  }

  get active(): boolean {
    return this.open.size > 0;
  }
}

// ───────────────────────────── where: hosts ─────────────────────────────

/** GitHub's release feed and the CDN its downloads redirect to. */
export const GITHUB_RELEASE_HOSTS: ReadonlySet<string> = new Set([
  "github.com",
  "api.github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "github-releases.githubusercontent.com",
]);

/**
 * A request (or a redirect, which comes back through here) is allowed only
 * over https to GitHub's release hosts, with no credentials in the URL; a
 * test build may also reach its own feed's origin, and only that.
 */
export function updateRequestAllowed(url: string, testFeed: string | null): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  if (testFeed) {
    try {
      if (u.origin === new URL(testFeed).origin) return true;
    } catch {
      /* not a URL: only GitHub then */
    }
  }
  return u.protocol === "https:" && u.port === "" && GITHUB_RELEASE_HOSTS.has(u.hostname.toLowerCase());
}

/**
 * What may go out with an update request: no cookies or credentials, and not
 * electron-updater's staged-rollout id (x-user-staging-id, a random id kept
 * in the profile: a stable identifier GitHub has no business seeing).
 */
const DROPPED_HEADERS = /^(cookie|authorization|proxy-authorization|x-user-staging-id)$/i;
export function outboundHeaders(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !DROPPED_HEADERS.test(name)));
}

/** Nor may anything set a cookie in the updater's session. */
export function inboundHeaders(headers: Record<string, string[]>): Record<string, string[]> {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !/^set-cookie2?$/i.test(name)));
}

// ───────────────────────────── which copies can update ─────────────────────────────

export interface LocationProbe {
  packaged: boolean;
  /** process.platform: only macOS updates itself (Squirrel.Mac) */
  platform: NodeJS.Platform;
  /** plan 368: a Windows copy running as the Microsoft Store's package (the Store updates it) */
  store?: boolean;
  /** codesign: false for an ad-hoc signature (Squirrel refuses every update to it), null when unknown */
  signed: boolean | null;
  /** an x64 build running under Rosetta */
  translated: boolean;
  /** the running .app bundle */
  bundlePath: string;
  /** the volume the bundle is on is mounted read-only */
  volumeReadOnly: boolean;
  /** the bundle's folder can be written (Squirrel swaps the bundle there) */
  parentWritable: boolean;
}

/** Why this copy can't update itself, or null. Location reasons all say "Move Terno to Applications". */
export function unsupportedReason(p: LocationProbe): UnsupportedReason | null {
  if (!p.packaged) return "dev";
  // plan 368: the Store's copy is the Store's to update: its updater never starts (and it carries no app-update.yml)
  if (p.platform === "win32" && p.store) return "store";
  // plan 365: a Windows copy updates itself when it's signed (its app-update.yml names the publisher every update must have)
  if (p.platform === "win32") return p.signed === false ? "unsigned" : null;
  if (p.platform !== "darwin") return "linux";
  if (p.signed === false) return "unsigned";
  if (p.bundlePath.includes("/AppTranslocation/")) return "translocated";
  if (p.bundlePath.startsWith("/Volumes/") && p.volumeReadOnly) return "dmg";
  if (p.volumeReadOnly) return "read-only";
  if (!p.parentWritable) return "not-writable";
  if (p.translated) return "translated";
  return null;
}

/** /X/Terno.app/Contents/MacOS/Terno → /X/Terno.app */
export function bundleOf(execPath: string): string | null {
  const i = execPath.lastIndexOf(".app/Contents/");
  return i === -1 ? null : execPath.slice(0, i + 4);
}

/** `codesign -dv` output: a real identity has a team; an ad-hoc signature says so. */
export function signedFromCodesign(output: string): boolean | null {
  if (/Signature=adhoc/.test(output) || /TeamIdentifier=not set/.test(output)) return false;
  if (/TeamIdentifier=[A-Z0-9]{10}\b/.test(output)) return true;
  return null;
}

// ───────────────────────────── the feed ─────────────────────────────

export type FeedConfig = { provider: "github"; owner: string; repo: string } | { provider: "generic"; url: string };

export const RELEASE_REPO = { owner: "luisiacc", repo: "terno" } as const;

/** Baked into test builds only (scripts/build.mjs): env doesn't survive Squirrel's relaunch, and a release reads none. */
export interface TestBuild {
  feed: string;
  userData: string;
  appData: string;
  appName: string;
  /** the first check's delay (a release waits STARTUP_CHECK_DELAY_MS) */
  checkDelayMs?: number;
  /** plan 226: the launch offer to move into Applications, which every other test build skips */
  offerInstall?: boolean;
}

/**
 * The feed this build checks: GitHub's releases, or a test build's baked
 * generic feed. The environment is never read: no variable can point a
 * release somewhere else.
 */
export function resolveFeed(testBuild: TestBuild | undefined): FeedConfig {
  if (testBuild?.feed) return { provider: "generic", url: testBuild.feed };
  return { provider: "github", ...RELEASE_REPO };
}

/** electron-updater's channel file: latest-mac.yml or nightly-mac.yml. */
export function channelFile(channel: UpdateChannel): string {
  return channel === "nightly" ? "nightly" : "latest";
}

/**
 * Plan 359: the zip this Mac downloads from a channel file that lists one per architecture, as electron-updater's
 * MacUpdater picks it (`filterFilesForArch`): an Apple silicon Mac takes a file with "arm64" in its name when there is
 * one, an Intel Mac never does. The update's size is that zip's, never the other architecture's.
 */
export function zipForArch<F extends { url: string }>(files: readonly F[] | undefined, arm64Mac: boolean): F | null {
  const zips = (files ?? []).filter((f) => f.url.endsWith(".zip"));
  const arm = (f: F) => f.url.includes("arm64");
  const own = arm64Mac && zips.some(arm) ? zips.filter(arm) : zips.filter((f) => !arm(f));
  return own[0] ?? null;
}

/** The parts of a channel file a check reads (electron-updater's UpdateInfo, and release.mjs's minimumVersion). */
export interface FeedInfo {
  version: string;
  releaseNotes?: unknown;
  releaseDate?: string | null;
  files?: readonly { url: string; size?: number }[];
  minimumVersion?: unknown;
}

/**
 * What a check offers this Mac (plan 359): the update with its own zip's size, and the feed's required version. A feed
 * that lists files but none this Mac can install (an Intel Mac and an Apple-silicon-only release) offers nothing and
 * requires nothing: no download that MacUpdater would refuse, no "Update Terno" that can't be done.
 */
export function offerFor(info: FeedInfo | null | undefined, available: boolean, arm64Mac: boolean): { update: { version: string; releaseNotes: unknown; releaseDate: string | null; size: number | null } | null; minimum: unknown } {
  const minimum = info?.minimumVersion ?? null;
  if (!info || !available) return { update: null, minimum };
  const file = zipForArch(info.files, arm64Mac);
  if (info.files?.length && !file) return { update: null, minimum: null };
  return { update: { version: info.version, releaseNotes: info.releaseNotes ?? null, releaseDate: info.releaseDate ?? null, size: typeof file?.size === "number" ? file.size : null }, minimum };
}

/**
 * Plan 365: the installer this Windows copy downloads, by its own architecture only ("Terno-1.2.0-win-arm64-setup.exe").
 * electron-updater falls back to the first .exe when no name matches, which would install the other architecture: an
 * update without this copy's installer is no update.
 */
export function exeForArch<F extends { url: string }>(files: readonly F[] | undefined, arch: string): F | null {
  return (files ?? []).find((f) => f.url.endsWith(".exe") && f.url.includes(`-win-${arch}-`)) ?? null;
}

/** What a check offers this Windows copy: its own installer's update and the feed's required version, or nothing. */
export function offerForWindows(info: FeedInfo | null | undefined, available: boolean, arch: string): ReturnType<typeof offerFor> {
  const minimum = info?.minimumVersion ?? null;
  if (!info || !available) return { update: null, minimum };
  const file = exeForArch(info.files, arch);
  if (!file) return { update: null, minimum: null };
  return { update: { version: info.version, releaseNotes: info.releaseNotes ?? null, releaseDate: info.releaseDate ?? null, size: typeof file.size === "number" ? file.size : null }, minimum };
}

/** The publishers app-update.yml names (electron-builder writes them when it signs): empty for an unsigned build. */
export function publisherNames(yml: string): string[] {
  const block = /^publisherName:\s*\n((?:[ \t]+-.*\n?)*)/m.exec(yml)?.[1];
  const inline = /^publisherName:[ \t]*(\S.*)$/m.exec(yml)?.[1];
  const unquote = (s: string) => s.trim().replace(/^(['"])(.*)\1$/, "$2");
  if (block) return block.split("\n").map((l) => /^[ \t]+-\s*(.*)$/.exec(l)?.[1]).filter((v): v is string => Boolean(v?.trim())).map(unquote);
  return inline ? [unquote(inline)] : [];
}

/**
 * Plan 365: whether `Get-AuthenticodeSignature`'s JSON says `file` carries a valid signature by one of `publishers`
 * (a full distinguished name compares every part; a bare name, the certificate's CN). Anything else, an unreadable
 * answer included, is a refusal: an update is installed only when its signature is shown to be Terno's.
 */
export function signatureAccepted(json: string, file: string, publishers: readonly string[]): boolean {
  if (!publishers.length) return false;
  let data: { Status?: unknown; Path?: unknown; SignerCertificate?: { Subject?: unknown } | null };
  try {
    data = JSON.parse(json);
  } catch {
    return false;
  }
  // 0: SignatureStatus.Valid
  if (data?.Status !== 0 || typeof data.SignerCertificate?.Subject !== "string") return false;
  if (typeof data.Path === "string" && data.Path.toLowerCase() !== file.toLowerCase()) return false;
  const subject = parseDn(data.SignerCertificate.Subject);
  return publishers.some((name) => {
    const dn = parseDn(name);
    return dn.size > 0 ? [...dn].every(([k, v]) => subject.get(k) === v) : subject.get("CN") === name;
  });
}

/** A distinguished name's parts ("CN=Luisiacc LLC, O=Luisiacc LLC, C=US"), quoted values unquoted; empty when it isn't one. */
export function parseDn(text: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!/^\s*[A-Za-z.0-9]+\s*=/.test(text)) return out;
  for (const m of text.matchAll(/\s*([A-Za-z.0-9]+)\s*=\s*("(?:[^"]|"")*"|[^,]*)\s*(?:,|$)/g)) {
    const value = m[2]!.startsWith('"') ? m[2]!.slice(1, -1).replace(/""/g, '"') : m[2]!.trim();
    out.set(m[1]!.toUpperCase(), value);
  }
  return out;
}

// ───────────────────────────── errors ─────────────────────────────

/**
 * What kind of failure, from what electron-updater, Electron's net and
 * Squirrel throw (codes and domains only; their messages carry URLs).
 */
export function errorKind(error: unknown): UpdateErrorKind {
  const e = (error ?? {}) as { code?: unknown; message?: unknown; statusCode?: unknown; domain?: unknown };
  const code = typeof e.code === "string" ? e.code : "";
  const message = typeof e.message === "string" ? e.message : "";
  const status = typeof e.statusCode === "number" ? e.statusCode : Number(/HttpError: (\d{3})/.exec(message)?.[1] ?? NaN);
  if (/ERR_BLOCKED_BY_CLIENT/.test(message)) return "blocked";
  if (code === "ERR_CHECKSUM_MISMATCH" || /sha512 checksum mismatch|checksum mismatch/i.test(message) || /SQRLCodeSignatureErrorDomain|code signature|did not pass validation/i.test(message)) return "integrity";
  if (code === "ENOSPC" || code === "EACCES" || code === "EROFS" || code === "EPERM") return "disk";
  if (/net::ERR_(INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|NETWORK_CHANGED|CONNECTION_(REFUSED|RESET|CLOSED|TIMED_OUT|FAILED)|TIMED_OUT|ADDRESS_UNREACHABLE|PROXY_CONNECTION_FAILED)/.test(message) || /^E(CONNREFUSED|CONNRESET|NOTFOUND|TIMEDOUT|AI_AGAIN|HOSTUNREACH|NETUNREACH)$/.test(code)) return "offline";
  if (Number.isFinite(status) && status >= 400) return "server";
  if (code === "ERR_UPDATER_LATEST_VERSION_NOT_FOUND" || code === "ERR_UPDATER_CHANNEL_FILE_NOT_FOUND" || code === "ERR_UPDATER_INVALID_UPDATE_INFO" || code === "ERR_UPDATER_NO_PUBLISHED_VERSIONS") return "server";
  return "unknown";
}

/** Failures that are the world's, not ours: logged, never reported. */
export function expectedKind(kind: UpdateErrorKind): boolean {
  return kind === "offline" || kind === "server" || kind === "blocked" || kind === "disk";
}

// ───────────────────────────── prefs ─────────────────────────────

export interface UpdatePrefs {
  mode: UpdateMode;
  channel: UpdateChannel;
  checkedAt: number | null;
  /** plan 95: the minimum version the feed last required (quitting doesn't escape it) */
  requiredMinimum: string | null;
}

export const DEFAULT_PREFS: UpdatePrefs = { mode: "auto", channel: "stable", checkedAt: null, requiredMinimum: null };

export function parsePrefs(value: unknown): UpdatePrefs {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return {
    mode: v.mode === "manual" ? "manual" : "auto",
    channel: v.channel === "nightly" ? "nightly" : "stable",
    checkedAt: typeof v.checkedAt === "number" && Number.isFinite(v.checkedAt) ? v.checkedAt : null,
    requiredMinimum: validVersion(v.requiredMinimum) ? v.requiredMinimum : null,
  };
}

// ───────────────────────────── health after an install ─────────────────────────────

/** Written just before an install (a restart, or a quit with an update ready). */
export interface PendingInstall {
  from: string;
  to: string;
  txId: string;
  at: number;
}

export function parsePending(value: unknown): PendingInstall | null {
  const v = (value && typeof value === "object" ? value : null) as Record<string, unknown> | null;
  if (!v) return null;
  const ok = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_.+-]{1,64}$/.test(s);
  if (!ok(v.from) || !ok(v.to) || !ok(v.txId) || typeof v.at !== "number") return null;
  return { from: v.from, to: v.to, txId: v.txId, at: v.at };
}

/**
 * Once the backend is ready in the next run: the target version running is
 * "applied"; the old one still running is "not-applied"; any other version
 * (installed by hand meanwhile) says nothing about this update.
 */
export function installOutcome(p: PendingInstall, running: string): "applied" | "not-applied" | null {
  if (running === p.to) return "applied";
  if (running === p.from) return "not-applied";
  return null;
}

// ───────────────────────────── required updates (plan 95) ─────────────────────────────

/**
 * The minimum a check's feed asks for, or null. A minimum no published
 * version satisfies (above the offered update, or with no update offered)
 * is ignored: requiring an update that can't be installed would only lock
 * the user out.
 */
export function feedMinimum(minimum: unknown, offered: string | null, current: string): string | null {
  if (!validVersion(minimum)) return null;
  if (compareVersions(current, minimum) >= 0) return null;
  if (!offered || compareVersions(offered, minimum) < 0) return null;
  return minimum;
}
