/**
 * Plan 366 (the Windows VM run): Electron titles a download's Save dialog with the download's address, which for an
 * attachment the page saves is a `blob:app://…` URL, and Windows shows it in the dialog's title bar. The file's own
 * name says what's being saved. macOS shows no such title, so only Windows asks for this.
 */

export interface DownloadLike {
  getFilename(): string;
  getSaveDialogOptions(): Electron.SaveDialogOptions;
  setSaveDialogOptions(options: Electron.SaveDialogOptions): void;
}

export interface DownloadSession {
  on(event: "will-download", listener: (event: unknown, item: DownloadLike) => void): unknown;
}

/** Every Save dialog a download in `session` shows is titled with the file's name. */
export function titleSaveDialogs(session: DownloadSession): void {
  session.on("will-download", (_event, item) => {
    const name = item.getFilename();
    if (name) item.setSaveDialogOptions({ ...item.getSaveDialogOptions(), title: name });
  });
}
