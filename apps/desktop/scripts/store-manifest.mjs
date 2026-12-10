// Plan 368: Terno's MSIX for the Microsoft Store: its AppxManifest.xml and the package's layout. Pure, so it runs and is
// tested anywhere; only packing (makeappx) needs Windows (package-win-store.mjs). The Store signs the package after
// certification; Terno never does.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";

/** the startup task's id (login-item.ts reads it through WinRT) and the flag a launch at sign-in carries (login-item.ts) */
export const STARTUP_TASK_ID = "TernoAtSignIn";
export const AT_LOGIN_FLAG = "--terno-at-login";
/**
 * the package's one application, and the agents' bridge's execution alias, which the app declares with the bridge as
 * its executable (Windows Terminal's wt.exe pattern): a second application with no Start entry is a "headless app",
 * which the Store refuses without a waiver ("HeadlessAppBypass", Partner Center's first upload). A console alias needs
 * its application to support multiple instances (Windows refuses the manifest otherwise): every agent starts its own
 * bridge, and Terno itself stays one copy through Electron's single-instance lock, as the installer's copy does.
 */
export const STORE_APP_ID = "Terno";
export const BRIDGE_ALIAS = "terno-mcp.exe";
/** Windows 10 2004: the first with uap10 (the startup task's parameters) */
export const MIN_VERSION = "10.0.19041.0";
export const MAX_VERSION_TESTED = "10.0.26100.0";
/** committed under resources/appx (made once from icon.png); the manifest names them */
export const STORE_ASSETS = { "StoreLogo.png": 50, "Square44x44Logo.png": 44, "Square150x150Logo.png": 150 };
/** a sideloading identity for tests and the VM (TERNO_STORE_TEST_IDENTITY=1): never what the Store gets */
export const TEST_IDENTITY = { identityName: "Terno.Test", publisher: "CN=Terno Test", publisherDisplayName: "Terno Test", displayName: "Terno" };

const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** The Store's version for a release: x.y.z.0 (the Store requires revision 0); a nightly or anything else is refused. */
export function storeVersion(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m) throw new Error(`the Store takes stable versions only (x.y.z), not ${version}`);
  if (m.slice(1).some((n) => Number(n) > 65535)) throw new Error(`${version}: each part must be at most 65535`);
  return `${m[1]}.${m[2]}.${m[3]}.0`;
}

/**
 * Partner Center's Product identity values (apps/desktop/store.json), or the test identity when `test`. Empty ones
 * refuse: a package with an identity Partner Center didn't give is rejected at upload.
 */
export function storeIdentity(config, { test = false } = {}) {
  if (test) return TEST_IDENTITY;
  const id = { identityName: config?.identityName?.trim() ?? "", publisher: config?.publisher?.trim() ?? "", publisherDisplayName: config?.publisherDisplayName?.trim() ?? "", displayName: config?.displayName?.trim() || "Terno" };
  const missing = ["identityName", "publisher", "publisherDisplayName"].filter((k) => !id[k]);
  if (missing.length) throw new Error(`apps/desktop/store.json has no ${missing.join(", ")}: copy them from Partner Center → the app → Product identity (RELEASING.md → Microsoft Store), or set TERNO_STORE_TEST_IDENTITY=1 to sideload`);
  if (!/^[A-Za-z0-9.-]{3,50}$/.test(id.identityName)) throw new Error(`store.json identityName ${id.identityName} isn't a package name`);
  if (!id.publisher.startsWith("CN=")) throw new Error(`store.json publisher must be the certificate subject Partner Center shows (CN=…)`);
  return id;
}

const ARCH = { x64: "x64", arm64: "arm64" };

/** AppxManifest.xml for one architecture. */
export function storeManifest({ identity, version, arch, description }) {
  if (!ARCH[arch]) throw new Error(`no Store package for ${arch}`);
  const v = storeVersion(version);
  const visual = (displayName, extra = "") =>
    `<uap:VisualElements DisplayName="${xml(displayName)}" Description="${xml(description)}" BackgroundColor="transparent" Square150x150Logo="assets\\Square150x150Logo.png" Square44x44Logo="assets\\Square44x44Logo.png"${extra} />`;
  // a link's address reaches Terno after "--", as the NSIS installer's command line has it: nothing in it is a switch
  const protocol = (name, display) =>
    `        <uap3:Extension Category="windows.protocol">
          <uap3:Protocol Name="${name}" Parameters="-- &quot;%1&quot;">
            <uap:DisplayName>${xml(display)}</uap:DisplayName>
          </uap3:Protocol>
        </uap3:Extension>`;
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Plan 368: written by apps/desktop/scripts/store-manifest.mjs. -->
<Package
  xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:uap3="http://schemas.microsoft.com/appx/manifest/uap/windows10/3"
  xmlns:uap5="http://schemas.microsoft.com/appx/manifest/uap/windows10/5"
  xmlns:uap10="http://schemas.microsoft.com/appx/manifest/uap/windows10/10"
  xmlns:desktop="http://schemas.microsoft.com/appx/manifest/desktop/windows10"
  xmlns:desktop4="http://schemas.microsoft.com/appx/manifest/desktop/windows10/4"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap uap3 uap5 uap10 desktop desktop4 rescap">
  <Identity Name="${xml(identity.identityName)}" Publisher="${xml(identity.publisher)}" Version="${v}" ProcessorArchitecture="${ARCH[arch]}" />
  <Properties>
    <DisplayName>${xml(identity.displayName)}</DisplayName>
    <PublisherDisplayName>${xml(identity.publisherDisplayName)}</PublisherDisplayName>
    <Description>${xml(description)}</Description>
    <Logo>assets\\StoreLogo.png</Logo>
  </Properties>
  <Resources>
    <Resource Language="en-US" />
    <Resource Language="es" />
  </Resources>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="${MIN_VERSION}" MaxVersionTested="${MAX_VERSION_TESTED}" />
  </Dependencies>
  <Capabilities>
    <Capability Name="internetClient" />
    <rescap:Capability Name="runFullTrust" />
  </Capabilities>
  <Applications>
    <Application Id="${STORE_APP_ID}" Executable="app\\Terno.exe" EntryPoint="Windows.FullTrustApplication" desktop4:SupportsMultipleInstances="true">
      ${visual(identity.displayName)}
      <Extensions>
${protocol("terno", identity.displayName)}
${protocol("mailto", identity.displayName)}
        <uap5:Extension Category="windows.startupTask" Executable="app\\Terno.exe" EntryPoint="Windows.FullTrustApplication" uap10:Parameters="${AT_LOGIN_FLAG}">
          <uap5:StartupTask TaskId="${STARTUP_TASK_ID}" Enabled="false" DisplayName="${xml(identity.displayName)}" />
        </uap5:Extension>
        <uap5:Extension Category="windows.appExecutionAlias" Executable="app\\resources\\bin\\terno-mcp.exe" EntryPoint="Windows.FullTrustApplication">
          <uap5:AppExecutionAlias desktop4:Subsystem="console">
            <uap5:ExecutionAlias Alias="${BRIDGE_ALIAS}" />
          </uap5:AppExecutionAlias>
        </uap5:Extension>
      </Extensions>
    </Application>
  </Applications>
</Package>
`;
}

/** A PNG's width and height from its IHDR. */
export function pngSize(bytes) {
  if (bytes.length < 24 || bytes.readUInt32BE(12) !== 0x49484452) return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/**
 * The package's folder for one architecture: `app\` (the unpacked app as NSIS installs it), `assets\` and the manifest.
 * makeappx packs exactly this (`pack /d`). Returns the layout's path.
 */
export function writeLayout({ unpacked, assets, out, manifest }) {
  if (!existsSync(join(unpacked, "Terno.exe"))) throw new Error(`${unpacked} holds no Terno.exe`);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, "assets"), { recursive: true });
  cpSync(unpacked, join(out, "app"), { recursive: true });
  // the NSIS updater's file: a Store copy never updates itself (updates/main.ts), so it doesn't carry it
  rmSync(join(out, "app", "resources", "app-update.yml"), { force: true });
  for (const [name, size] of Object.entries(STORE_ASSETS)) {
    const bytes = readFileSync(join(assets, name));
    const got = pngSize(bytes);
    if (!got || got.width !== size || got.height !== size) throw new Error(`${name} must be a ${size}×${size} PNG`);
    writeFileSync(join(out, "assets", name), bytes);
  }
  writeFileSync(join(out, "AppxManifest.xml"), manifest);
  return out;
}

/** The names in a zip's central directory (an .msix is one); null when `bytes` isn't a zip. */
export function zipNames(bytes) {
  return zipEntries(bytes)?.map((e) => e.name) ?? null;
}

/**
 * A zip's central directory: each entry's name, method, CRC-32, sizes and local header's offset (ZIP64 values read
 * from the entry's extra field); null when `bytes` isn't a zip.
 */
export function zipEntries(bytes) {
  // the end-of-central-directory record: its signature within the last 64 KiB + 22 bytes (a comment may follow it, and
  // may hold the signature itself: a candidate counts only when the directory it names is where it says, Codex code
  // review #8)
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65557); at--) {
    if (bytes.readUInt32LE(at) !== 0x06054b50) continue;
    try {
      const entries = centralDirectory(bytes, at);
      if (entries) return entries;
    } catch {
      // a length that runs past the end: not this candidate
    }
  }
  return null;
}

function centralDirectory(bytes, at) {
  let count = bytes.readUInt16LE(at + 10);
  let size = bytes.readUInt32LE(at + 12);
  let p = bytes.readUInt32LE(at + 16);
  let end = at;
  // ZIP64 (MSIX's writer always uses it, Codex code review #1): the locator just before names the ZIP64 record, which
  // holds the real count, size and offset
  if (at >= 20 && bytes.readUInt32LE(at - 20) === 0x07064b50) {
    const record = Number(bytes.readBigUInt64LE(at - 20 + 8));
    if (record + 56 > at - 20 || bytes.readUInt32LE(record) !== 0x06064b50) return null;
    count = Number(bytes.readBigUInt64LE(record + 32));
    size = Number(bytes.readBigUInt64LE(record + 40));
    p = Number(bytes.readBigUInt64LE(record + 48));
    end = record;
  }
  // the directory ends where the footer (or its ZIP64 record) begins
  if (p + size !== end) return null;
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (p + 46 > end || bytes.readUInt32LE(p) !== 0x02014b50) return null;
    const [n, extra, comment] = [bytes.readUInt16LE(p + 28), bytes.readUInt16LE(p + 30), bytes.readUInt16LE(p + 32)];
    const next = p + 46 + n + extra + comment;
    if (next > end) return null;
    const entry = { name: bytes.toString("utf8", p + 46, p + 46 + n), method: bytes.readUInt16LE(p + 10), crc: bytes.readUInt32LE(p + 16), size: bytes.readUInt32LE(p + 20), length: bytes.readUInt32LE(p + 24), offset: bytes.readUInt32LE(p + 42) };
    // the ZIP64 field (0x0001) holds, in order, only the values that read 0xFFFFFFFF: uncompressed, compressed, offset;
    // read inside that field only
    const fields = p + 46 + n + extra;
    for (let x = p + 46 + n; x + 4 <= fields; x += 4 + bytes.readUInt16LE(x + 2)) {
      if (bytes.readUInt16LE(x) !== 1) continue;
      const stop = Math.min(fields, x + 4 + bytes.readUInt16LE(x + 2));
      let at64 = x + 4;
      const take = () => {
        if (at64 + 8 > stop) throw new Error("short ZIP64 field");
        const v = Number(bytes.readBigUInt64LE(at64));
        at64 += 8;
        return v;
      };
      if (entry.length === 0xffffffff) entry.length = take();
      if (entry.size === 0xffffffff) entry.size = take();
      if (entry.offset === 0xffffffff) entry.offset = take();
    }
    entries.push(entry);
    p = next;
  }
  return entries;
}

/** An entry's bytes (stored or deflated); null when its local header or data isn't where the directory says. */
function entryData(bytes, entry) {
  if (entry.offset + 30 > bytes.length || bytes.readUInt32LE(entry.offset) !== 0x04034b50) return null;
  const start = entry.offset + 30 + bytes.readUInt16LE(entry.offset + 26) + bytes.readUInt16LE(entry.offset + 28);
  if (start + entry.size > bytes.length) return null;
  const data = bytes.subarray(start, start + entry.size);
  if (entry.method === 0) return Buffer.from(data);
  if (entry.method !== 8) return null;
  try {
    return inflateRawSync(data);
  } catch {
    return null;
  }
}

/** One file's bytes from a zip (stored or deflated); null when it isn't there or can't be read. */
export function zipRead(bytes, name) {
  const entry = zipEntries(bytes)?.find((e) => e.name === name);
  return entry ? entryData(bytes, entry) : null;
}

/** Every file a zip holds, read and checked against its CRC-32 and size: the broken ones' problems (Codex code review #6). */
export function zipDamage(bytes) {
  const entries = zipEntries(bytes);
  if (!entries) return ["not a zip"];
  const problems = [];
  for (const e of entries) {
    const data = entryData(bytes, e);
    if (!data) problems.push(`${e.name} can't be read`);
    else if (data.length !== e.length || crc32(data) !== e.crc) problems.push(`${e.name} is damaged (its CRC-32 or size doesn't match)`);
  }
  return problems;
}

/** The Identity element of a packed .msix's AppxManifest.xml (name, publisher, version, architecture); null without one. */
export function msixIdentity(bytes) {
  const manifest = zipRead(bytes, "AppxManifest.xml")?.toString("utf8");
  const tag = manifest?.match(/<Identity\s[^>]*>/)?.[0];
  if (!tag) return null;
  const attr = (a) => tag.match(new RegExp(`\\s${a}="([^"]*)"`))?.[1]?.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&apos;/g, "'").replace(/&amp;/g, "&") ?? null;
  return { name: attr("Name"), publisher: attr("Publisher"), version: attr("Version"), arch: attr("ProcessorArchitecture") };
}

/** What a packed .msix must hold (makeappx's own files, and the app as the manifest names it); the missing ones. */
export function msixProblems(names) {
  if (!names) return ["not a zip"];
  const want = ["AppxManifest.xml", "AppxBlockMap.xml", "[Content_Types].xml", "app/Terno.exe", "app/resources/app.asar", "app/resources/bin/terno-mcp.exe", "app/resources/bin/terno-package.exe", ...Object.keys(STORE_ASSETS).map((n) => `assets/${n}`)];
  // makeappx may percent-encode names (as OPC packages do)
  const have = new Set(names.map((n) => decodeURIComponent(n).replace(/\\/g, "/")));
  const problems = want.filter((n) => !have.has(n)).map((n) => `${n} is missing`);
  if (have.has("app/resources/app-update.yml")) problems.push("app/resources/app-update.yml is there (the Store's copy never updates itself)");
  return problems;
}

/** The Store's file name for a release's package. */
export const storePackageName = (version, arch) => `Terno-${version}-win-${arch}.msix`;
