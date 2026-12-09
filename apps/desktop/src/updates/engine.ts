/**
 * electron-updater and Squirrel.Mac, behind a small surface. (electron-updater
 * pulls in graceful-fs, which patches fs.close process-wide; harmless.)
 *
 * - Every request goes through an isolated session (persist:terno-updater):
 *   no cookies or credentials go out or come back, the renderer's session
 *   and its local-mode fence are untouched, and each request (redirects
 *   included, they come back through here) must pass `allowed`.
 * - The zip's sha512 is checked by electron-updater; Squirrel then checks
 *   the new bundle's code signature against the running app's designated
 *   requirement. Only Squirrel's own "update-downloaded" means ready.
 * - autoInstallOnAppQuit stays on so Squirrel validates right after the
 *   download, which also means a ready update installs at any quit: main
 *   runs its coordinated shutdown on every quit for that reason.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { app, autoUpdater as squirrel, session } from "electron";
import { CancellationToken, MacUpdater, NsisUpdater } from "electron-updater";
import type { UpdateChannel } from "@terno/core/updates";
import { inboundHeaders, offerFor, offerForWindows, outboundHeaders, publisherNames, type FeedConfig } from "./policy";
import { verifyUpdateSignature } from "./win-signature";

export const UPDATER_PARTITION = "persist:terno-updater";

export interface EngineInfo {
  version: string;
  releaseNotes: unknown;
  releaseDate: string | null;
  size: number | null;
}

export interface EngineHandlers {
  progress(percent: number): void;
  /** Squirrel accepted the bundle */
  ready(): void;
  /** Squirrel refused it, or failed later on its own */
  squirrelError(error: Error): void;
}

/** A check's answer: the newest release if it's newer than this one (never a downgrade), and the feed's policy. */
export interface EngineCheck {
  update: EngineInfo | null;
  /** plan 95: the channel file's `minimumVersion`, as written (validated by the controller), read even with no update */
  minimum: unknown;
}

export interface Engine {
  check(channel: UpdateChannel): Promise<EngineCheck>;
  /** resolves once the zip is verified and handed to Squirrel (its verdict comes as ready / squirrelError) */
  download(): Promise<void>;
  cancel(): void;
  quitAndInstall(): void;
}

export function createEngine(o: { feed: FeedConfig; allowed(url: string): boolean; handlers: EngineHandlers }): Engine {
  const ses = session.fromPartition(UPDATER_PARTITION, { cache: false });
  ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !o.allowed(details.url) }));
  ses.webRequest.onBeforeSendHeaders((details, callback) => callback({ requestHeaders: outboundHeaders(details.requestHeaders) }));
  ses.webRequest.onHeadersReceived((details, callback) => callback({ responseHeaders: inboundHeaders(details.responseHeaders ?? {}) }));
  if (process.platform === "win32") return nsisEngine(o, ses);

  const updater = new MacUpdater();
  // our session instead of electron-updater's own partition
  (updater as unknown as { httpExecutor: { cachedSession: unknown } }).httpExecutor.cachedSession = ses;
  // its log lines carry URLs and paths: diagnostics take our coded events instead
  updater.logger = null;
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = true;
  updater.autoRunAppAfterInstall = true;
  updater.fullChangelog = false;
  // no staged rollouts: its random per-profile id (.updaterId, sent as x-user-staging-id) is never created
  (updater as unknown as { getOrCreateStagingUserId(): Promise<string> }).getOrCreateStagingUserId = async () => "00000000-0000-4000-8000-000000000000";
  updater.setFeedURL(o.feed);
  updater.on("download-progress", (p: { percent: number }) => o.handlers.progress(p.percent));
  squirrel.on("update-downloaded", () => o.handlers.ready());
  squirrel.on("error", (error: Error) => o.handlers.squirrelError(error));
  // electron-updater re-emits Squirrel's errors; ours come back from the promises
  updater.on("error", () => {});

  let token: CancellationToken | null = null;
  return {
    async check(channel) {
      updater.channel = channel === "nightly" ? "nightly" : "latest";
      // setting a channel allows downgrades; nightly → stable never offers one
      updater.allowDowngrade = false;
      updater.allowPrerelease = channel === "nightly";
      const result = await updater.checkForUpdates();
      // the channel file keeps keys electron-updater doesn't know (release.mjs writes minimumVersion there); plan 359:
      // what's offered is this Mac's own zip (Apple silicon or Intel), the one MacUpdater will download, or nothing
      return offerFor(result?.updateInfo, result?.isUpdateAvailable === true, process.arch === "arm64" || app.runningUnderARM64Translation === true);
    },
    async download() {
      token = new CancellationToken();
      try {
        await updater.downloadUpdate(token);
      } finally {
        token = null;
      }
    },
    cancel() {
      token?.cancel();
      // a check has no token of its own: whatever the session has in flight is cut (its promise rejects)
      void ses.closeAllConnections();
    },
    quitAndInstall() {
      updater.quitAndInstall();
    },
  };
}

/** Plan 365: the publishers this Windows copy's app-update.yml names (electron-builder writes them when it signs). */
export function appUpdatePublishers(): string[] {
  try {
    return publisherNames(readFileSync(join(process.resourcesPath, "app-update.yml"), "utf8"));
  } catch {
    return [];
  }
}

/**
 * Plan 365: Windows' engine, electron-updater's NSIS updater behind the same surface. Ready means the downloaded
 * installer's signature was checked as Terno's (win-signature.ts), on every download, a cached one too; anything else is
 * the validator's refusal. Installing runs the installer silently and starts Terno again; a ready update also installs
 * at any quit, as Squirrel does on the Mac.
 */
function nsisEngine(o: { feed: FeedConfig; handlers: EngineHandlers }, ses: Electron.Session): Engine {
  const updater = new NsisUpdater();
  (updater as unknown as { httpExecutor: { cachedSession: unknown } }).httpExecutor.cachedSession = ses;
  updater.logger = null;
  updater.autoDownload = false;
  // a quit installs only an installer Terno's own check passed (armed below): electron-updater arms its quit handler as
  // soon as a download lands, a cached one too, before any check of ours (Astra's review)
  updater.autoInstallOnAppQuit = false;
  const armQuitInstall = () => {
    updater.autoInstallOnAppQuit = true;
    (updater as unknown as { addQuitHandler(): void }).addQuitHandler();
  };
  updater.autoRunAppAfterInstall = true;
  updater.fullChangelog = false;
  (updater as unknown as { getOrCreateStagingUserId(): Promise<string> }).getOrCreateStagingUserId = async () => "00000000-0000-4000-8000-000000000000";
  updater.setFeedURL(o.feed);
  // electron-updater's own check passes when PowerShell fails: ours refuses (and runs again on the event below)
  updater.verifyUpdateCodeSignature = (names, file) => verifyUpdateSignature(file, names.length ? names : appUpdatePublishers());
  updater.on("download-progress", (p: { percent: number }) => o.handlers.progress(p.percent));
  // the installer this check passed, for this download (a check of an older download that ends late changes nothing):
  // installing runs electron-updater's current file, so it must be this one (Neon's review: an earlier ready update
  // must never let a later rejected download run)
  let verified: string | null = null;
  let downloads = 0;
  const installer = () => (updater as unknown as { installerPath: string | null }).installerPath;
  updater.on("update-downloaded", (info: { downloadedFile?: string }) => {
    const file = info.downloadedFile;
    const mine = downloads;
    if (!file) return o.handlers.squirrelError(new Error("code signature: no installer was downloaded"));
    void verifyUpdateSignature(file, appUpdatePublishers()).then((why) => {
      if (mine !== downloads) return;
      if (why) return o.handlers.squirrelError(new Error(`code signature: ${why}`));
      verified = file;
      armQuitInstall();
      o.handlers.ready();
    });
  });
  updater.on("error", () => {});

  let token: CancellationToken | null = null;
  return {
    async check(channel) {
      updater.channel = channel === "nightly" ? "nightly" : "latest";
      updater.allowDowngrade = false;
      updater.allowPrerelease = channel === "nightly";
      const result = await updater.checkForUpdates();
      // only this architecture's installer is an update for this copy
      return offerForWindows(result?.updateInfo, result?.isUpdateAvailable === true, process.arch);
    },
    async download() {
      // a new download is unchecked until its event says otherwise
      updater.autoInstallOnAppQuit = false;
      verified = null;
      downloads++;
      token = new CancellationToken();
      try {
        await updater.downloadUpdate(token);
      } finally {
        token = null;
      }
    },
    cancel() {
      token?.cancel();
      void ses.closeAllConnections();
    },
    quitAndInstall() {
      // silently, and Terno starts again once it's installed; only the installer that was checked
      // thrown: the controller's failed install brings Terno back after its shutdown (recover)
      if (!verified || installer() !== verified) throw new Error("code signature: the installer to run isn't the one that was checked");
      updater.quitAndInstall(true, true);
    },
  };
}
