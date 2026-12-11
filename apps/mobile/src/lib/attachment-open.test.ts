import { beforeEach, describe, expect, it, vi } from "vitest";

// the system's file and share modules, as a log of what was asked of them
const log: string[] = [];
const os = { OS: "ios" };
vi.mock("react-native", () => ({ Platform: os }));
vi.mock("@terno/client/attachment-bytes", () => ({ readAttachment: async () => [new Uint8Array([1])], joinBytes: (c: Uint8Array[]) => c[0] }));
vi.mock("expo-sharing", () => ({ isAvailableAsync: async () => true, shareAsync: async (uri: string) => void log.push(`share ${uri}`) }));
vi.mock("expo-file-system", () => {
  class Directory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map((p) => (typeof p === "string" ? p : p.uri)).join("/");
    }
    get exists() {
      return true;
    }
    delete() {
      log.push(`clear ${this.uri}`);
    }
    create() {}
  }
  class File extends Directory {
    write() {
      if (this.uri.includes("broken")) throw new Error("disk full");
      log.push(`write ${this.uri}`);
    }
    static canPreview = async () => true;
    static preview = async (f: { uri: string }) => void log.push(`preview ${f.uri}`);
  }
  return { Directory, File, Paths: { cache: "cache" } };
});

const { openAttachment } = await import("./attachment-open");
const ref = (assetId: string) => ({ assetId, filename: "a.pdf", mime: "application/pdf" }) as never;

describe("opening an attachment (plan 377 §3)", () => {
  beforeEach(() => {
    log.length = 0;
  });

  it("previews in place on iOS, keeping only the file just opened", async () => {
    os.OS = "ios";
    await openAttachment({} as never, 1, ref("x1"));
    expect(log).toEqual(["clear cache/opened", "write cache/opened/x1/a.pdf", "preview cache/opened/x1/a.pdf"]);
  });

  // Astra's review of step 3, 4: Android's preview hands the file to any app claiming the sender's type
  it("goes through the share sheet on Android", async () => {
    os.OS = "android";
    await openAttachment({} as never, 1, ref("x2"));
    expect(log).toEqual(["clear cache/opened", "write cache/opened/x2/a.pdf", "share cache/opened/x2/a.pdf"]);
  });

  // Astra's review of step 3, 13: nothing is left behind when an open fails
  it("leaves nothing when it fails", async () => {
    os.OS = "ios";
    await expect(openAttachment({} as never, 1, ref("broken"))).rejects.toThrow("disk full");
    expect(log).toEqual(["clear cache/opened", "clear cache/opened"]);
  });
});
