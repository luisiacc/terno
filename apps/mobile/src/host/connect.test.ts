import { createMemoryTransportPair } from "@terno/core/rpc";
import type { EngineOptions } from "./engine";
import { describe, expect, it, vi } from "vitest";

// the native glue, faked: a Documents folder that can't be made
vi.mock("expo-file-system", () => ({ Paths: { document: { uri: "file:///nowhere/Documents/" } }, Directory: class {} }));
vi.mock("react-native", () => ({ AppState: { addEventListener: () => ({ remove() {} }) }, Linking: {}, Platform: { OS: "ios" } }));
vi.mock("expo-device", () => ({ modelName: "iPhone 16 Pro", deviceName: "iPhone" }));
vi.mock("terno-sqlite", () => ({ TernoSqlite: {} }));
// plan 387: a build without the mail socket module (no IMAP)
vi.mock("../../modules/terno-socket", () => ({ ternoSocket: null }));
vi.mock("../demo/corpus", () => ({ DEMO_CORPUS_GZ: "" }));
vi.mock("../demo/seed", () => ({ demoSeedStopped: () => false, readCorpus: () => null, seedPhoneDemo: async () => {} }));
const disk = { full: true };
const started: { oauth?: unknown; cloud?: { cloudUrl: string }; deviceName?: string; attention?: unknown; phoneNotices?: unknown; network?: EngineOptions["network"] }[] = [];
// plan 381: the phone's attention host and network, faked
const phoneHost = { badge() {}, notify() {} };
const phoneAlerts = { allowed: async () => true, keep: async () => {}, shown: async () => [] };
const phoneNotices = { host: vi.fn(() => phoneHost) };
vi.mock("./phone-notices", () => ({ notices: phoneNotices, watchPhone: undefined, phoneNotices: phoneAlerts }));
let networkChanged: (state: { type: string }) => void;
vi.mock("expo-network", () => ({
  getNetworkStateAsync: async () => ({ isConnected: true, type: "WIFI" }),
  addNetworkStateListener: (fn: typeof networkChanged) => { networkChanged = fn; return { remove() {} }; },
}));
vi.mock("./engine", () => ({ startEngine: async (options: (typeof started)[number]) => (started.push(options), { stop: async () => {} }) }));
// the worker runtimes are made when a job first needs one: never, here
vi.mock("./worklets", () => ({ openWorklet: () => { throw new Error("no worker runtime in this test"); } }));
vi.mock("./expo", () => ({
  pathOf: (url: string) => url.replace(/^file:\/\//, "").replace(/\/$/, ""),
  fileUrl: (path: string) => `file://${path}`,
  expoFileSystem: () => ({ makeDirectory: () => { if (disk.full) throw new Error("no space left on the device"); } }),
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

  it("only yours gets the clients to sign in with and Pro's server: the sample mail connects nothing (Astra's plan 379 review, plan 380 §1)", async () => {
    disk.full = false;
    const [, a] = createMemoryTransportPair();
    const [, b] = createMemoryTransportPair();
    await phoneStart("mail", a);
    await phoneStart("demo", b);
    disk.full = true;
    expect(started[0]!.oauth).toBeDefined();
    expect(started[1]!.oauth).toBeUndefined();
    expect(started[0]!.cloud?.cloudUrl).toBe("https://cloud.terno.app");
    expect(started[1]!.cloud).toBeUndefined();
    expect(started[0]!.deviceName).toBe("iPhone 16 Pro");
    // plan 387: no mail socket module in this build, so no IMAP
    expect(started[0]!.imap).toBe(false);
    // plan 381 §4: yours notifies and badges; the sample mail does neither. Both know the network
    // the host names each notice's message through yours' store (Astra's review, 1)
    const attention = started[0]!.attention as (store: unknown) => unknown;
    expect(attention({ links: {}, drafts: {} })).toBe(phoneHost);
    expect(phoneNotices.host).toHaveBeenCalledOnce();
    expect(started[1]!.attention).toBeUndefined();
    // plan 540 stage 3: nor does another device alert it
    expect(started.map((o) => o.phoneNotices)).toEqual([phoneAlerts, undefined]);
    const network = started[0]!.network!;
    const changed = vi.fn();
    const stop = network.listen(changed);
    expect(await network.online()).toBe(true);
    networkChanged({ type: "CELLULAR" });
    networkChanged({ type: "CELLULAR" });
    expect(changed.mock.calls).toEqual([[true, true], [true, false]]);
    stop();
  });
});

