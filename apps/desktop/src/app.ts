import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, networkInterfaces, release } from "node:os";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  MessageChannelMain,
  nativeImage,
  nativeTheme,
  net,
  Notification,
  powerMonitor,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
  systemPreferences,
  Tray,
  utilityProcess,
  webContents,
  type UtilityProcess,
  type WebContents,
  BaseWindow,
} from "electron";
import { titleSaveDialogs } from "./download-dialog";
import { closedMaximized, initialWindowSize, MIN_WINDOW, placeOnScreen, type WindowPlace } from "./window-size";
import { diagSession, log as diagLog } from "@terno/core/diag";
import { isLanguageSetting, t } from "@terno/i18n";
import { parseAppearance, titleBarOverlay, windowFrame, windowVibrancy, type Appearance } from "./appearance";
import { DesktopAttention, OpenRelay } from "./attention";
import { LinkReceiver, receiveLinks } from "./mail-links";
import type { OpenTarget } from "@terno/core/mail-link";
import { BUILD_ID, BUILD_VERSION } from "./diag/build-info";
import { mainDiag } from "./diag/main";
import { RestartPolicy } from "./diag/supervisor";
import { backendEnv, devModeOf, takeDevAiEnv } from "./dev-mode";
import { devToolsAllowed, packagedApp } from "./debugging";
import { rendererFile } from "./renderer-path";
import type { BackendToMain, MainToBackend } from "./ipc";
import { readLegacySecrets } from "./keychain-helper";
import { legacyReply, secretReply } from "./secret-service";
import { NetworkWatch } from "./network-watch";
import { FocusReporter } from "./window-focus";
import { backstopAllows, mailImageHeaders, mailImageRequestHeaders, originOf, requestFrame } from "./network-backstop";
import { DB_FILE } from "./legacy-profile";
import { registerPrint } from "./print";
import { registerMboxExport } from "./mbox-export";
import { registerAttachmentOpen } from "./attachment-open";
import { fetchModel } from "./speech/downloader";
import { SpeechHost } from "./speech/host";
import { registerClipboardFiles, type ClipboardFilesHost } from "./clipboard-files";
import { quarantineDownloads } from "./download-quarantine";
import { quarantine } from "./quarantine";
import { isTrustedSender, testImapInsecure, testPdfDir, testSmtpPort } from "./print-policy";
import { demoFilesWanted, testClock, testDevAi, testNetLog } from "./test-hooks";
import { demoFacesDir, takeDemoCorpus } from "./demo-corpus";
import { ContactsReader, EngineRuns } from "./contacts";
import { CONTACTS_SETTINGS_URL } from "./contacts-settings";
import { clockArgs } from "./window-clock";
import { menuTemplate } from "./menu";
import { readLanguage, switchLanguage, writeLanguage } from "./locale";
import type { MenuCommand } from "./print-commands";
import { swipeCommand } from "./swipe";
import { LEGACY_STORAGE_PENDING } from "./profile";
import { coordinateShutdown, type BackendOutcome, type ShutdownOutcome } from "./shutdown";
import { DraftFlushRequests, type DraftFlush } from "./draft-flush";
import { BackendRetirement } from "./backend-retirement";
import { NativeReloads, nativeReloadKey } from "./native-reload";
import type { UpdateController } from "./updates/controller";
import { startUpdates } from "./updates/main";
import { offerInstall } from "./install-main";
import { MailboxHost } from "./mailbox/host";
import { DefaultMail } from "./default-mail";
import { WindowsDefaultMail } from "./default-mail-win";
import { LoginItem, StoreLoginItem, atLogin } from "./login-item";
import { bridgeAliasPath, HELPER_FILE, helperRunner, isStorePackage, StorePackage, storeAumid } from "./store-package";
import { AGENT_APP_IDS, AGENT_APP_STATUSES, AgentApps, canConnectAgents, readLoginShell, type AgentAppId, type AgentAppStatus } from "./agent-apps";
import { TEST_BUILD } from "./test-build";
import { EngineCache, loadCacheKey } from "./code-cache";
import type { MailboxGate } from "@terno/core/mailbox";
import { closeAction, closesToTray, dotBitmap, quitRequest, TrayHost, WINDOWS_APP_ID, windowsNotice, withDot } from "./tray";

// V8 compile cache for the main bundle (t3code trick): faster subsequent boots.
try {
  (require("node:module") as { enableCompileCache?: (dir?: string) => void }).enableCompileCache?.();
} catch {
  /* older runtimes */
}

// main.ts named the app and set userData (profile.ts) before loading this
// plan 365: Windows shows a notification only for an app with this id, the one its installer's shortcuts carry
// (plan 368: the Store's copy has its package's, which Windows gives it; another id would orphan its notifications)
if (process.platform === "win32" && !isStorePackage(process)) app.setAppUserModelId(WINDOWS_APP_ID);
/** plan 365: Windows keeps Terno running in the tray when its last window closes (tray.ts); null elsewhere */
let trayHost: TrayHost | null = null;
/** plan 366 (Windows): startup has opened its window (or stayed in the tray); a launch or the tray asking before then only asks for one (Codex code review #3) */
let startupDone = false;
let windowWanted = false;
/** plan 366 (Windows): a window with no page that hears the session end (sign-out, shutdown) whether or not a mail window is open */
let sessionWatcher: BaseWindow | null = null;
/** the dev server's page, never in a packaged app: there TERNO_DEV_URL would put a foreign page behind the preload (plan 283) */
const packaged = packagedApp(app.isPackaged, __dirname);
const isDev = devModeOf({ devUrl: process.env.TERNO_DEV_URL, packaged });
/** plan 283: DevTools exist only in an unpackaged run; every window takes this */
const devTools = devToolsAllowed(packaged);
const demo = process.env.TERNO_DEMO === "1" || process.argv.includes("--demo");
/** plan 292: the written demo mailbox's folder, a dev build's demo only; out of the environment the backend inherits */
const demoCorpus = takeDemoCorpus(process.env, demo, packaged);
/** plan 328: the written demo's faces (a dev build's demo; the backend uses them when the profile is the written one) */
const demoFaces = demoFacesDir(__dirname, demo, packaged);
// plan 146's keys, out of main's environment before anything is spawned: only the backend gets them, in Dev mode
const devAiEnv = takeDevAiEnv(process.env);
/** plan 146: a local build, whose keys Dev mode may read; plan 161: the rating's frozen build too (test-hooks.ts) */
const devMode = devModeOf({ devUrl: process.env.TERNO_DEV_URL, packaged: app.isPackaged }) || testDevAi(process.env, app.isPackaged, demo);
/** Smoke runs open windows behind whatever the person at the machine is doing: never activated, never focused. */
const background = process.env.TERNO_TEST_BACKGROUND === "1";
/**
 * Plan 161/167: the demo's fixed clock, as a shift from the real one taken once, so the backend (on every start, a restart
 * too) and each window read the same instant and run on together. Null on every normal launch.
 */
const testNow = testClock(process.env, demo);
const clockShift = testNow === null ? null : testNow - Date.now();
/** Show a window and bring Terno forward, except in a background test run, where it only appears. */
function present(win: BrowserWindow, focus = true): void {
  if (background) return win.showInactive();
  win.show();
  if (focus) win.focus();
}

// Privileged scheme: standard + secure origin and, crucially, V8 code cache for renderer scripts (file:// has none).
protocol.registerSchemesAsPrivileged([
  // stream: the send sound (plan 170) is media, which Electron reads from a custom scheme only with it
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true, stream: true } },
]);

const RENDERER_DIR = join(__dirname, "renderer");
const APP_ORIGIN = "app://terno";
/** the renderer's origin when the app was called Única (its localStorage moves once, see carryLegacyLocalStorage) */
const LEGACY_ORIGIN = "app://unica";
/** an empty page on either origin, to read or write its localStorage */
const STORAGE_PAGE = "/__storage-migration";
const CSP = [
  "default-src 'self'",
  // plan 587: compiling WebAssembly (TinyASR's engine), not eval
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https: http: cid:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self' about: data:",
  "object-src 'none'",
  "base-uri 'none'",
].join("; ");

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".wav": "audio/wav",
  ".json": "application/json",
  ".wasm": "application/wasm",
};

function registerAppProtocol() {
  protocol.handle("app", async (request) => {
    const url = new URL(request.url);
    if (url.pathname === STORAGE_PAGE) return new Response("<!doctype html><title></title>", { headers: { "Content-Type": "text/html", "Content-Security-Policy": CSP } });
    let path: string;
    try {
      path = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
    } catch {
      return new Response("bad request", { status: 400 });
    }
    const file = rendererFile(RENDERER_DIR, path);
    if (!file) return new Response("forbidden", { status: 403 });
    const target = existsSync(file) ? file : join(RENDERER_DIR, "index.html");
    const res = await net.fetch(pathToFileURL(target).toString());
    const headers = new Headers(res.headers);
    headers.set("Content-Type", MIME[extname(target)] ?? headers.get("Content-Type") ?? "application/octet-stream");
    headers.set("Content-Security-Policy", CSP);
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(res.body, { status: 200, headers });
  });
}

// ───────────────────────────── the renderer's network fence ─────────────────────────────

/** where the app's own page is loaded from */
function rendererOrigins(): string[] {
  const dev = isDev ? originOf(process.env.TERNO_DEV_URL!) : null;
  return [APP_ORIGIN, ...(dev ? [dev] : [])];
}

/**
 * The backend polices its own connections; this fences the renderer over
 * http(s)/ws(s) (app:// and data: never hit the network). Only loopback, and
 * images a mail frame loads (plan 37), get through: see backstopAllows. The
 * renderer reaches nothing else itself (mail, AI, icons, updates and reports
 * go through the backend and main's own sessions), so this holds for
 * everyone (plan 97: it no longer follows local mode).
 */
function installNetworkBackstop() {
  const appOrigins = rendererOrigins();
  session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] }, (details, callback) => {
    // frames are only looked at when they can matter: an image
    const frame = details.resourceType === "image" ? requestFrame(details.frame) : null;
    callback({ cancel: !backstopAllows({ url: details.url, resourceType: details.resourceType, frame }, { appOrigins }) });
  });
  // plan 295: a mail frame's pictures are readable by it (the reader fetches them in CORS mode, without cookies), and
  // they go without the Origin that mode adds; only picture requests pass through main for this
  const pictures = { urls: ["http://*/*", "https://*/*"], types: ["image" as const] };
  session.defaultSession.webRequest.onBeforeSendHeaders(pictures, (details, callback) => {
    const requestHeaders = mailImageRequestHeaders({ resourceType: details.resourceType, frame: requestFrame(details.frame) }, details.requestHeaders, { appOrigins });
    callback(requestHeaders ? { requestHeaders } : {});
  });
  session.defaultSession.webRequest.onHeadersReceived(pictures, (details, callback) => {
    const responseHeaders = mailImageHeaders({ resourceType: details.resourceType, frame: requestFrame(details.frame) }, details.responseHeaders ?? {}, { appOrigins });
    callback(responseHeaders ? { responseHeaders } : {});
  });
}

// ───────────────────────────── backend utility process ─────────────────────────────

let backend: UtilityProcess | null = null;
let backendRetirement: BackendRetirement | null = null;
let backendReady: Promise<void> = Promise.resolve();
let releaseReadyWaiters: () => void = () => {};
let clientSeq = 0;
let backendInstance = 0;
const restarts = new RestartPolicy();
const ENGINE_CACHE_DIR = "engine-cache";
let engineCache: EngineCache | undefined;
/** plan 426: the code cache's key from the keychain (null: none, the engine compiles) */
let engineCacheKey: Buffer | null = null;
const ENGINE_CACHE_KEY = "engine-cache.key";
/** how long the first engine waits for the keychain's answer before it starts without the cache */
const ENGINE_CACHE_KEY_WAIT_MS = 500;
const within = <T>(ms: number, p: Promise<T>): Promise<T | null> => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms).unref())]);
const windows = new Set<BrowserWindow>();

/** Plan 20: VPNs, Wi-Fi changes and wakes, told to the backend so mail resumes in seconds (network-watch.ts). */
const networkWatch = new NetworkWatch({
  platform: process.platform,
  spawn: (command, args, options) => spawn(command, args, options),
  interfaces: () => networkInterfaces(),
  isOnline: () => net.isOnline(),
  onChange: (change) => !backendRetirement?.retiring && backend?.postMessage({ type: "network", ...change } satisfies MainToBackend),
  onFailure: (f) => diagLog.warn("net.watch_failed", { attempt: f.attempt, ...(f.errno && { errno: f.errno }), ...(f.exitCode !== null && { exitCode: f.exitCode }) }),
});

/** A Terno window has focus (a hidden print window never has it). A plain read: plan 335's code notices ask it too. */
function ternoFocused(): boolean {
  const w = BrowserWindow.getFocusedWindow();
  return Boolean(w && windows.has(w));
}

/** Plan 176: a Terno window's focus, told to the backend as it changes (window-focus.ts). */
const windowFocus = new FocusReporter({
  focused: ternoFocused,
  tell: (focused) => {
    if (backendRetirement?.retiring || !backend) return false;
    backend.postMessage({ type: "focus", focused } satisfies MainToBackend);
    return true;
  },
});
app.on("browser-window-focus", () => windowFocus.changed());
app.on("browser-window-blur", () => windowFocus.changed());

/** Plan 95: the mailbox gate (being migrated, or why it can't open), pushed to every window. */
const mailbox = new MailboxHost({
  publish: (gate: MailboxGate) => {
    for (const w of windows) if (!w.isDestroyed()) w.webContents.send("terno:mailbox-event", gate);
  },
  start: () => restartEngine(),
  alive: () => backend !== null,
});

/** the agents' bridge in Resources/bin: an .exe on Windows (plan 365) */
const BRIDGE_FILE = process.platform === "win32" ? "terno-mcp.exe" : "terno-mcp";

function agentPaths() {
  const userData = app.getPath("userData");
  // plan 365: on Windows the endpoint is a named pipe whose random name this file holds (agent-socket.ts)
  return { socketPath: join(userData, process.platform === "win32" ? "agent.pipe" : "agent.sock"), tokenPath: join(userData, "agent.token") };
}

function resourcesDir() {
  return app.isPackaged ? process.resourcesPath : join(__dirname, "..", "resources");
}

/** Main's free-form lines: the log keeps that one happened (never its text); a dev build also prints it. */
function log(level: "info" | "warn" | "error", message: string) {
  diagLog[level]("log.message", { source: "main" });
  if (!app.isPackaged) process.stderr.write(`[main:${level}] ${message}\n`);
}

// ───────────────────────────── plan 328: the Mac's Contacts reader, run for the backend ─────────────────────────────

/** the packaged app's reader, or a dev build's own (build.mjs); none for the demo mailbox, which never reads the Mac's */
const contactsPath = process.platform !== "darwin" || demo ? null : packaged ? join(process.resourcesPath, "bin", "terno-contacts") : join(__dirname, "native", "terno-contacts");
const contactsReader =
  contactsPath && existsSync(contactsPath)
    ? new ContactsReader({
        path: contactsPath,
        spawn: (command, args, options) => spawn(command, args, options),
        onChange: () => backend?.postMessage({ type: "contacts-changed" } satisfies MainToBackend),
        onFailure: (exitCode) => diagLog.warn("contacts.helper_failed", { exitCode: exitCode ?? -1 }),
      })
    : null;
/** plan 587: Apple's speech recognition, the packaged app's or a dev build's own */
const speechPath = process.platform !== "darwin" ? null : packaged ? join(process.resourcesPath, "bin", "terno-speech") : join(__dirname, "native", "terno-speech");
/** listings under way, per engine and by its id (a cancel stops the reader's run; an ack lets it read on) */
const contactsRuns = new EngineRuns<UtilityProcess>();

/** Runs what the backend asked of the reader and answers that backend (a restarted one never gets an old answer). */
async function answerContacts(child: UtilityProcess, msg: Extract<BackendToMain, { type: "contacts" }>): Promise<void> {
  const post = (m: MainToBackend) => {
    if (backend === child) child.postMessage(m);
  };
  if (!contactsReader) return post({ type: "contacts-result", id: msg.id, ok: false });
  try {
    if (msg.op !== "list") return post({ type: "contacts-result", id: msg.id, ok: true, access: await contactsReader[msg.op]() });
    const abort = new AbortController();
    const listing = contactsReader.list((lines) => post({ type: "contacts-lines", id: msg.id, lines }), abort.signal);
    // ids start again with each engine: its runs are its own (Codex code review)
    const forget = contactsRuns.add(child, msg.id, { abort, ack: listing.ack });
    try {
      await listing.done;
    } finally {
      forget();
    }
    post({ type: "contacts-result", id: msg.id, ok: true });
  } catch {
    // never its text: the backend keeps what it shows
    post({ type: "contacts-result", id: msg.id, ok: false });
  }
}

function startBackend() {
  if (backend || quitState !== "running") return;
  const userData = app.getPath("userData");
  mkdirSync(userData, { recursive: true });
  const instance = ++backendInstance;
  const startedAt = Date.now();
  engineCache ??= new EngineCache(join(userData, ENGINE_CACHE_DIR), BUILD_VERSION);
  const cache = engineCache;
  cache.key = engineCacheKey;
  const child = utilityProcess.fork(join(__dirname, "backend-boot.cjs"), cache.args(), { serviceName: "Terno Mail Engine", stdio: "inherit", env: backendEnv(process.env, devAiEnv, devMode) });
  // plan 426: the cache's key, before anything else (backend-boot.ts runs the bundle once it's here)
  const key = cache.message();
  if (key) child.postMessage(key satisfies MainToBackend);
  const retirement = new BackendRetirement(child);
  backend = child;
  backendRetirement = retirement;
  restarts.started(startedAt);
  diagLog.info("backend.started", { attempt: restarts.attempt });
  let resolveReady!: () => void;
  backendReady = new Promise((r) => (resolveReady = r));
  releaseReadyWaiters = () => resolveReady();
  child.on("message", (msg: BackendToMain) => {
    if (backend !== child || retirement.retiring) return;
    switch (msg.type) {
      case "code-cache":
        diagLog.info("backend.code_cache", { codeCache: msg.outcome });
        break;
      case "ready":
        resolveReady();
        mainDiag.setEngine("running");
        diagLog.info("backend.ready", { attempt: restarts.attempt, durationMs: Date.now() - startedAt });
        // migrations are done and the mailbox opened: an install that just happened counts as applied now
        updates?.backendReady();
        break;
      case "gate":
        mailbox.reported(msg.gate);
        break;
      case "open-failed":
        mailbox.failed(instance, msg.gate);
        updates?.mailboxFailed(msg.gate);
        break;
      case "shutdown-result":
        if (shutdownWaiters.has(msg.id)) {
          shutdownWaiters.get(msg.id)!(msg.outcome);
          shutdownWaiters.delete(msg.id);
        } else if (msg.outcome !== "sending" && quitState === "running") {
          // it closed after main stopped waiting (an install put off on a timeout): a fresh backend takes over
          void stopBackend();
        }
        break;
      case "sends-idle":
        for (const cb of sendsIdleWaiters.splice(0)) cb();
        break;
      case "diag":
        mainDiag.backendEntries(instance, msg.entries);
        break;
      case "diag-ring":
        mainDiag.backendRing(instance, msg.crumbs);
        break;
      case "diag-record":
        mainDiag.backendRecord(instance, msg.record);
        break;
      case "policy":
        mainDiag.setPolicy(msg);
        void followLanguage(msg.language);
        break;
      case "badge":
        attention.badge(msg.count);
        break;
      case "notify":
        attention.notify(msg.notice, msg.code);
        break;
      case "open-external":
        if (/^https:\/\//i.test(msg.url)) void shell.openExternal(msg.url);
        break;
      case "contacts":
        void answerContacts(child, msg);
        break;
      case "contacts-cancel":
        contactsRuns.get(child, msg.id)?.abort.abort();
        break;
      case "contacts-ack":
        contactsRuns.get(child, msg.id)?.ack();
        break;
      case "contacts-watch":
        contactsReader?.watch(msg.on);
        break;
      case "secret":
        // plan 293 (CASA 4.1.4): a failure crosses with no text, and is logged by its operation and category only
        void secretReply(msg, safeStorage, (op) => diagLog.warn("keychain.secret_failed", { op, errorCategory: "secret_storage_failed" })).then((reply) => child.postMessage(reply satisfies MainToBackend));
        break;
      case "legacy-secrets":
        // sealed by Única: opened by the helper under the old name, sealed again by the backend
        void legacyReply(msg, readLegacySecrets, () => diagLog.warn("keychain.secret_failed", { op: "legacy", errorCategory: "secret_storage_failed" })).then((reply) => child.postMessage(reply satisfies MainToBackend));
        break;
    }
  });
  child.on("exit", (code) => {
    if (backend !== child) return;
    backend = null;
    // plan 328: its watcher and listings go with it (a restarted backend asks again while the switch is on)
    contactsReader?.stop();
    backendRetirement = null;
    resolveReady();
    // nothing is sending any more, and a shutdown it didn't answer won't be
    for (const resolve of shutdownWaiters.values()) resolve("forced");
    shutdownWaiters.clear();
    for (const cb of sendsIdleWaiters.splice(0)) cb();
    if (retirement.retiring) {
      if (quitState === "running") restartEngine();
      return;
    }
    // windows waiting for this backend stop waiting (they reconnect to the next one)
    releaseReadyWaiters();
    // plan 95: it explained why the mailbox can't open; the window says so, and nothing restarts it on a timer
    if (mailbox.exited(instance)) {
      if (!backend) mainDiag.setEngine("stopped");
      return;
    }
    // plan 231: it ended with a quit under way (a restart or logout signals every process): logged, not a crash, so
    // the bytecode cache stays and nothing restarts it
    if (quitState !== "running") return void mainDiag.backendExited(instance, code, restarts.attempt);
    cache.crashed();
    mainDiag.backendExited(instance, code, restarts.attempt);
    const delay = restarts.exited(Date.now());
    if (delay === null) {
      diagLog.error("backend.stopped", { attempt: restarts.attempt });
      mainDiag.setEngine("stopped");
      return;
    }
    mainDiag.setEngine("restarting");
    diagLog.info("backend.restart_scheduled", { attempt: restarts.attempt, delayMs: delay });
    setTimeout(() => {
      if (backend || quitState !== "running" || instance !== backendInstance) return;
      startBackend();
      for (const w of windows) void connectWindow(w);
    }, delay);
  });
  child.postMessage({
    type: "init",
    dbPath: join(userData, DB_FILE),
    demo,
    dev: isDev,
    devMode,
    // plan 345: main's own isDev (never a packaged app), and never a test build
    proStandIn: isDev && TEST_BUILD === undefined,
    ...agentPaths(),
    version: app.getVersion(),
    diag: { session: diagSession(), build: BUILD_ID, channel: mainDiag.channel },
    testSmtpPort: testSmtpPort(process.env, app.isPackaged, demo) ?? undefined,
    testImapInsecure: testImapInsecure(process.env, demo) || undefined,
    testNow: clockShift === null ? undefined : Date.now() + clockShift,
    testNetLog: testNetLog(process.env, demo) ?? undefined,
    demoCorpus: demoCorpus ?? undefined,
    contacts: contactsReader !== null,
    demoFaces: demoFaces ?? undefined,
    demoFiles: demoFilesWanted(process.env, process.argv, demo) || undefined,
    // a restarted backend starts from what the network is now
    online: net.isOnline(),
    // a restarted backend starts from whether a window has focus now; later changes are told as they happen
    focused: windowFocus.current(),
  } satisfies MainToBackend);
}

// ───────────────────────────── quitting: drafts, then the backend (shutdown.ts) ─────────────────────────────

/** running → stopping (the coordinated shutdown) → stopped (the backend closed; quitting goes through) */
let quitState: "running" | "stopping" | "stopped" = "running";
let shutdownSeq = 0;
const shutdownWaiters = new Map<number, (outcome: BackendOutcome) => void>();
const sendsIdleWaiters: (() => void)[] = [];
/** renderers that flush their drafts when asked (they say so once their page is up) */
const flushRequests = new DraftFlushRequests();
let shutdownFlushes: DraftFlush[] = [];
let updates: UpdateController | null = null;

ipcMain.on("terno:flush-ready", (e, document: unknown) => {
  if (trusted(e) && ownedContents(e.sender)) flushRequests.ready(e.sender, document);
});
ipcMain.on("terno:flush-done", (e, id: unknown, saved: unknown, document: unknown) => {
  if (trusted(e)) flushRequests.answer(e.sender, id, saved, document);
});

function flushWindows(hold: boolean): Promise<boolean>[] {
  shutdownFlushes = [...windows].filter((w) => !w.isDestroyed()).map((w) => flushRequests.request(w.webContents, hold));
  return shutdownFlushes.map((request) => request.saved);
}

function releaseFlushWindows(): void {
  for (const request of shutdownFlushes.splice(0)) request.release();
}

const ownedContents = (target: WebContents) => [...windows].some((w) => !w.isDestroyed() && w.webContents === target);
const nativeReloads = new NativeReloads<WebContents>({
  allowed: (target) => quitState === "running" && !target.isDestroyed() && ownedContents(target),
  ready: (target) => flushRequests.isReady(target),
  flush: (target) => flushRequests.request(target, true),
  reload: (target, ignoreCache) => ignoreCache ? target.reloadIgnoringCache() : target.reload(),
  stop: (target) => { if (!target.isDestroyed()) target.stop(); },
  warn: (target, id) => target.send("terno:reload-refused", id),
  watch: (target, events) => {
    const navigating = (_event: Electron.Event, _url: string, inPlace: boolean, main: boolean) => { if (main && !inPlace) events.navigating(); };
    const failed = (_event: Electron.Event, _code: number, _description: string, _url: string, main: boolean) => { if (main) events.failed(); };
    target.on("did-start-navigation", navigating);
    target.on("did-navigate", events.committed);
    target.on("did-fail-load", failed);
    target.on("did-fail-provisional-load", failed);
    target.on("destroyed", events.destroyed);
    return () => {
      target.removeListener("did-start-navigation", navigating);
      target.removeListener("did-navigate", events.committed);
      target.removeListener("did-fail-load", failed);
      target.removeListener("did-fail-provisional-load", failed);
      target.removeListener("destroyed", events.destroyed);
    };
  },
});
ipcMain.on("terno:reload-anyway", (event, id: unknown) => {
  if (trusted(event)) nativeReloads.force(event.sender, id);
});

function reloadFocused(ignoreCache: boolean, focusedWindow?: BaseWindow): void {
  if (quitState !== "running") return;
  const target = webContents.getFocusedWebContents();
  if (target?.isDestroyed()) return;
  const owner = [...windows].find((w) => !w.isDestroyed() && (target ? w.webContents === target || w.webContents.devToolsWebContents === target : w === focusedWindow));
  if (owner) void nativeReloads.request(owner.webContents, ignoreCache);
}

const reloadKeyBindings = new Map<WebContents, () => void>();
function bindReloadKeys(source: WebContents, target: WebContents): void {
  if (reloadKeyBindings.has(source)) return;
  const input = (event: Electron.Event, input: Electron.Input) => {
    const ignoreCache = nativeReloadKey(input, process.platform);
    if (ignoreCache === null) return;
    event.preventDefault();
    if (!input.isAutoRepeat && quitState === "running" && ownedContents(target)) void nativeReloads.request(target, ignoreCache);
  };
  const cleanup = () => {
    source.removeListener("before-input-event", input);
    source.removeListener("destroyed", cleanup); target.removeListener("destroyed", cleanup);
    reloadKeyBindings.delete(source);
  };
  reloadKeyBindings.set(source, cleanup);
  source.on("before-input-event", input); source.once("destroyed", cleanup);
  if (source !== target) target.once("destroyed", cleanup);
}

function shutdownBackend(o: { deadlineMs: number; force: boolean }): Promise<BackendOutcome> | null {
  const child = backend;
  if (!child) return null;
  const id = ++shutdownSeq;
  return new Promise((resolve) => {
    shutdownWaiters.set(id, resolve);
    child.postMessage({ type: "shutdown", id, deadlineMs: o.deadlineMs, force: o.force } satisfies MainToBackend);
  });
}

/** Keep authority owned until the captured utility's exit event, even if kill fails. */
function stopBackend(): Promise<boolean> {
  const retirement = backendRetirement;
  const stopped = retirement ? retirement.retire() : Promise.resolve(true);
  releaseReadyWaiters();
  return stopped;
}

async function shutdown(force: boolean, trigger: "quit" | "restart"): Promise<ShutdownOutcome> {
  const started = Date.now();
  const r = await coordinateShutdown({ flushWindows, releaseWindows: releaseFlushWindows, shutdownBackend, setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) }, { force });
  if (r.outcome === "closed" || r.outcome === "forced" || (r.outcome === "timeout" && force)) {
    if (!(await stopBackend())) {
      shutdownWaiters.clear();
      releaseFlushWindows();
      return "timeout";
    }
  }
  for (const request of shutdownFlushes) request.commit();
  shutdownWaiters.clear();
  if (r.draftsTimedOut) diagLog.warn("shutdown.drafts_timeout", { count: r.draftsTimedOut });
  diagLog.info("shutdown.done", { outcome: r.outcome, durationMs: Date.now() - started, trigger });
  return r.outcome;
}

function enableReload(enabled: boolean): void {
  if (!enabled) nativeReloads.cancelAll();
  const visit = (menu: Electron.Menu) => {
    for (const item of menu.items) {
      if (item.id === "native-reload" || item.id === "native-force-reload") item.enabled = enabled;
      if (item.submenu) visit(item.submenu);
    }
  };
  const menu = Menu.getApplicationMenu();
  if (menu) visit(menu);
}

/** "Restart now": a send in flight defers installation and restores editing. */
async function shutdownForInstall(): Promise<ShutdownOutcome> {
  if (quitState !== "running") return quitState === "stopped" ? "closed" : "timeout";
  quitState = "stopping";
  enableReload(false);
  const outcome = await shutdown(false, "restart");
  quitState = outcome === "closed" ? "stopped" : "running";
  enableReload(quitState === "running");
  if (quitState === "running" && !backend) restartEngine();
  return outcome;
}

/** "Reintentar" after the engine stopped: a fresh series of attempts. */
function restartEngine() {
  if (backend || quitState !== "running") return;
  restarts.reset();
  diagLog.info("engine.restarted");
  startBackend();
  for (const w of windows) void connectWindow(w);
}

/** Gives the window's renderer a direct MessagePort to the backend. */
async function connectWindow(win: BrowserWindow) {
  const child = backend;
  const retirement = backendRetirement;
  if (!child || retirement?.retiring || win.isDestroyed()) return;
  const document = win.webContents.mainFrame;
  await backendReady;
  if (!child || backend !== child || retirement?.retiring || win.isDestroyed() || win.webContents.mainFrame !== document) return;
  const { port1, port2 } = new MessageChannelMain();
  try {
    child.postMessage({ type: "port", clientId: `renderer-${++clientSeq}` } satisfies MainToBackend, [port1]);
    win.webContents.postMessage("terno:backend-port", null, [port2]);
  } catch { port1.close(); port2.close(); }
}

// ───────────────────────────── Dock badge and notifications (plan 41, attention.ts) ─────────────────────────────

/** A click opens its conversation in the window brought forward, once that window's page listens. */
const openRelay = new OpenRelay((windowId, target) => {
  const win = BrowserWindow.fromId(windowId);
  if (win && windows.has(win) && !win.isDestroyed()) win.webContents.send("terno:open", target);
});

/** A notification's click or a link: in the window brought forward (macOS keeps Terno running with every window closed: one comes back). */
function openInWindow(target: OpenTarget): void {
  const win = BrowserWindow.getFocusedWindow() ?? [...windows].find((w) => !w.isDestroyed()) ?? createWindow();
  // quitting: no window comes back for it
  if (!win) return;
  if (win.isMinimized()) win.restore();
  present(win);
  openRelay.want(win.id, target);
}

// plan 201: links to emails, listened for before the app is ready (macOS sends a launching link early), held until a window is
const links = new LinkReceiver(openInWindow);
receiveLinks(app, process.argv, links);

/**
 * Plan 335: a code notice was shown in this profile at some point. A launch sweeps an earlier run's only then: asking
 * Notification Center for them starts Electron's notifications, which asks for permission (Codex code review #7).
 */
const codeNoticesMarker = () => join(app.getPath("userData"), "code-notices");
let codeNoticesShown = false;

const attention = new DesktopAttention({
  setBadge: (text) => {
    app.dock?.setBadge(text);
    // plan 365: Windows has no badge: a dot on the taskbar button, the count in the tray's tooltip
    trayHost?.badge(text);
  },
  supported: () => Notification.isSupported(),
  // plan 365: Windows toasts have no subtitle: it leads the body there
  create: (options) => new Notification(process.platform === "win32" ? windowsNotice(options) : options),
  open: (threadId, accountId) => openInWindow({ kind: "thread", threadId, ...(accountId !== undefined && { accountId }) }),
  shown: (count) => diagLog.info("notify.shown", { count }),
  failed: () => diagLog.warn("notify.failed", { errorClass: "NotificationFailed" }),
  // plan 335: a code's notice
  focused: ternoFocused,
  copy: (code) => clipboard.writeText(code),
  codeCopied: (messageId) => {
    diagLog.info("notify.code_copied", {});
    // the backend running now: a restarted one has the same mailbox, so the message is the same
    if (backend && !backendRetirement?.retiring) backend.postMessage({ type: "code-copied", messageId } satisfies MainToBackend);
  },
  remove: (id) => Notification.remove(id),
  codeShown: () => {
    if (codeNoticesShown) return;
    codeNoticesShown = true;
    try {
      writeFileSync(codeNoticesMarker(), "");
    } catch {
      // only the next launch's sweep is lost
    }
  },
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
});

ipcMain.on("terno:open-ready", (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (win && trusted(e)) openRelay.listening(win.id);
});

// ───────────────────────────── renderer storage from Única ─────────────────────────────

/**
 * localStorage belongs to an origin, and the renderer moved from app://unica
 * to app://terno. In a profile that came from Única (profile.ts leaves a
 * marker), a hidden window reads what the old origin kept (the cached
 * appearance, first-run progress) and writes it under the new one without
 * overwriting anything; the old origin is cleared only after every key reads
 * back, and the marker goes (a failure retries on the next launch). The
 * renderer renames the keys themselves (theme.js).
 */
async function carryLegacyLocalStorage(): Promise<void> {
  const pending = join(app.getPath("userData"), LEGACY_STORAGE_PENDING);
  if (!existsSync(pending)) return;
  const done = () => rmSync(pending, { force: true });
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, devTools } });
  try {
    await win.loadURL(`${LEGACY_ORIGIN}${STORAGE_PAGE}`);
    const entries = JSON.parse(await win.webContents.executeJavaScript("JSON.stringify(Object.entries(localStorage))")) as [string, string][];
    if (entries.length) {
      await win.loadURL(`${APP_ORIGIN}${STORAGE_PAGE}`);
      const verified = (await win.webContents.executeJavaScript(
        `(() => { const e = ${JSON.stringify(entries)}; for (const [k, v] of e) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); return e.every(([k]) => localStorage.getItem(k) !== null); })()`,
      )) as boolean;
      if (!verified) throw new Error("the copied keys didn't read back");
      await session.defaultSession.clearStorageData({ origin: LEGACY_ORIGIN, storages: ["localstorage"] });
      log("info", `moved ${entries.length} localStorage key(s) from ${LEGACY_ORIGIN} to ${APP_ORIGIN}`);
    }
    done();
  } catch (error) {
    diagLog.warn("legacy.storage_failed", { errorClass: error instanceof Error ? error.name : "Error" });
  } finally {
    win.destroy();
  }
}

// ───────────────────────────── appearance ─────────────────────────────

const appearancePath = () => join(app.getPath("userData"), "appearance.json");

/** Read once at launch so the first window opens with the right background and vibrancy (no flash). */
function readAppearance(): Appearance | null {
  try {
    return parseAppearance(JSON.parse(readFileSync(appearancePath(), "utf8")));
  } catch {
    return null;
  }
}

let appearance: Appearance | null = null;
let appearanceWrite: ReturnType<typeof setTimeout> | null = null;

/** What each window was last dressed in: setting the same vibrancy and background again can flash it on macOS. */
const dressed = new WeakMap<BrowserWindow, string>();
/** plan 366: the windows made with Windows' button overlay (setTitleBarOverlay throws on any other) */
const overlaid = new WeakSet<BrowserWindow>();

function applyAppearanceTo(win: BrowserWindow, a: Appearance) {
  const key = JSON.stringify([a, nativeTheme.prefersReducedTransparency]);
  if (dressed.get(win) === key) return;
  dressed.set(win, key);
  if (process.platform !== "darwin") {
    win.setBackgroundColor(a.background);
    if (overlaid.has(win)) win.setTitleBarOverlay(titleBarOverlay(a, nativeTheme.shouldUseDarkColors));
    return;
  }
  const vibrancy = windowVibrancy(true, a, nativeTheme.prefersReducedTransparency);
  win.setVibrancy(vibrancy ? "sidebar" : null);
  win.setBackgroundColor(vibrancy ? "#00000000" : a.background);
}

// the OS toggled reduced transparency (or the theme): every window follows at once
nativeTheme.on("updated", () => {
  if (!appearance) return;
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) applyAppearanceTo(win, appearance);
});

ipcMain.on("terno:appearance", (event, value: unknown) => {
  const next = parseAppearance(value);
  if (!next) return;
  const changed = JSON.stringify(next) !== JSON.stringify(appearance);
  appearance = next;
  if (nativeTheme.themeSource !== next.themeSource) nativeTheme.themeSource = next.themeSource;
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) applyAppearanceTo(win, next);
  if (!changed) return;
  if (appearanceWrite) clearTimeout(appearanceWrite);
  appearanceWrite = setTimeout(() => {
    try {
      writeFileSync(appearancePath(), JSON.stringify(appearance));
    } catch (error) {
      diagLog.warn("appearance.save_failed", { errno: (error as { code?: string }).code });
    }
  }, 300);
});

// ───────────────────────────── windows ─────────────────────────────

/** `focus`: brought to the front once painted (plan 365: back from the tray); otherwise shown without taking focus */
function createWindow(focus = false) {
  if (quitState !== "running") return;
  const isMac = process.platform === "darwin";
  const saved = appearance ?? readAppearance();
  if (saved && !appearance) {
    appearance = saved;
    nativeTheme.themeSource = saved.themeSource;
  }
  // named palettes render exactly: no vibrancy, the theme's own background from the first frame
  const vibrancy = windowVibrancy(isMac, saved, nativeTheme.prefersReducedTransparency);
  // most of the screen it opens on (centered there), not a fixed size a small screen can't hold
  const size = initialWindowSize(screen.getPrimaryDisplay().workAreaSize);
  // plan 366: back from the tray, where it was (only a tray host closes a window it keeps running behind)
  const place = trayHost ? placeOnScreen(trayPlace, screen.getAllDisplays().map((d) => d.workArea)) : null;
  const win = new BrowserWindow({
    ...(place?.bounds ?? size),
    minWidth: MIN_WINDOW.width,
    minHeight: MIN_WINDOW.height,
    show: false,
    title: "Terno",
    // plan 366: Windows draws only its buttons, over Terno's own top band; macOS and Linux as before
    ...windowFrame(process.platform, saved, nativeTheme.shouldUseDarkColors),
    // plan 189: elsewhere the menu bar sits in the window; it stays out of the way until Alt
    autoHideMenuBar: !isMac,
    // X11 draws it in the title bar and the switcher (macOS takes the bundle's)
    icon: isMac ? undefined : join(resourcesDir(), "icon.png"),
    // centered on the 52 px toolbar row
    trafficLightPosition: { x: 20, y: 19 },
    vibrancy: vibrancy ? "sidebar" : undefined,
    visualEffectState: "followWindow",
    backgroundColor: vibrancy ? "#00000000" : (saved?.background ?? (nativeTheme.shouldUseDarkColors ? "#1c1d22" : "#fcfcfa")),
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      devTools,
      spellcheck: true,
      // render at full speed while hidden so first paint is ready when shown (t3code)
      backgroundThrottling: false,
      // plan 167: the demo's fixed clock in the page too (window-clock.ts); nothing on a normal launch
      additionalArguments: clockArgs(clockShift),
    },
  });
  windows.add(win);
  if (process.platform === "win32") overlaid.add(win);
  // plan 170: a smoke run sends mail behind the person at the machine: its send sound stays silent too
  if (background) win.webContents.setAudioMuted(true);
  bindReloadKeys(win.webContents, win.webContents);
  // plan 468: a paste the user makes there can be the files a Finder copy holds
  clipboardFiles?.watch(win.webContents);
  win.webContents.on("devtools-opened", () => { const tools = win.webContents.devToolsWebContents; if (tools) bindReloadKeys(tools, win.webContents); });
  win.webContents.on("devtools-reload-page", () => {
    // Electron starts this navigation before emitting the noncancelable event.
    win.webContents.stop(); nativeReloads.cancel(win.webContents);
    if (flushRequests.resumeStopped(win.webContents)) void nativeReloads.request(win.webContents);
  });
  win.on("closed", () => windows.delete(win));
  // plan 473: a three-finger swipe is the menu's Back or Forward, for this window's renderer
  win.on("swipe", (_e, direction) => {
    const command = swipeCommand(direction);
    if (command && !win.isDestroyed() && quitState === "running") win.webContents.send("terno:command", command);
  });
  if (trayHost) {
    // plan 365: Terno stays in the tray, so its drafts are saved before the window (and its renderer) go
    win.on("close", (event) => closeToTray(win, event));
    // its place as it goes (bounds are gone once closed); a close that's held back only refreshes it
    let seenMaximized = place?.maximized ?? false;
    win.on("maximize", () => (seenMaximized = true));
    win.on("unmaximize", () => { if (!win.isMinimized()) seenMaximized = false; });
    win.on("close", () => {
      if (!win.isDestroyed()) trayPlace = { bounds: win.getNormalBounds(), maximized: closedMaximized({ minimized: win.isMinimized(), maximized: win.isMaximized(), seenMaximized }) };
    });
    win.on("closed", () => {
      if (windows.size === 0 && quitState === "running") trayHost?.closedToTray();
    });
  }
  win.once("ready-to-show", () => {
    if (place?.maximized) win.maximize();
    present(win, focus);
    win.webContents.setBackgroundThrottling(true);
    trayHost?.windowShown();
  });

  // Every (re)load gets a fresh port: the previous one died with the old document (and its draft flusher with it).
  // The port goes once the new document is committed (did-navigate: main frame, never in-page): sent when the
  // navigation only starts, it reached the old document, and a reload (⌘R, View → Reload) waited forever (plan 24).
  const windowId = win.id;
  win.webContents.on("did-start-navigation", (_e, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) { flushRequests.navigating(win.webContents); nativeReloads.navigating(win.webContents); openRelay.gone(windowId); }
  });
  win.webContents.on("did-navigate", () => { flushRequests.committed(win.webContents); void connectWindow(win); });
  win.webContents.on("destroyed", () => { nativeReloads.cancel(win.webContents); flushRequests.destroyed(win.webContents); });
  win.on("closed", () => openRelay.gone(windowId));

  // Links never navigate the app window; vetted schemes open in the system browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (quitState !== "running") { event.preventDefault(); return; }
    if (!url.startsWith("app://") && !(isDev && url.startsWith(process.env.TERNO_DEV_URL!))) event.preventDefault();
  });

  void win.loadURL(isDev ? process.env.TERNO_DEV_URL! : `${APP_ORIGIN}/`);
  return win;
}

/** plan 366: where the last window closed to the tray was, for the next one (this run only) */
let trayPlace: WindowPlace | null = null;

/** windows whose drafts were saved for closing: their next close goes through */
const flushedForClose = new WeakSet<BrowserWindow>();
/** how long a close waits for the page to save its drafts; past it the window stays (nothing is lost) */
const CLOSE_FLUSH_MS = 5000;

/**
 * Plan 365: closing a window while Terno keeps running (Windows) first asks its page to save what's being written, as
 * quitting does; the window goes once it has. If the page can't say it saved (it failed, or didn't answer in time) the
 * window stays open with the draft in it. A page that hasn't loaded has nothing to save. Quitting has its own flush.
 */
function closeToTray(win: BrowserWindow, event: Electron.Event): void {
  const action = closeAction({ quitState, saved: flushedForClose.has(win), pageReady: !win.webContents.isDestroyed() && flushRequests.isReady(win.webContents) });
  if (action === "wait") return event.preventDefault();
  if (action === "allow") return;
  event.preventDefault();
  if (closingWindows.has(win)) return;
  closingWindows.add(win);
  const request = flushRequests.request(win.webContents, true);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), CLOSE_FLUSH_MS)));
  void Promise.race([request.saved, late]).then((saved) => {
    clearTimeout(timer);
    closingWindows.delete(win);
    if (win.isDestroyed()) return;
    if (!saved || quitState !== "running") {
      request.release();
      // the window stayed open for a reason: say so (a quit that took over says nothing)
      if (!saved && quitState === "running") void dialog.showMessageBox(win, { type: "warning", message: t("desktop.tray.closeFailed.title"), detail: t("desktop.tray.closeFailed.body"), buttons: [t("desktop.tray.closeFailed.ok")] });
      return;
    }
    request.commit();
    flushedForClose.add(win);
    win.close();
  });
}
const closingWindows = new WeakSet<BrowserWindow>();

/** Menu commands go to the focused Terno window's renderer, which applies them like their keys. */
function sendCommand(command: MenuCommand) {
  if (quitState !== "running") return;
  const win = BrowserWindow.getFocusedWindow() ?? [...windows][0];
  if (win && windows.has(win) && !win.isDestroyed()) win.webContents.send("terno:command", command);
}

function buildMenu() {
  // the window answers with its own snack (up to date, found, why not); with none open, the check just runs
  const checkForUpdates = () => {
    const win = BrowserWindow.getFocusedWindow() ?? [...windows][0];
    if (win && windows.has(win) && !win.isDestroyed()) sendCommand("updates.check");
    else void updates?.check("manual");
  };
  const template = menuTemplate({
    appName: app.getName(),
    platform: process.platform,
    dev: isDev,
    // an unpackaged dev run, as DevTools (the Codex code review: never a packaged app, whatever its executable's name)
    local: isDev,
    send: sendCommand,
    reload: reloadFocused,
    exportDiagnostics: () => void mainDiag.exportInteractive(BrowserWindow.getFocusedWindow()),
    showLogs: () => mainDiag.showLogs(),
    checkForUpdates,
    // plan 332: a window comes back for it when none is open, and gets it once its page listens
    sendFeedback: () => openInWindow({ kind: "feedback" }),
  });
  const menu = Menu.buildFromTemplate(template);
  clipboardFiles?.watchMenu(menu);
  Menu.setApplicationMenu(menu);
  enableReload(quitState === "running");
}

// ───────────────────────────── language ─────────────────────────────

/** The setting as main last saw it (locale.json until the backend reports). */
let language = readLanguage(app.getPath("userData"));
let languageSeq = 0;

/** Smoke tests pin the system's languages (dev builds and the demo mailbox only); the renderer gets the same. */
const pinnedLanguages = process.env.TERNO_TEST_LANGUAGES && (!app.isPackaged || demo) ? process.env.TERNO_TEST_LANGUAGES.split(",") : null;
if (pinnedLanguages) app.commandLine.appendSwitch("lang", pinnedLanguages[0]!);
const systemLanguages = () => pinnedLanguages ?? app.getPreferredSystemLanguages();

/** The backend reported the language setting: saved for the next start, and the menu rebuilt in it. */
async function followLanguage(next: unknown) {
  if (!isLanguageSetting(next) || next === language) return;
  language = next;
  writeLanguage(app.getPath("userData"), next);
  const mine = ++languageSeq;
  const changed = await switchLanguage(next, systemLanguages());
  if (changed && mine === languageSeq && app.isReady()) {
    buildMenu();
    trayHost?.start();
  }
}

/** Plan 365: the tray icon (Windows), its menu in main's language, the taskbar dot and the one-time note. */
function startTray(): void {
  const source = nativeImage.createFromPath(join(resourcesDir(), "icon.png"));
  const icon = nativeImage.createEmpty();
  // the tray draws 16 px at 100 %; Windows picks the representation for the display's scale
  // plan 366: and the same with the unread dot in its corner, for a Terno with no taskbar button (started at sign-in)
  const unreadIcon = nativeImage.createEmpty();
  for (const scale of [1, 1.25, 1.5, 2]) {
    const px = Math.round(16 * scale);
    const sized = source.resize({ width: px, height: px, quality: "best" });
    icon.addRepresentation({ scaleFactor: scale, buffer: sized.toPNG() });
    unreadIcon.addRepresentation({ scaleFactor: scale, buffer: nativeImage.createFromBitmap(withDot(sized.toBitmap(), px, 0xe5484d), { width: px, height: px }).toPNG() });
  }
  // the unread dot over the taskbar button, red as a badge is (16 px, Windows scales it)
  const dot = nativeImage.createFromBitmap(dotBitmap(16, 0xe5484d), { width: 16, height: 16 });
  const noteFile = join(app.getPath("userData"), "tray-note");
  trayHost = new TrayHost({
    createTray: () => new Tray(icon),
    icons: { plain: icon, unread: unreadIcon },
    buildMenu: (items) => Menu.buildFromTemplate(items),
    open: () => openWindow(),
    quit: () => app.quit(),
    setOverlay: (on, description) => {
      for (const w of windows) if (!w.isDestroyed()) w.setOverlayIcon(on ? dot : null, description);
    },
    noteShown: () => existsSync(noteFile),
    markNoteShown: () => {
      try {
        writeFileSync(noteFile, `${new Date().toISOString()}\n`);
      } catch {
        /* shown again next time: harmless */
      }
    },
    notify: (title, body) => {
      if (Notification.isSupported()) new Notification({ title, body, silent: true }).show();
    },
  });
  trayHost.start();
  // plan 366: Windows may end the session (sign-out, shutdown) without a quit, and a Terno in the tray has no mail window
  // to hear it: a hidden window with no page does (no renderer, no taskbar button), and code notices go (Codex code
  // review #2)
  sessionWatcher = new BaseWindow({ show: false, skipTaskbar: true, width: 1, height: 1 });
  sessionWatcher.on("session-end", () => {
    attention.retireAllCodes();
    // Windows ends the process next, without a quit: an ending it asked for, not a crash at the next start
    mainDiag.endRun("session-end");
  });
}

/** A window in front: the open one, or a new one (Terno was in the tray). */
function openWindow(): void {
  // plan 366: before startup is done, its own window is the one (never two, never one before storage is carried)
  if (!startupDone) return void (windowWanted = true);
  const win = [...windows].find((w) => !w.isDestroyed()) ?? createWindow(true);
  if (!win) return;
  if (win.isMinimized()) win.restore();
  if (win.isVisible()) present(win);
}

ipcMain.on("terno:version", (e) => {
  e.returnValue = app.getVersion();
});
ipcMain.on("terno:open-external", (_e, url: string) => {
  if (typeof url === "string" && /^(https?:|mailto:)/i.test(url)) void shell.openExternal(url);
});
// plan 328: "Open Contacts settings" opens System Settings at Privacy & Security → Contacts, and nothing else
ipcMain.handle("terno:open-contacts-settings", (e) => {
  if (!trusted(e) || process.platform !== "darwin") return false;
  void shell.openExternal(CONTACTS_SETTINGS_URL);
  return true;
});
// plan 313: Terno as the default email app; the page asks, main answers from LaunchServices
const defaultMail = new DefaultMail(app, { platform: process.platform, packaged: app.isPackaged, demo, testBuild: TEST_BUILD !== undefined, explicitProfile: Boolean(process.env.TERNO_USER_DATA || process.env.TERNO_TEST_APP_DATA) });
// plan 366: on Windows the user picks it in Settings, which Terno opens; Windows says who opens email links
const ownCopy = { packaged: app.isPackaged, demo, testBuild: TEST_BUILD !== undefined, explicitProfile: Boolean(process.env.TERNO_USER_DATA || process.env.TERNO_TEST_APP_DATA) };
// plan 368: the Store's copy asks its package (the helper, only when a feature needs it) who it is and how it starts
const storePackage = isStorePackage(process) ? new StorePackage(helperRunner(join(resourcesDir(), "bin", HELPER_FILE), process.env.SystemRoot)) : null;
const windowsDefaultMail =
  process.platform === "win32"
    ? new WindowsDefaultMail(app, {
        platform: process.platform,
        ...ownCopy,
        exePath: process.execPath,
        build: Number(release().split(".")[2]) || 0,
        appName: app.getName(),
        openExternal: (url) => shell.openExternal(url),
        storeAumid: storePackage ? () => storePackage.family().then((f) => (f ? storeAumid(f) : null)) : undefined,
      })
    : null;
ipcMain.handle("terno:default-mail", (e, action: unknown) => {
  if (!trusted(e)) return null;
  if (windowsDefaultMail) return action === "make" ? windowsDefaultMail.make() : windowsDefaultMail.state();
  return action === "make" ? defaultMail.make() : defaultMail.state();
});
// plan 366: opening at sign-in, in the tray (Windows only)
// (plan 368: the Store's copy through its manifest's startup task)
const loginItem = storePackage ? new StoreLoginItem(storePackage, { platform: process.platform, ...ownCopy }) : new LoginItem(app, { platform: process.platform, ...ownCopy, exePath: process.execPath });
ipcMain.handle("terno:login-item", (e, action: unknown) => {
  if (!trusted(e) || process.platform !== "win32") return null;
  return action === "on" || action === "off" ? loginItem.set(action === "on") : loginItem.state();
});
/**
 * The agents' bridge as an agent runs it, one answer for the one-click rows and the by-hand steps. Plan 368: the Store's
 * copy lives in a folder named for its version, so agents run it through the package's execution alias; null while
 * Windows hasn't said the package's family (nothing is handed out then, and it's asked again next time).
 */
async function bridgeCommand(): Promise<string | null> {
  if (!storePackage) return join(resourcesDir(), "bin", BRIDGE_FILE);
  const family = await storePackage.family();
  return family ? bridgeAliasPath(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), family) : null;
}
ipcMain.handle("terno:agent-info", async () => {
  const res = resourcesDir();
  return { mcpCommand: await bridgeCommand(), socketPath: agentPaths().socketPath, skillPath: join(res, "mcp", "SKILL.md"), profile: app.getPath("userData") };
});
// plan 330: Terno added to Claude Code, Codex and Claude Desktop in one click, only on the user's own profile (or a
// test's seam, which a release ignores)
const agentAppsSeam = process.env.TERNO_AGENT_APPS_HOME || null;
const agentAppsHost = {
  can: canConnectAgents({
    platform: process.platform,
    packaged: app.isPackaged,
    demo,
    testBuild: TEST_BUILD !== undefined,
    explicitProfile: Boolean(process.env.TERNO_USER_DATA || process.env.TERNO_TEST_APP_DATA),
    seam: agentAppsSeam !== null,
  }),
  platform: process.platform,
  home: agentAppsSeam ?? homedir(),
  profile: app.getPath("userData"),
  skillSource: join(resourcesDir(), "mcp", "SKILL.md"),
  recordPath: join(app.getPath("userData"), "agent-apps.json"),
  env: agentAppsSeam ? {} : process.env,
  desktopApps: agentAppsSeam ? [join(agentAppsSeam, "Applications")] : ["/Applications", join(homedir(), "Applications")],
  shellEnv: agentAppsSeam
    ? async () => ({ path: join(agentAppsSeam, "bin"), codexHome: null, claudeConfigDir: null })
    : () => readLoginShell(process.env, process.platform),
  store: storePackage !== null,
};
/**
 * Made on first use, once the bridge's command is known (at once, except in the Store's copy). Without one (the Store's
 * package didn't say its family) the rows are unavailable this time and it's asked again on the next (Codex code review #3).
 */
let agentApps_: AgentApps | null = null;
async function agentApps(): Promise<AgentApps> {
  if (agentApps_) return agentApps_;
  const mcpCommand = agentAppsHost.can ? await bridgeCommand() : "";
  if (mcpCommand === null) return new AgentApps({ ...agentAppsHost, can: false, mcpCommand: "" });
  return (agentApps_ ??= new AgentApps({ ...agentAppsHost, mcpCommand }));
}
ipcMain.handle("terno:agent-apps", async (e, action: unknown, id: unknown, seen: unknown) => {
  if (!trusted(e)) return null;
  if (action !== "read" && action !== "add" && action !== "remove" && action !== "add-skill") return null;
  if (!AGENT_APP_IDS.includes(id as AgentAppId)) return null;
  const apps = await agentApps();
  if (action === "read") return apps.read(id as AgentAppId);
  if (action === "add-skill") {
    if (id !== "claude-code") return null;
  } else if (typeof seen !== "string" || !AGENT_APP_STATUSES.includes(seen as AgentAppStatus)) return null;
  const result = action === "add" ? await apps.add(id as AgentAppId, seen as AgentAppStatus) : action === "remove" ? await apps.remove(id as AgentAppId, seen as AgentAppStatus) : await apps.addSkill();
  // every window reads again: another one may be showing the row
  for (const w of windows) if (!w.isDestroyed()) w.webContents.send("terno:agent-apps-changed");
  return result;
});

/** plan 587: dictation's models, microphone and Apple's recognizer (set once the app is ready) */
let speech: SpeechHost | null = null;

/** plan 468: pasted Finder copies (set once the app is ready, before any window or menu) */
let clipboardFiles: ClipboardFilesHost | null = null;

/** Only the app's own page, in one of Terno's windows, top frame (printing and diagnostics alike). */
function trusted(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  const win = BrowserWindow.fromWebContents(event.sender);
  const frame = event.senderFrame;
  return Boolean(win && windows.has(win) && frame) && isTrustedSender(frame!.url, frame === event.sender.mainFrame, isDev ? process.env.TERNO_DEV_URL! : null);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else if (quitRequest(process.platform, process.argv)) {
  // plan 365: the installer asked a Terno to quit, and none was running: nothing to start
  app.exit(0);
} else {
  // the run marker and crash dumps belong to the instance that holds the lock
  mainDiag.open(app.getPath("userData"), { trusted, windows: () => windows, demo, restartEngine, quitting: () => quitState !== "running" });
  app.on("second-instance", (_event, argv) => {
    // plan 365: the installer, replacing or removing Terno, asks it to quit as its own Quit does (drafts, mailbox)
    if (quitRequest(process.platform, argv)) return void app.quit();
    // plan 201: a second launch with a link (Linux, a dev or test run) opens it here, in the window it brings forward
    // (plan 313, Codex code review: never another one focused after it)
    if (links.argv(argv)) return;
    // plan 366: Windows starting Terno at sign-in while it already runs changes nothing (Codex critique #7)
    if (atLogin(process.platform, argv)) return;
    // plan 366: before startup is done, a launch's window is the one startup opens (never a second, never none)
    if (closesToTray(process.platform) && !startupDone) return void (windowWanted = true);
    const w = [...windows][0];
    if (w) {
      if (w.isMinimized()) w.restore();
      if (!background) w.focus();
    } else if (trayHost) {
      // plan 365: Terno is in the tray: starting it again (Start menu, a shortcut) brings a window back
      createWindow(true);
    }
  });
  app.whenReady().then(async () => {
    // plan 426: the code cache's key from the keychain, while the rest starts
    const cacheKey = loadCacheKey(join(app.getPath("userData"), ENGINE_CACHE_KEY), safeStorage).then((k) => k?.key ?? null);
    // a dev run is Electron.app: show Terno's icon, badged DEV so it reads apart from an installed Terno, in the Dock and the About panel (a packaged app has its own)
    if (!app.isPackaged) app.dock?.setIcon(join(resourcesDir(), "icon-dev.png"));
    registerAppProtocol();
    installNetworkBackstop();
    registerPrint({
      trusted,
      testPdfDir: testPdfDir(process.env, app.isPackaged, demo),
    });
    registerMboxExport({ trusted, testDir: testPdfDir(process.env, app.isPackaged, demo) });
    registerAttachmentOpen({ trusted, testDir: testPdfDir(process.env, app.isPackaged, demo) });
    clipboardFiles = registerClipboardFiles({ trusted });
    speech = new SpeechHost({
      ipc: ipcMain,
      session: session.defaultSession,
      shell,
      systemPreferences,
      userData: app.getPath("userData"),
      helper: speechPath && existsSync(speechPath) ? speechPath : null,
      fetch: fetchModel,
      appOrigins: rendererOrigins(),
      trusted,
      pages: () => [...windows].filter((w) => !w.isDestroyed()).map((w) => w.webContents),
    });
    // plan 366: a saved attachment's dialog says its name, not a blob: address (Windows shows the title; macOS doesn't)
    if (process.platform === "win32") titleSaveDialogs(session.defaultSession);
    // plan 392: Electron marks no download: a saved attachment gets the internet's mark here, as an opened one does
    quarantineDownloads(session.defaultSession, (path) => quarantine(path), (errno) => diagLog.warn("attachment.quarantine_failed", errno ? { errno } : {}));
    await switchLanguage(language, systemLanguages());
    // plan 226: run from outside Applications, Terno first offers to move there (in the menu's language); a move quits
    // and relaunches from Applications, so nothing else starts. The quit gate opens only while the move quits.
    if (await offerInstall({ demo, background, linkWaiting: () => links.holding, quitting: (on) => void (quitState = on ? "stopped" : "running") })) return;
    buildMenu();
    if (closesToTray(process.platform)) startTray();
    // plan 426: read while the rest started; a keychain slower than that only costs this launch its cache
    engineCacheKey = await within(ENGINE_CACHE_KEY_WAIT_MS, cacheKey).catch(() => null);
    // (later than that, an engine started again has it)
    void cacheKey.then((k) => void (engineCacheKey ??= k), () => {});
    startBackend();
    // plan 335: code notices a last run left behind have no Copy handler now: they go (macOS only, and only once a code
    // notice was ever shown here, so a first launch never asks for permission before Terno has anything to say)
    codeNoticesShown = existsSync(codeNoticesMarker());
    if (process.platform === "darwin" && codeNoticesShown) void Notification.getHistory().then((delivered) => attention.sweepCodes(delivered.map((n) => n.id)), () => {});
    networkWatch.start();
    // sockets from before a sleep are suspect, whatever the network does next
    powerMonitor.on("resume", () => networkWatch.wake());
    // the launch check runs once the backend is ready (plan 230), off this thread like every step of an update
    updates = startUpdates({
      trusted,
      windows: () => windows,
      shutdown: shutdownForInstall,
      onSendsIdle: (cb) => void sendsIdleWaiters.push(cb),
      recover: () => {
        quitState = "running";
        releaseFlushWindows();
        enableReload(true);
        restartEngine();
      },
    });
    // plan 95: the window reads the gate and asks; main decides (and refuses what doesn't apply)
    ipcMain.handle("terno:mailbox-state", (e) => (trusted(e) ? mailbox.gate : null));
    ipcMain.handle("terno:mailbox-retry", (e) => trusted(e) && mailbox.retry());
    await carryLegacyLocalStorage();
    // plan 366: started by Windows at sign-in, Terno stays in the tray (mail and notices run, no window), unless Terno was
    // opened again meanwhile; a link it was started with brings a window (links.ready)
    const inTray = trayHost !== null && atLogin(process.platform, process.argv) && !windowWanted;
    if (!inTray) createWindow(windowWanted);
    startupDone = true;
    links.ready();
    // plan 330: a Claude Code skill Terno wrote follows the app's version (nothing is read unless one was written)
    // (plan 368: the Store's copy asks its package for the bridge's command only once Terno has set something up)
    setTimeout(() => {
      if (storePackage && !existsSync(agentAppsHost.recordPath)) return;
      void agentApps().then((a) => a.refreshSkill());
    }, 5000).unref();
    app.on("activate", () => {
      if (windows.size === 0) createWindow();
    });
  });
  app.on("window-all-closed", () => {
    // macOS keeps running in the Dock, Windows in the tray (plan 365)
    if (process.platform !== "darwin" && !trayHost) app.quit();
  });
  // Every quit: drafts flushed, the backend closed cleanly (WAL checkpointed), then out. The windows go
  // at once; a send in flight may hold the process for up to SEND_DEADLINE_MS. With an update ready,
  // Squirrel installs it as the app exits (updates.quitting records it for the next run's check).
  // the watcher's child goes with us (it would also exit on its own when its stdin closes)
  app.on("will-quit", () => {
    // plan 366: Windows keeps no history to sweep at the next launch: code notices go with Terno
    if (process.platform === "win32") attention.retireAllCodes();
    trayHost?.stop();
    sessionWatcher?.destroy();
    sessionWatcher = null;
    networkWatch.stop();
    // plan 328: the watcher would exit on its own when its stdin closes; it's stopped here first
    contactsReader?.stop();
    speech?.stop();
  });
  app.on("before-quit", (event) => {
    if (quitState === "stopped") return;
    event.preventDefault();
    if (quitState === "stopping") return;
    quitState = "stopping";
    for (const w of windows) if (!w.isDestroyed()) w.hide();
    void shutdown(true, "quit").then(() => {
      if (backend) {
        quitState = "running";
        enableReload(true);
        for (const w of windows) if (!w.isDestroyed()) present(w, false);
        return;
      }
      updates?.quitting();
      quitState = "stopped";
      app.quit();
    });
  });
}

