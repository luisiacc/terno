import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_ATTACHMENT_BYTES } from "@terno/core";
import type { DesktopClipboardFiles } from "~/desktop";

const errors: string[] = [];
vi.mock("./snack", () => ({ snack: { error: (m: string) => void errors.push(m) } }));
const { clipboardFiles } = await import("./clipboard-files");

type Read = Awaited<ReturnType<DesktopClipboardFiles["read"]>>;
const g = globalThis as unknown as { window?: { ternoDesktop?: { clipboardFiles?: DesktopClipboardFiles } } };
const bytes = (n: number) => new Uint8Array(n).fill(1).buffer;

function bridge(listing: unknown, reads: Read[] = []) {
  const read = vi.fn(async (_s: number, i: number) => reads[i] ?? null);
  const list = vi.fn(() => listing);
  g.window = { ternoDesktop: { clipboardFiles: { list, read } } };
  return { list, read };
}

afterEach(() => { delete g.window; errors.length = 0; });

describe("clipboardFiles (plan 468)", () => {
  it("leaves the paste to the page without a desktop bridge, or with no files on the clipboard", () => {
    expect(clipboardFiles()).toBeNull();
    g.window = { ternoDesktop: {} };
    expect(clipboardFiles()).toBeNull();
    bridge({ snapshot: 0, files: [] });
    expect(clipboardFiles()).toBeNull();
    bridge(undefined);
    expect(clipboardFiles()).toBeNull();
    g.window = { ternoDesktop: { clipboardFiles: { list: () => { throw new Error("gone"); }, read: vi.fn() } } };
    expect(clipboardFiles()).toBeNull();
  });

  it("reads every file on the clipboard, in order, with its name and type", async () => {
    const { read } = bridge({ snapshot: 7, files: [{ name: "a.pdf", type: "application/pdf" }, { name: "b.png", type: "image/png" }] }, [
      { status: "ok", name: "a.pdf", type: "application/pdf", bytes: bytes(3) },
      { status: "ok", name: "b.png", type: "image/png", bytes: bytes(5) },
    ]);
    const files = await clipboardFiles()!;
    expect(files.map((f) => [f.name, f.type, f.size])).toEqual([["a.pdf", "application/pdf", 3], ["b.png", "image/png", 5]]);
    expect(read.mock.calls).toEqual([[7, 0], [7, 1]]);
    expect(errors).toEqual([]);
  });

  it("keeps the files it can and says, once, why it left out the rest, each with what to do", async () => {
    const names = ["Folder", "movie.mov", "secret.txt", "old.txt", "ok.txt", "lost.txt", "pipe", "film.mov"];
    bridge({ snapshot: 2, files: names.map((name) => ({ name, type: "" })) }, [
      { status: "folder", name: "Folder" },
      { status: "too-large", name: "movie.mov", size: MAX_ATTACHMENT_BYTES * 2 },
      { status: "denied", name: "secret.txt" },
      { status: "gone", name: "old.txt" },
      { status: "ok", name: "ok.txt", type: "text/plain", bytes: bytes(1) },
      null,
      { status: "failed", name: "pipe" },
      { status: "too-large", name: "film.mov", size: MAX_ATTACHMENT_BYTES + 1 },
    ]);
    const files = await clipboardFiles()!;
    expect(files.map((f) => f.name)).toEqual(["ok.txt"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("movie.mov is");
    expect(errors[0]).toContain("film.mov is");
    expect(errors[0]).toContain("Folder is a folder");
    expect(errors[0]).toContain("old.txt was moved or deleted after it was copied. Copy it again");
    expect(errors[0]).toContain("isn’t allowed to read secret.txt. Allow Terno in System Settings → Privacy & Security → Files and Folders");
    expect(errors[0]).toContain("couldn’t read lost.txt and pipe. Copy them again");
  });

  it("takes the paste, and says so, when the clipboard's files couldn't be listed (never their names typed)", async () => {
    bridge({ error: "unreadable" });
    expect(await clipboardFiles()!).toEqual([]);
    bridge({ error: "too-many", count: 140 });
    expect(await clipboardFiles()!).toEqual([]);
    expect(errors).toEqual([
      "Terno couldn’t read the copied files. Copy them again, then paste.",
      "That’s 140 files; a message can carry up to 100. Copy fewer, then paste.",
    ]);
  });

  it("stops reading once the files are past what a message carries, and attaches none", async () => {
    const big = MAX_ATTACHMENT_BYTES - 1;
    const { read } = bridge({ snapshot: 3, files: ["1", "2", "3"].map((name) => ({ name, type: "" })) }, [
      { status: "ok", name: "1", type: "", bytes: bytes(big) },
      { status: "ok", name: "2", type: "", bytes: bytes(big) },
      { status: "ok", name: "3", type: "", bytes: bytes(1) },
    ]);
    expect(await clipboardFiles()!).toEqual([]);
    expect(read).toHaveBeenCalledTimes(2);
    expect(errors).toEqual(["This message is too large. Remove an attachment or shorten the message."]);
  });

  it("reads photos past that, to be scaled down, up to its memory bound (Codex review)", async () => {
    const photo = MAX_ATTACHMENT_BYTES - 1;
    const names = ["1", "2", "3", "4", "5", "6"];
    const photos = (n: number) => bridge({ snapshot: 4, files: names.slice(0, n).map((name) => ({ name, type: "image/jpeg" })) },
      names.slice(0, n).map((name) => ({ status: "ok" as const, name, type: "image/jpeg", bytes: bytes(photo) })));
    // three photos, past the message's 25 MB raw: all read, the draft's budget is checked once they're scaled down
    photos(3);
    expect((await clipboardFiles()!).map((f) => f.name)).toEqual(["1", "2", "3"]);
    expect(errors).toEqual([]);
    // six of them are past what a paste reads into memory: none
    const { read } = photos(6);
    expect(await clipboardFiles()!).toEqual([]);
    expect(read).toHaveBeenCalledTimes(6);
    expect(errors).toEqual(["This message is too large. Remove an attachment or shorten the message."]);
  });
});
