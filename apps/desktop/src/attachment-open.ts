/**
 * Plan 212: an attachment opened in the app the OS picks for it (Preview, for a PDF or an image on macOS), from a
 * private copy, not the Downloads folder. The page hands the bytes it read from the store; main checks, writes, marks
 * and opens them (opened-attachments.ts). Terno itself reaches nothing here.
 */
import { join } from "node:path";
import { app, ipcMain, shell, type IpcMainInvokeEvent } from "electron";
import { log } from "@terno/core/diag";
import { AttachmentOpener } from "./opened-attachments";
import { quarantine } from "./quarantine";

export interface AttachmentOpenDeps {
  /** the main window's top frame, on the app's own URL */
  trusted(event: IpcMainInvokeEvent): boolean;
  /** the packaged smoke's export directory (testPdfDir), else null: there the copy is written and never opened */
  testDir: string | null;
}

export function registerAttachmentOpen(deps: AttachmentOpenDeps): void {
  const opener = new AttachmentOpener({
    root: deps.testDir ? join(deps.testDir, "Opened Attachments") : join(app.getPath("userData"), "Opened Attachments"),
    quarantine: (path) => quarantine(path),
    openPath: deps.testDir ? async () => "" : (path) => shell.openPath(path),
    now: Date.now,
    failed: (openStep, errno) => log.warn("attachment.open_failed", errno ? { openStep, errno } : { openStep }),
    windows: process.platform === "win32",
  });
  ipcMain.handle("terno:open-attachment", (event, name: unknown, bytes: unknown) => (deps.trusted(event) ? opener.open(name, bytes) : { status: "failed" as const }));
}
