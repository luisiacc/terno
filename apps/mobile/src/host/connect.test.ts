import { createMemoryTransportPair } from "@terno/core/rpc";
import { describe, expect, it, vi } from "vitest";

// the native glue, faked: a Documents folder that can't be made
vi.mock("expo-file-system", () => ({ Paths: { document: { uri: "file:///nowhere/Documents/" } }, Directory: class {} }));
vi.mock("react-native", () => ({ AppState: { addEventListener: () => ({ remove() {} }) }, Linking: {}, Platform: { OS: "ios" } }));
vi.mock("terno-sqlite", () => ({ TernoSqlite: {} }));
vi.mock("../demo/corpus", () => ({ DEMO_CORPUS_GZ: "" }));
// the worker runtimes are made when a job first needs one: never, here
vi.mock("./worklets", () => ({ openWorklet: () => { throw new Error("no worker runtime in this test"); } }));
vi.mock("./expo", () => ({
  pathOf: (url: string) => url.replace(/^file:\/\//, "").replace(/\/$/, ""),
  fileUrl: (path: string) => `file://${path}`,
  expoFileSystem: () => ({ makeDirectory: () => { throw new Error("no space left on the device"); } }),
  mobilePlatform: () => ({}),
  secureKeyStore: { get: async () => null, set: async () => {} },
  systemAuthBrowser: {},
}));

const { phoneStart } = await import("./connect");

describe("plan 379 §1: opening one of the phone's mailboxes", () => {
  it("Astra's review of step 4 (2): options that can't be built fail the open, never throw, so the mailbox says so", async () => {
    const [, serverSide] = createMemoryTransportPair();
    let opened: Promise<unknown> | null = null;
    expect(() => (opened = phoneStart("mail", serverSide))).not.toThrow();
    await expect(opened).rejects.toThrow("no space left on the device");
  });
});
