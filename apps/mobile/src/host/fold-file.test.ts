import { describe, expect, it, vi } from "vitest";

const disk = new Map<string, string>();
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
      disk.set(this.path, text);
    }
    delete() {
      disk.delete(this.path);
    }
  },
}));
vi.mock("./expo", () => ({ pathOf: (uri: string) => uri.replace("file://", ""), fileUrl: (path: string) => path }));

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
});
