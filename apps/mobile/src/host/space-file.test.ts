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

const { phoneSpaceFile } = await import("./space-file");

describe("the space each mailbox was left in (plan 382 §6, Neon's review, 4)", () => {
  it("is each mailbox's own; none is the file's absence; one that can't be read is every account", async () => {
    expect(phoneSpaceFile.read("mail")).toBeNull();
    await phoneSpaceFile.write("mail", "sp_work");
    expect(phoneSpaceFile.read("mail")).toBe("sp_work");
    expect(phoneSpaceFile.read("demo")).toBeNull();
    expect([...disk.keys()]).toEqual(["/docs/mail/space.json"]);
    await phoneSpaceFile.write("mail", null);
    expect(disk.size).toBe(0);
    disk.set("/docs/demo/space.json", "{not json");
    expect(phoneSpaceFile.read("demo")).toBeNull();
  });
});
