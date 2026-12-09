import { describe, expect, it } from "vitest";
import { titleSaveDialogs, type DownloadLike } from "./download-dialog";

function download(filename: string, options: Electron.SaveDialogOptions = {}) {
  let saved = options;
  const item: DownloadLike = { getFilename: () => filename, getSaveDialogOptions: () => saved, setSaveDialogOptions: (o) => (saved = o) };
  return { item, options: () => saved };
}

describe("plan 366: a download's Save dialog on Windows", () => {
  it("is titled with the file's name, not the blob: address Windows showed in its title bar, keeping what else was set", () => {
    let listener: ((event: unknown, item: DownloadLike) => void) | undefined;
    titleSaveDialogs({ on: (_event, l) => (listener = l) });
    const d = download("Trip notes.json", { defaultPath: "C:\\Users\\terno\\Downloads\\Trip notes.json" });
    listener!({}, d.item);
    expect(d.options()).toEqual({ defaultPath: "C:\\Users\\terno\\Downloads\\Trip notes.json", title: "Trip notes.json" });
    // nothing to name it with: Electron's own choice stands
    const unnamed = download("");
    listener!({}, unnamed.item);
    expect(unnamed.options()).toEqual({});
  });
});
