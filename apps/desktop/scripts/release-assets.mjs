// What a release carries, per platform (plan 189): the packagers check they wrote these, and the draft checks it has
// every one before it creates the release. Pure, so release-ci.test.ts covers it.

/** The Linux architectures Terno ships, with the names each package format and `file` give them. */
export const LINUX_ARCHES = [
  { arch: "x64", deb: "amd64", rpm: "x86_64", elf: "x86-64", unpacked: "linux-unpacked" },
  { arch: "arm64", deb: "arm64", rpm: "aarch64", elf: "ARM aarch64", unpacked: "linux-arm64-unpacked" },
];

/**
 * The Mac architectures Terno ships (plan 359): one app each, never a universal one (that would double every download
 * and update for the Apple silicon majority); electron-updater takes the zip with "arm64" in its name on an Apple
 * silicon Mac and the other on an Intel one. `dir`: electron-builder's output folder; `lipo`/`clang`: the tools' names.
 */
export const MAC_ARCHES = [
  { arch: "arm64", lipo: "arm64", clang: "arm64", dir: "mac-arm64" },
  { arch: "x64", lipo: "x86_64", clang: "x86_64", dir: "mac" },
];

/** One Mac architecture's entry; throws for one Terno doesn't ship. */
export function macArch(arch) {
  const a = MAC_ARCHES.find((x) => x.arch === arch);
  if (!a) throw new Error(`unknown Mac architecture ${arch}`);
  return a;
}

/** The Mac files for one architecture: the update zip and its blockmap, and the DMG people download. */
export function macPackages(version, arch) {
  macArch(arch);
  return [`Terno-${version}-${arch}-mac.zip`, `Terno-${version}-${arch}-mac.zip.blockmap`, `Terno-${version}-${arch}.dmg`];
}

/**
 * The zips a Mac channel file lists for the updater (or, `ext` ".exe", the installers Windows' lists: plan 365): its
 * `files` entries (url, sha512, size), never the old top-level
 * `path`, which electron-updater doesn't choose from. Reads electron-builder's own layout; throws on anything else.
 */
export function channelZips(yml, ext = ".zip") {
  const block = /^files:\n((?:[ ]{2}.*\n?)*)/m.exec(yml)?.[1];
  if (!block) throw new Error("the channel file has no files list");
  return block
    .split(/^ {2}- /m)
    .filter((e) => e.trim())
    .map((entry) => {
      const field = (name) => new RegExp(`^(?:\\s*)${name}: (\\S+)$`, "m").exec(entry)?.[1];
      const url = field("url");
      const sha512 = field("sha512");
      const size = Number(field("size"));
      if (!url || !sha512 || !Number.isInteger(size)) throw new Error(`a channel file entry isn't url, sha512 and size: ${entry.trim()}`);
      return { url, sha512, size };
    })
    .filter((f) => f.url.endsWith(ext));
}

/**
 * A Mac channel file with the Apple silicon zip first, and the old top-level `path`/`sha512` naming it (plan 359).
 * electron-builder writes the Intel one first; copies released before this read the first zip's size for the update
 * they offer, so the Apple silicon majority would be shown the Intel download's. Which zip a copy downloads is
 * MacUpdater's choice either way. Returns the text unchanged when there's no arm64 zip.
 */
export function armFirst(yml) {
  const m = /^files:\n((?:[ ]{2}.*\n?)*)/m.exec(yml);
  if (!m) throw new Error("the channel file has no files list");
  const entries = m[1].split(/^(?= {2}- )/m).filter((e) => e.trim());
  const arm = entries.findIndex((e) => /^ {2}- url: \S*arm64\S*\.zip$/m.test(e));
  if (arm === -1) return yml;
  const ordered = [entries[arm], ...entries.filter((_, i) => i !== arm)].map((e) => (e.endsWith("\n") ? e : `${e}\n`));
  const [first] = channelZips(`files:\n${ordered[0]}`);
  return yml
    .replace(m[0], `files:\n${ordered.join("")}`)
    .replace(/^path: .*$/m, `path: ${first.url}`)
    .replace(/^sha512: .*$/m, `sha512: ${first.sha512}`);
}

/**
 * The Windows architectures Terno ships (plan 365): one per-user NSIS installer each, never one holding both (that
 * would double every download and update); electron-updater takes the installer whose name holds `process.arch`.
 * `unpacked`: electron-builder's folder for the app it packed.
 */
export const WIN_ARCHES = [
  { arch: "x64", unpacked: "win-unpacked" },
  { arch: "arm64", unpacked: "win-arm64-unpacked" },
];

/** The Windows files for one architecture: the installer people download (and updates run) and its blockmap. */
export function winPackages(version, arch) {
  if (!WIN_ARCHES.some((a) => a.arch === arch)) throw new Error(`unknown Windows architecture ${arch}`);
  return [`Terno-${version}-win-${arch}-setup.exe`, `Terno-${version}-win-${arch}-setup.exe.blockmap`];
}

/** Windows' channel file (latest.yml, nightly.yml), listing every architecture's installer. */
export const winChannelFile = (version) => `${channelOf(version)}.yml`;

/** Every platform a release can carry. Windows joins a release only once its signing is set up (plan 365). */
export const PLATFORMS = ["mac", "linux", "windows"];
/** The platforms every release from GitHub carries. */
export const DEFAULT_PLATFORMS = ["mac", "linux"];

/** What a release from GitHub carries: Windows too when the repository's TERNO_RELEASE_WINDOWS variable is "1". */
export function releasePlatforms(env) {
  return env.TERNO_RELEASE_WINDOWS === "1" ? [...DEFAULT_PLATFORMS, "windows"] : DEFAULT_PLATFORMS;
}

/** The update channel a version is released on: "latest" for x.y.z, "nightly" for x.y.z-nightly.n. */
export function channelOf(version) {
  return /-/.test(version) ? (/-([a-z]+)/.exec(version)?.[1] ?? "") : "latest";
}

/**
 * electron-builder's publish config for a release (plan 257). Its GitHub publisher never takes the channel from the
 * version (only the generic one does), so a nightly names its own: that is what makes the zip target write
 * nightly-mac.yml. A copy's engine sets the channel on every check, so the one in app-update.yml changes nothing.
 */
export function publishConfig(version) {
  const channel = channelOf(version);
  return { provider: "github", owner: "luisiacc", repo: "terno", ...(channel === "latest" ? {} : { channel }) };
}

/** A nightly's tag, the only kind the scheduler builds and prunes: vX.Y.Z-nightly.N */
export const NIGHTLY_TAG = /^v(\d+)\.(\d+)\.(\d+)-nightly\.(\d+)$/;

/** Orders x.y.z and x.y.z-nightly.n as semver does (a nightly before its release; nightlies by number). */
export function compareRelease(a, b) {
  const parse = (v) => {
    const m = /^(\d+)\.(\d+)\.(\d+)(?:-nightly\.(\d+))?$/.exec(v);
    if (!m) throw new Error(`${v} isn't x.y.z or x.y.z-nightly.n`);
    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? Infinity : Number(m[4])];
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/** The version deb and rpm record: a prerelease sorts before its release there only with "~" (electron-builder's own rule). */
export function packageVersion(version) {
  return version.replace("-", "~");
}

/** The Linux packages for one architecture, each named with its format's own architecture (amd64.deb, x86_64.rpm). */
export function linuxPackages(version, arch) {
  const a = LINUX_ARCHES.find((x) => x.arch === arch);
  if (!a) throw new Error(`unknown architecture ${arch}`);
  return [`Terno-${version}-linux-${a.deb}.deb`, `Terno-${version}-linux-${a.rpm}.rpm`];
}

/** Every file a release of `version` uploads for `platforms` (the draft from GitHub: both; `--local`: macOS). */
export function releaseAssets(version, platforms) {
  for (const p of platforms) if (!PLATFORMS.includes(p)) throw new Error(`unknown platform ${p}`);
  const files = [];
  // one channel file lists every architecture's zip
  if (platforms.includes("mac")) files.push(...MAC_ARCHES.flatMap((a) => macPackages(version, a.arch)), `${channelOf(version)}-mac.yml`);
  if (platforms.includes("linux")) for (const a of LINUX_ARCHES) files.push(...linuxPackages(version, a.arch));
  // one channel file lists both installers
  if (platforms.includes("windows")) files.push(...WIN_ARCHES.flatMap((a) => winPackages(version, a.arch)), winChannelFile(version));
  return files;
}
