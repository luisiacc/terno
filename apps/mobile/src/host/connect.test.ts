import { RpcClient, type Transport } from "@terno/core/rpc";
import { describe, expect, it, vi } from "vitest";

// the native glue, faked: a Documents folder that can't be made
vi.mock("expo-file-system", () => ({ Paths: { document: { uri: "file:///nowhere/Documents/" } }, Directory: class {} }));
vi.mock("react-native", () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }));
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
}));

const { engineState, openEngine } = await import("./connect");

describe("plan 376 §4: opening the phone's engine", () => {
  it("Astra's review of step 4 (2): options that can't be built fail the open: Try Again's state, the client's end closed", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    let attached: Transport | null = null;
    expect(() => openEngine((t) => (attached = t))).not.toThrow();
    const client = new RpcClient(attached!);
    let closed = false;
    client.onClose(() => (closed = true));
    await vi.waitFor(() => expect(engineState.get().kind).toBe("failed"));
    expect(closed).toBe(true);
    expect(error).toHaveBeenCalledWith("[engine] didn't open", expect.objectContaining({ message: "no space left on the device" }));

    // Try Again opens on a new pair
    let again: Transport | null = null;
    openEngine((t) => (again = t));
    expect(again).not.toBe(attached);
    expect(engineState.get().kind).toBe("opening");
    await vi.waitFor(() => expect(engineState.get().kind).toBe("failed"));
    error.mockRestore();
  });
});
