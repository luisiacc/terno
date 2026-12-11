import { describe, expect, it, vi } from "vitest";

vi.mock("expo-document-picker", () => ({ getDocumentAsync: vi.fn() }));
vi.mock("expo-file-system", () => ({ File: class {}, Paths: { cache: { uri: "file:///cache/" } } }));
vi.mock("expo-image-picker", () => ({ launchCameraAsync: vi.fn(), launchImageLibraryAsync: vi.fn(), requestCameraPermissionsAsync: vi.fn(), UIImagePickerPreferredAssetRepresentationMode: { Compatible: "compatible" } }));

import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
setLocale("en", en);
const { nameOf, pickedFile, sizeOf } = await import("./pick-files");

describe("plan 379 §8: a picked file", () => {
  it("is read by range from its copy, a handle per read, closed after; release deletes the copy", async () => {
    const bytes = new Uint8Array(100).map((_, i) => i);
    const opened: { offset: number | null; closed: boolean }[] = [];
    const removed: string[] = [];
    const f = pickedFile({ uri: "file:///cache/a.jpg", name: "a.jpg", mime: "image/jpeg", size: 100 }, {
      open: () => {
        const h = { offset: null as number | null, closed: false, readBytes: async (n: number) => bytes.slice(h.offset!, h.offset! + n), close: () => void (h.closed = true) };
        opened.push(h);
        return h;
      },
      remove: (uri) => void removed.push(uri),
      owned: (uri) => uri.startsWith("file:///cache/"),
    });
    expect([f.name, f.mime, f.size]).toEqual(["a.jpg", "image/jpeg", 100]);
    expect(Array.from(await f.slice(10, 14))).toEqual([10, 11, 12, 13]);
    expect(opened.every((h) => h.closed)).toBe(true);
    f.release();
    expect(removed).toEqual(["file:///cache/a.jpg"]);
  });

  it("a copy that can't be deleted is left to the system", () => {
    const f = pickedFile({ uri: "u", name: "n", mime: "", size: 0 }, { open: () => { throw new Error("no"); }, remove: () => { throw new Error("busy"); }, owned: () => true });
    expect(() => f.release()).not.toThrow();
  });

  it("only the app's own copy is ever deleted, never an original the picker handed over (Astra's review)", () => {
    const removed: string[] = [];
    const f = pickedFile({ uri: "content://provider/doc/7", name: "n", mime: "", size: 1 }, { open: () => { throw new Error("no"); }, remove: (u) => void removed.push(u), owned: (u) => u.startsWith("file:///cache/") });
    f.release();
    expect(removed).toEqual([]);
  });

  it("its size is the copy's own; the picker's only when the copy can't be read, and never a zero (Astra's review)", () => {
    expect(sizeOf(1234, 0, "a.jpg")).toBe(1234);
    expect(sizeOf(0, 99, "a.jpg")).toBe(0);
    expect(sizeOf(null, 99, "a.jpg")).toBe(99);
    expect(() => sizeOf(null, 0, "a.jpg")).toThrow(/a\.jpg/);
  });

  it("is named by the picker, else by its copy, else as a photo taken now", () => {
    const now = new Date(2026, 11, 11, 9, 5, 7);
    expect(nameOf("Invoice.pdf", "file:///x/abc.pdf", now)).toBe("Invoice.pdf");
    expect(nameOf(null, "file:///x/IMG%200001.HEIC", now)).toBe("IMG 0001.HEIC");
    expect(nameOf(undefined, "file:///x/abc", now)).toBe("Photo 2026-12-11 09.05.07.jpg");
  });
});
