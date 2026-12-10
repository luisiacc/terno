import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error a build script (plain JS)
import { AT_LOGIN_FLAG as MANIFEST_FLAG, BRIDGE_ALIAS as MANIFEST_ALIAS, STORE_APP_ID as MANIFEST_APP, STORE_ASSETS, TEST_IDENTITY, pngSize, storeIdentity, storeManifest, storePackageName, storeVersion, writeLayout } from "../scripts/store-manifest.mjs";
import { AT_LOGIN_FLAG } from "./login-item";
import { BRIDGE_ALIAS, STORE_APP_ID } from "./store-package";

const assets = join(__dirname, "..", "resources", "appx");
const identity = { identityName: "LuisiaccLLC.Terno", publisher: "CN=00000000-1111-2222-3333-444444444444", publisherDisplayName: "Luisiacc LLC", displayName: "Terno" };

describe("plan 368: the Store package's manifest", () => {
  it("names what the app reads at run time the same way (the app, the bridge's alias, the sign-in flag)", () => {
    expect(MANIFEST_APP).toBe(STORE_APP_ID);
    expect(MANIFEST_ALIAS).toBe(BRIDGE_ALIAS);
    expect(MANIFEST_FLAG).toBe(AT_LOGIN_FLAG);
  });

  it("takes stable versions only, as x.y.z.0; a nightly or a prerelease is refused", () => {
    expect(storeVersion("1.1.1")).toBe("1.1.1.0");
    for (const v of ["1.1.1-nightly.20261209", "1.1", "1.1.1.1", "v1.1.1", "70000.0.0"]) expect(() => storeVersion(v), v).toThrow();
  });

  it("the identity comes from store.json, all three values, or refuses; the test identity only when asked", () => {
    expect(storeIdentity(identity)).toEqual(identity);
    expect(storeIdentity({}, { test: true })).toEqual(TEST_IDENTITY);
    expect(() => storeIdentity({ identityName: "", publisher: "", publisherDisplayName: "" })).toThrow(/Partner Center/);
    expect(() => storeIdentity({ ...identity, publisher: "Luisiacc LLC" })).toThrow(/CN=/);
    expect(() => storeIdentity({ ...identity, identityName: "Terno Mail!" })).toThrow();
  });

  it("declares the app, both link kinds, the startup task (off until asked) and the bridge's alias, full trust, for each architecture", () => {
    for (const arch of ["x64", "arm64"]) {
      const xml = storeManifest({ identity, version: "1.2.3", arch, description: "Email & what matters" });
      expect(xml).toContain(`<Identity Name="LuisiaccLLC.Terno" Publisher="CN=00000000-1111-2222-3333-444444444444" Version="1.2.3.0" ProcessorArchitecture="${arch}" />`);
      expect(xml).toContain("<PublisherDisplayName>Luisiacc LLC</PublisherDisplayName>");
      expect(xml).toContain('Description="Email &amp; what matters"');
      expect(xml).toContain('<rescap:Capability Name="runFullTrust" />');
      expect(xml).toContain('<uap3:Protocol Name="terno" Parameters="-- &quot;%1&quot;">');
      expect(xml).toContain('<uap3:Protocol Name="mailto" Parameters="-- &quot;%1&quot;">');
      expect(xml).toMatch(/windows\.startupTask"[^>]*uap10:Parameters="--terno-at-login"/);
      expect(xml).toContain('<uap5:StartupTask TaskId="TernoAtSignIn" Enabled="false"');
      expect(xml).toContain('<uap5:ExecutionAlias Alias="terno-mcp.exe" />');
      // the agents' application isn't a second tile in Start
      expect(xml).toMatch(/Id="TernoAgents"[\s\S]*AppListEntry="none"/);
      expect(xml).toContain('Executable="app\\Terno.exe"');
    }
    expect(() => storeManifest({ identity, version: "1.2.3", arch: "ia32", description: "" })).toThrow();
  });

  it("the committed tile pictures are the sizes the manifest names", () => {
    for (const [name, size] of Object.entries(STORE_ASSETS as Record<string, number>)) expect(pngSize(readFileSync(join(assets, name))), name).toEqual({ width: size, height: size });
  });

  it("names a release's packages by version and architecture", () => {
    expect(storePackageName("1.2.3", "arm64")).toBe("Terno-1.2.3-win-arm64.msix");
  });
});

describe("plan 368: the package's layout", () => {
  let dir = "";
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function unpacked() {
    dir = mkdtempSync(join(tmpdir(), "terno-store-layout-"));
    const app = join(dir, "win-unpacked");
    mkdirSync(join(app, "resources", "bin"), { recursive: true });
    writeFileSync(join(app, "Terno.exe"), "exe");
    writeFileSync(join(app, "resources", "app-update.yml"), "provider: github");
    writeFileSync(join(app, "resources", "bin", "terno-mcp.exe"), "bridge");
    return app;
  }

  it("is the app under app\\, the tile pictures and the manifest, without the NSIS updater's file", () => {
    const app = unpacked();
    const out = writeLayout({ unpacked: app, assets, out: join(dir, "layout"), manifest: "<Package />" });
    expect(readFileSync(join(out, "app", "Terno.exe"), "utf8")).toBe("exe");
    expect(existsSync(join(out, "app", "resources", "bin", "terno-mcp.exe"))).toBe(true);
    expect(existsSync(join(out, "app", "resources", "app-update.yml"))).toBe(false);
    expect(readFileSync(join(out, "AppxManifest.xml"), "utf8")).toBe("<Package />");
    for (const name of Object.keys(STORE_ASSETS)) expect(existsSync(join(out, "assets", name)), name).toBe(true);
    // the unpacked app keeps its file: the NSIS installer is made from it
    expect(existsSync(join(app, "resources", "app-update.yml"))).toBe(true);
  });

  it("refuses a folder without Terno.exe, and a tile picture of the wrong size", () => {
    const app = unpacked();
    expect(() => writeLayout({ unpacked: join(dir, "nothing"), assets, out: join(dir, "layout"), manifest: "" })).toThrow(/Terno\.exe/);
    const bad = join(dir, "assets");
    mkdirSync(bad);
    for (const name of Object.keys(STORE_ASSETS)) writeFileSync(join(bad, name), readFileSync(join(assets, "StoreLogo.png")));
    expect(() => writeLayout({ unpacked: app, assets: bad, out: join(dir, "layout"), manifest: "" })).toThrow(/44×44/);
  });
});
