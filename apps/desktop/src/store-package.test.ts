import { describe, expect, it, vi } from "vitest";
import { bridgeAliasPath, isStorePackage, StorePackage, storeAumid, type HelperVerb } from "./store-package";

const FAMILY = "LuisiaccLLC.Terno_abcdefghjk123";

describe("plan 368: the Store's copy", () => {
  it("is Windows running as an MSIX package, never anything else", () => {
    expect(isStorePackage({ platform: "win32", windowsStore: true })).toBe(true);
    expect(isStorePackage({ platform: "win32", windowsStore: false })).toBe(false);
    expect(isStorePackage({ platform: "win32" })).toBe(false);
    expect(isStorePackage({ platform: "darwin", windowsStore: true })).toBe(false);
  });

  it("its AUMID and the bridge's alias come from the package family (the PATH alias without one)", () => {
    expect(storeAumid(FAMILY)).toBe(`${FAMILY}!Terno`);
    expect(bridgeAliasPath("C:\\Users\\me\\AppData\\Local", FAMILY)).toBe(`C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\${FAMILY}\\terno-mcp.exe`);
    expect(bridgeAliasPath("C:\\Users\\me\\AppData\\Local", null)).toBe("C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\terno-mcp.exe");
  });
});

describe("plan 368: the package helper's answers", () => {
  it("the family is asked once; an answer that isn't a family is no family, and is asked again next time", async () => {
    const run = vi.fn<(verb: HelperVerb) => Promise<string | null>>().mockResolvedValueOnce("not a family").mockResolvedValueOnce(null).mockResolvedValue(FAMILY);
    const pkg = new StorePackage(run);
    expect(await pkg.family()).toBeNull();
    expect(await pkg.family()).toBeNull();
    expect(await pkg.family()).toBe(FAMILY);
    expect(await pkg.family()).toBe(FAMILY);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("reads the startup task's state by Windows' numbers; anything else is unknown", async () => {
    const answers: Record<string, string | null> = { "startup-state": "2" };
    const pkg = new StorePackage(async (verb) => answers[verb] ?? null);
    expect(await pkg.startupState()).toBe("enabled");
    for (const [out, state] of [["0", "disabled"], ["1", "disabled-by-user"], ["3", "disabled-by-policy"], ["4", "enabled-by-policy"], ["5", null], ["2 ", null], ["", null], [null, null]] as const) {
      answers["startup-state"] = out;
      expect(await pkg.startupState(), String(out)).toBe(state);
    }
  });

  it("turns the task on or off with its own verb and answers what Windows then says", async () => {
    const run = vi.fn(async (verb: HelperVerb) => (verb === "startup-enable" ? "2" : verb === "startup-disable" ? "0" : null));
    const pkg = new StorePackage(run);
    expect(await pkg.setStartup(true)).toBe("enabled");
    expect(await pkg.setStartup(false)).toBe("disabled");
    expect(run.mock.calls.map((c) => c[0])).toEqual(["startup-enable", "startup-disable"]);
  });

  it("runs one call at a time: a toggle never overlaps a read, and a failure doesn't stop the next", async () => {
    let running = 0, most = 0;
    const run = vi.fn(async (verb: HelperVerb) => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      if (verb === "startup-enable") throw new Error("helper died");
      return "0";
    });
    const pkg = new StorePackage(run);
    const all = await Promise.allSettled([pkg.startupState(), pkg.setStartup(true), pkg.startupState()]);
    expect(most).toBe(1);
    expect(all.map((r) => r.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
  });
});
