import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error a build script (plain JS)
import { AT_LOGIN_FLAG as MANIFEST_FLAG, BRIDGE_ALIAS as MANIFEST_ALIAS, STORE_APP_ID as MANIFEST_APP, STORE_ASSETS, TEST_IDENTITY, msixProblems, pngSize, storeIdentity, storeManifest, storePackageName, storeVersion, writeLayout, zipNames } from "../scripts/store-manifest.mjs";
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
      // one application: the bridge's alias is the app's own extension with the bridge as its executable, never a second
      // application with AppListEntry="none" (a headless app, which Partner Center refused at the first upload)
      expect(xml.match(/<Application /g)).toHaveLength(1);
      expect(xml).not.toContain("AppListEntry");
      // Start opens Terno.exe, never the bridge; Windows refuses a console alias unless its application supports
      // multiple instances (0x80080204 in the VM)
      expect(xml).toContain('<Application Id="Terno" Executable="app\\Terno.exe" EntryPoint="Windows.FullTrustApplication" desktop4:SupportsMultipleInstances="true">');
      // the alias runs the bridge as a console program (stdio is MCP's transport)
      const alias = /<uap5:Extension Category="windows\.appExecutionAlias"[^>]*>[\s\S]*?<\/uap5:Extension>/.exec(xml)?.[0] ?? "";
      expect(alias).toContain('Executable="app\\resources\\bin\\terno-mcp.exe" EntryPoint="Windows.FullTrustApplication"');
      expect(alias).toContain('<uap5:AppExecutionAlias desktop4:Subsystem="console">');
      expect(alias).toContain('<uap5:ExecutionAlias Alias="terno-mcp.exe" />');
      expect(xml.indexOf(alias)).toBeLessThan(xml.indexOf("</Application>"));
      expect(xml).toContain('Executable="app\\Terno.exe"');
      // shell-facing names are the product's alone, the same in English and Spanish (Codex code review #7)
      expect([...xml.matchAll(/DisplayName="([^"]*)"|<uap:DisplayName>([^<]*)</g)].map((m) => m[1] ?? m[2])).toEqual(["Terno", "Terno", "Terno", "Terno"]);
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

/** a zip of empty stored files, as makeappx's central directory lists them; `zip64`: as MSIX's writer ends it */
function zipOf(names: string[], comment = "", zip64 = false) {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const name of names) {
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(n.length, 26);
    parts.push(local, n);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(n.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, n);
    offset += 30 + n.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(comment.length, 20);
  if (!zip64) return Buffer.concat([...parts, dir, end, Buffer.from(comment)]);
  // the classic footer says "see ZIP64"; the ZIP64 record and its locator hold the real values
  end.writeUInt16LE(0xffff, 8);
  end.writeUInt16LE(0xffff, 10);
  end.writeUInt32LE(0xffffffff, 12);
  end.writeUInt32LE(0xffffffff, 16);
  const record = Buffer.alloc(56);
  record.writeUInt32LE(0x06064b50, 0);
  record.writeBigUInt64LE(44n, 4);
  record.writeBigUInt64LE(BigInt(names.length), 24);
  record.writeBigUInt64LE(BigInt(names.length), 32);
  record.writeBigUInt64LE(BigInt(dir.length), 40);
  record.writeBigUInt64LE(BigInt(offset), 48);
  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07064b50, 0);
  locator.writeBigUInt64LE(BigInt(offset + dir.length), 8);
  locator.writeUInt32LE(1, 16);
  return Buffer.concat([...parts, dir, record, locator, end, Buffer.from(comment)]);
}

describe("plan 368: the packed MSIX, checked", () => {
  const good = ["[Content_Types].xml", "AppxBlockMap.xml", "AppxManifest.xml", "app/Terno.exe", "app/resources/app.asar", "app/resources/bin/terno-mcp.exe", "app/resources/bin/terno-package.exe", "assets/StoreLogo.png", "assets/Square44x44Logo.png", "assets/Square150x150Logo.png"];

  it("reads a zip's names (a comment after the directory too); anything else isn't a zip", () => {
    expect(zipNames(zipOf(good))).toEqual(good);
    expect(zipNames(zipOf(["a"], "a comment"))).toEqual(["a"]);
    expect(zipNames(Buffer.from("not a zip at all, not at all"))).toBeNull();
    // a comment holding the footer's signature is passed over: the real footer names a directory that's there (Codex
    // plan 374 code review #8)
    const fake = Buffer.alloc(22);
    fake.writeUInt32LE(0x06054b50, 0);
    expect(zipNames(zipOf(["a", "b"], fake.toString("latin1")))).toEqual(["a", "b"]);
    // an extra field longer than the entry is no zip, never a RangeError
    const long = zipOf(["a"]);
    long.writeUInt16LE(0xfff0, long.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 30);
    expect(zipNames(long)).toBeNull();
    // MSIX's writer ends every package with ZIP64 records (Codex code review #1)
    expect(zipNames(zipOf(good, "", true))).toEqual(good);
    expect(msixProblems(zipNames(zipOf(good, "", true)))).toEqual([]);
  });

  it("holds the manifest, makeappx's files, the app, both helpers and the pictures; never the updater's file", () => {
    expect(msixProblems(zipNames(zipOf(good)))).toEqual([]);
    // OPC names may be percent-encoded
    expect(msixProblems(zipNames(zipOf(good.map((n) => n.replace("[", "%5B").replace("]", "%5D")))))).toEqual([]);
    expect(msixProblems(zipNames(zipOf(good.filter((n) => !n.includes("terno-package")))))).toEqual(["app/resources/bin/terno-package.exe is missing"]);
    expect(msixProblems(zipNames(zipOf([...good, "app/resources/app-update.yml"])))[0]).toMatch(/app-update\.yml is there/);
    expect(msixProblems(null)).toEqual(["not a zip"]);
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
