import { describe, expect, it, vi } from "vitest";

const disk = new Map<string, string>();
// a write held until the test lets it land; a path that can't be made
const held: { release: (() => void) | null; hold: boolean; badPath: boolean } = { release: null, hold: false, badPath: false };
vi.mock("expo-file-system", () => ({
  Paths: { document: { uri: "file:///docs" } },
  File: class {
    constructor(private path: string) {}
    get exists() {
      return disk.has(this.path);
    }
    textSync() {
      return disk.get(this.path)!;
    }
    async write(text: string) {
      if (held.hold) {
        held.hold = false;
        await new Promise<void>((resolve) => (held.release = resolve));
      }
      disk.set(this.path, text);
    }
    delete() {
      disk.delete(this.path);
    }
  },
}));
vi.mock("./expo", () => ({
  pathOf: (uri: string) => uri.replace("file://", ""),
  fileUrl: (path: string) => {
    if (held.badPath) throw new Error("no such path");
    return path;
  },
}));

const { phoneFoldFile } = await import("./fold-file");

describe("Mailboxes' Show more, remembered on this device (plan 385 §1)", () => {
  it("is folded with no file; open is written, folded removes it; one that can't be read is folded", async () => {
    expect(phoneFoldFile.read()).toBe(false);
    await phoneFoldFile.write(true);
    expect(phoneFoldFile.read()).toBe(true);
    expect([...disk.keys()]).toEqual(["/docs/mailboxes.json"]);
    await phoneFoldFile.write(false);
    expect(disk.size).toBe(0);
    disk.set("/docs/mailboxes.json", "{not json");
    expect(phoneFoldFile.read()).toBe(false);
    disk.set("/docs/mailboxes.json", "null");
    expect(phoneFoldFile.read()).toBe(false);
  });

  it("a quick Show more then Show less leaves it folded: the fold waits for the open's write (Astra's review of §1–4, 3)", async () => {
    disk.clear();
    held.hold = true;
    const open = phoneFoldFile.write(true);
    const fold = phoneFoldFile.write(false);
    // the open's write is still under way as the fold is tapped
    await vi.waitFor(() => expect(held.release).not.toBeNull());
    held.release!();
    await Promise.all([open, fold]);
    expect(phoneFoldFile.read()).toBe(false);
    expect(disk.size).toBe(0);
  });

  it("a path that can't be made never rejects, and the next write still lands", async () => {
    disk.clear();
    held.badPath = true;
    await expect(phoneFoldFile.write(true)).resolves.toBeUndefined();
    held.badPath = false;
    await phoneFoldFile.write(true);
    expect(phoneFoldFile.read()).toBe(true);
  });
});
