/**
 * The updater's Electron side: the controller's deps (files under
 * userData/updates/, the location probe, the engine), its IPC (trusted like printing and diagnostics) and the state
 * pushed to every window.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, constants } from "node:fs";
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { app, BrowserWindow, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { captureError, log } from "@terno/core/diag";
import type { UnsupportedReason, UpdateState } from "@terno/core/updates";
import { isStorePackage } from "../store-package";
import { TEST_BUILD } from "../test-build";
import { STARTUP_CHECK_DELAY_MS, UpdateController, type InstallShutdown } from "./controller";
import { appUpdatePublishers, createEngine } from "./engine";
import { bundleOf, parsePending, parsePrefs, resolveFeed, signedFromCodesign, unsupportedReason, type UpdatePrefs } from "./policy";

export interface UpdatesMainDeps {
  trusted(event: IpcMainEvent | IpcMainInvokeEvent): boolean;
  windows(): Iterable<BrowserWindow>;
  shutdown(): Promise<InstallShutdown>;
  onSendsIdle(cb: () => void): void;
  recover(): void;
}

/** codesign and the bundle's folder: can Squirrel replace this copy, and will it accept a signed update? */
async function probe(): Promise<UnsupportedReason | null> {
  const off = { signed: null, translated: false, bundlePath: "", volumeReadOnly: false, parentWritable: false };
  if (!app.isPackaged) return unsupportedReason({ packaged: false, platform: process.platform, ...off });
  // plan 365: a signed Windows copy names its publisher in app-update.yml, which every update must match
  // plan 368: the Store's copy is decided before app-update.yml is read (its package doesn't carry one)
  if (isStorePackage(process)) return unsupportedReason({ packaged: true, platform: "win32", ...off, store: true });
  if (process.platform === "win32") return unsupportedReason({ packaged: true, platform: "win32", ...off, signed: appUpdatePublishers().length > 0 });
  // plan 189: a Linux package is updated by installing the next one
  if (process.platform !== "darwin") return unsupportedReason({ packaged: true, platform: process.platform, ...off });
  const bundle = bundleOf(process.execPath);
  if (!bundle) return unsupportedReason({ packaged: false, platform: process.platform, ...off });
  const signed = await new Promise<boolean | null>((resolve) =>
    execFile("codesign", ["-dv", "--verbose=2", bundle], { timeout: 10_000 }, (_error, stdout, stderr) => resolve(signedFromCodesign(`${stdout}\n${stderr}`))),
  );
  const writable = await new Promise<NodeJS.ErrnoException | null>((resolve) => access(dirname(bundle), constants.W_OK, resolve));
  return unsupportedReason({
    packaged: true,
    platform: process.platform,
    signed,
    translated: app.runningUnderARM64Translation === true,
    bundlePath: bundle,
    volumeReadOnly: writable?.code === "EROFS",
    parentWritable: writable === null,
  });
}

export function startUpdates(deps: UpdatesMainDeps): UpdateController {
  const dir = join(app.getPath("userData"), "updates");
  const prefsFile = join(dir, "prefs.json");
  const pendingFile = join(dir, "pending.json");
  const readJson = (file: string): unknown => {
    try {
      return JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  };
  // prefs go out asynchronously, one write at a time, the latest winning
  let prefsWrite: Promise<void> = Promise.resolve();
  const writePrefs = (p: UpdatePrefs) => {
    prefsWrite = prefsWrite.then(async () => {
      try {
        mkdirSync(dir, { recursive: true });
        await writeFile(prefsFile, JSON.stringify(p), { mode: 0o600 });
      } catch (error) {
        log.warn("update.failed", { stage: "other", errno: (error as { code?: string }).code });
      }
    });
  };

  const publish = (state: UpdateState) => {
    for (const w of deps.windows()) if (!w.isDestroyed()) w.webContents.send("terno:updates-event", state);
  };

  const controller = new UpdateController(
    {
      version: app.getVersion(),
      feed: resolveFeed(TEST_BUILD),
      testFeed: TEST_BUILD?.feed ?? null,
      checkDelayMs: TEST_BUILD?.checkDelayMs ?? STARTUP_CHECK_DELAY_MS,
      // a test build checks only when its test asks (its baked delay is the only automatic check)
      checkWhenReady: TEST_BUILD?.checkDelayMs === undefined,
      loadEngine: createEngine,
      probe,
      prefs: { read: () => parsePrefs(readJson(prefsFile)), write: writePrefs },
      pending: {
        read: () => parsePending(readJson(pendingFile)),
        // just before quitting: synchronous, so it's on disk before Squirrel takes over
        write: (p) => {
          try {
            mkdirSync(dir, { recursive: true });
            // plan 95: durable (the next run ties a mailbox that won't open to this install), through a temp file
            const tmp = `${pendingFile}.tmp`;
            writeFileSync(tmp, JSON.stringify(p), { mode: 0o600 });
            const fd = openSync(tmp, "r");
            try { fsyncSync(fd); } finally { closeSync(fd); }
            renameSync(tmp, pendingFile);
          } catch (error) {
            captureError(error, { code: "update.failed", fields: { stage: "install", errno: (error as { code?: string }).code }, expected: false });
          }
        },
        clear: () => rmSync(pendingFile, { force: true }),
      },
      shutdown: deps.shutdown,
      onSendsIdle: deps.onSendsIdle,
      recover: deps.recover,
      publish,
      log: (code, fields) => log.info(code, fields as never),
      capture: (error, code, fields, expected) => void captureError(error, { code, fields: fields as never, expected }),
      newId: () => randomUUID(),
      now: Date.now,
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    },
  );

  ipcMain.handle("terno:updates-state", (e) => (deps.trusted(e) ? controller.view : null));
  ipcMain.handle("terno:updates-check", (e) => (deps.trusted(e) ? controller.check("manual") : null));
  ipcMain.handle("terno:updates-download", (e) => (deps.trusted(e) ? controller.download("manual") : null));
  ipcMain.handle("terno:updates-install", (e) => (deps.trusted(e) ? controller.install() : null));
  ipcMain.handle("terno:updates-now", (e) => (deps.trusted(e) ? controller.updateNow() : null));
  ipcMain.handle("terno:updates-prefs", (e, value: unknown) => {
    if (!deps.trusted(e) || !value || typeof value !== "object") return null;
    const v = value as Record<string, unknown>;
    if ((v.mode !== "auto" && v.mode !== "manual") || (v.channel !== "stable" && v.channel !== "nightly")) return null;
    controller.setPrefs({ mode: v.mode, channel: v.channel });
    return controller.view;
  });
  ipcMain.on("terno:updates-seen", (e) => {
    if (deps.trusted(e)) controller.seen();
  });

  controller.start();
  return controller;
}
