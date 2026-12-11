/**
 * Plan 392: a file the page saves (an attachment, plan 272's original) goes through Electron's download path, which
 * marks nothing: measured on Electron 45, a saved file had no `com.apple.quarantine`. Each finished download is marked
 * here as an opened attachment is (quarantine.ts). The saved file stays if the mark fails: the person chose to save it,
 * and nothing opens it here.
 */

export interface QuarantinedDownload {
  getSavePath(): string;
  once(event: "done", listener: (event: unknown, state: "completed" | "cancelled" | "interrupted") => void): unknown;
}

export interface QuarantineSession {
  on(event: "will-download", listener: (event: unknown, item: QuarantinedDownload) => void): unknown;
}

export function quarantineDownloads(session: QuarantineSession, mark: (path: string) => Promise<void>, failed: (errno: string | null) => void): void {
  session.on("will-download", (_event, item) => {
    item.once("done", (_done, state) => {
      if (state !== "completed") return;
      const path = item.getSavePath();
      if (!path) return;
      mark(path).catch((error: unknown) => {
        const code = (error as { code?: unknown } | null)?.code;
        failed(typeof code === "string" ? code : null);
      });
    });
  });
}
