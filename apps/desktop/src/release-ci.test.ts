import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareVersions } from "@terno/core/updates";
import { describe, expect, it } from "vitest";
// @ts-expect-error a build script (plain JS)
import { assertNightlyVersion, deleteFailedDraft, dispatch, dispatchArgs, isMainTip, isScheduledNightly, KEEP_NIGHTLIES, localNightlyProblems, NIGHTLY_SCHEDULE_GAP_MS, nightliesToPrune, nightlyBase, nightlyPlan, nightlyPublishedAt, nightlyStamp, PHASE_SECRETS, preflight, publishNightly, pruneNightlies, ReleaseBusyError, REQUIRED_SECRETS, resolveStoreRelease, startNightly, storeCommandArgs, storeDispatchArgs, storePackagesRun, storeReleaseProblems, storeTreeProblems, storeVersionArg, tagExists, VERSION } from "../scripts/release-ci.mjs";
// @ts-expect-error a build script (plain JS)
import { armFirst, channelOf, channelZips, compareRelease, LINUX_ARCHES, linuxPackages, MAC_ARCHES, macArch, macPackages, packageVersion, publishConfig, releaseAssets, releasePlatforms, WIN_ARCHES, winChannelFile, winPackages } from "../scripts/release-assets.mjs";
// @ts-expect-error a build script (plain JS)
import { builderIdentity } from "../scripts/sign-identity.mjs";
import { sentryBin, sentryEnv } from "../../../scripts/upload-maps.mjs";

// Plans 126 and 189: releases build on GitHub. Synthetic values only.
const sha = "0123456789abcdef0123456789abcdef01234567";
const full = Object.fromEntries((REQUIRED_SECRETS as string[]).map((name) => [name, "x"]));
const workflow = readFileSync(join(__dirname, "../../../.github/workflows/release.yml"), "utf8");
const JOBS = ["linux", "mac", "windows", "windows-arm64", "store", "draft"] as const;
/** One job's text, from its `  <name>:` line under `jobs:` to the next job. */
const job = (name: (typeof JOBS)[number]) => {
  const jobs = workflow.slice(workflow.indexOf("\njobs:\n"));
  const start = jobs.indexOf(`\n  ${name}:\n`);
  if (start < 0) throw new Error(`no job "${name}"`);
  const next = jobs.slice(start + 1).search(/\n {2}[a-z0-9-]+:\n/);
  return jobs.slice(start, next < 0 ? undefined : start + 1 + next);
};
/** One step's text in a job, from its `- name:` to the next step. */
const step = (name: string, inJob: (typeof JOBS)[number] = "mac") => {
  const text = job(inJob);
  const start = text.indexOf(`- name: ${name}`);
  if (start < 0) throw new Error(`no step "${name}" in ${inJob}`);
  const next = text.indexOf("\n      - ", start + 1);
  return text.slice(start, next < 0 ? undefined : next);
};

describe("plan 126: the release preflight", () => {
  it("passes a full set of secrets with a SHA, and a nightly version, in every phase", () => {
    for (const phase of ["build-mac", "build-linux", "draft"]) {
      expect(preflight({ ...full, RELEASE_SHA: sha }, phase)).toEqual([]);
      expect(preflight({ ...full, RELEASE_SHA: sha, TERNO_VERSION: "1.4.0-nightly.3" }, phase)).toEqual([]);
    }
  });

  it("names every missing or empty secret, never its value, so a release can't ship without Google sign-in", () => {
    // GitHub passes an unset secret as "", which buildGoogleClients would read as "a fork, no client"
    const problems = preflight({ ...full, TERNO_GOOGLE_DESKTOP_ID: "", MAC_CERT_P12: "  ", APPLE_API_ISSUER: undefined, RELEASE_SHA: sha }, "build-mac");
    expect(problems).toHaveLength(3);
    expect(problems.join("\n")).toMatch(/TERNO_GOOGLE_DESKTOP_ID[\s\S]*MAC_CERT_P12[\s\S]*APPLE_API_ISSUER/);
    expect(preflight({ RELEASE_SHA: sha }, "build-mac")).toHaveLength(REQUIRED_SECRETS.length);
    expect(preflight({ ...full, MAC_CERT_PASSWORD: "hunter2-but-empty-cert", MAC_CERT_P12: "", RELEASE_SHA: sha }, "build-mac").join("")).not.toContain("hunter2");
  });

  it("plan 365: Windows checks the Google clients and Azure's signing, and a release without Windows never needs Azure", () => {
    expect(preflight({ RELEASE_SHA: sha }, "build-win")).toHaveLength(PHASE_SECRETS["build-win"].length);
    expect(PHASE_SECRETS["build-win"]).toEqual(expect.arrayContaining(["TERNO_GOOGLE_DESKTOP_ID", "AZURE_SIGN_ENDPOINT", "AZURE_SIGN_PUBLISHER", "AZURE_CLIENT_SECRET"]));
    expect(PHASE_SECRETS["build-win"]).not.toContain("MAC_CERT_P12");
    for (const phase of ["build-mac", "build-linux"]) expect(PHASE_SECRETS[phase].some((n: string) => n.startsWith("AZURE_"))).toBe(false);
    expect((REQUIRED_SECRETS as string[]).some((n) => n.startsWith("AZURE_"))).toBe(false);
  });

  it("plan 189: each phase checks only its own secrets: Linux the Google clients, the draft none", () => {
    expect(preflight({ RELEASE_SHA: sha }, "build-linux")).toEqual(["TERNO_GOOGLE_DESKTOP_ID", "TERNO_GOOGLE_DESKTOP_SECRET", "TERNO_MICROSOFT_CLIENT_ID"].map((n) => expect.stringContaining(n)));
    expect(preflight({ RELEASE_SHA: sha }, "draft")).toEqual([]);
    expect(PHASE_SECRETS["build-linux"]).not.toContain("MAC_CERT_P12");
    expect(preflight({ ...full, RELEASE_SHA: sha }, "publish")).toEqual([expect.stringMatching(/unknown phase/)]);
    expect(preflight({ ...full, RELEASE_SHA: sha }, undefined)).toHaveLength(1);
  });

  it("rejects a short or odd SHA and a version release.mjs wouldn't release", () => {
    expect(preflight({ ...full, RELEASE_SHA: "abc123" }, "build-mac")).toEqual([expect.stringMatching(/40-character SHA/)]);
    expect(preflight({ ...full }, "draft")).toEqual([expect.stringMatching(/40-character SHA/)]);
    expect(preflight({ ...full, RELEASE_SHA: sha, TERNO_VERSION: "1.4.0-beta.1" }, "build-linux")).toEqual([expect.stringMatching(/isn't x\.y\.z/)]);
    expect(preflight({ ...full, RELEASE_SHA: sha, TERNO_VERSION: "1.4; rm -rf /" }, "build-mac")).toHaveLength(1);
  });
});

describe("plan 189: what a release carries", () => {
  it("macOS: per architecture the zip, its blockmap and the DMG, and one channel file; Linux: a deb and an rpm per architecture", () => {
    // plan 359: Apple silicon and Intel, named as electron-updater tells them apart ("arm64" in the name or not)
    expect(releaseAssets("1.4.0", ["mac"])).toEqual([
      "Terno-1.4.0-arm64-mac.zip",
      "Terno-1.4.0-arm64-mac.zip.blockmap",
      "Terno-1.4.0-arm64.dmg",
      "Terno-1.4.0-x64-mac.zip",
      "Terno-1.4.0-x64-mac.zip.blockmap",
      "Terno-1.4.0-x64.dmg",
      "latest-mac.yml",
    ]);
    // each format's own architecture name, as electron-builder writes it and as users look for it
    expect(releaseAssets("1.4.0", ["linux"])).toEqual(["Terno-1.4.0-linux-amd64.deb", "Terno-1.4.0-linux-x86_64.rpm", "Terno-1.4.0-linux-arm64.deb", "Terno-1.4.0-linux-aarch64.rpm"]);
    // GitHub's draft has both; --local only macOS
    expect(releaseAssets("1.4.0", ["mac", "linux"])).toHaveLength(11);
    expect(() => releaseAssets("1.4.0", ["freebsd"])).toThrow(/unknown platform/);
  });

  it("plan 365: Windows, an installer and its blockmap per architecture and one channel file; it joins only when turned on", () => {
    expect(releaseAssets("1.4.0", ["windows"])).toEqual([
      "Terno-1.4.0-win-x64-setup.exe",
      "Terno-1.4.0-win-x64-setup.exe.blockmap",
      "Terno-1.4.0-win-arm64-setup.exe",
      "Terno-1.4.0-win-arm64-setup.exe.blockmap",
      "latest.yml",
    ]);
    expect(releaseAssets("1.4.0-nightly.3", ["windows"])).toContain("nightly.yml");
    expect(winChannelFile("1.4.0")).toBe("latest.yml");
    // electron-updater picks the installer whose name holds process.arch: each name holds exactly its own
    for (const a of WIN_ARCHES) for (const other of WIN_ARCHES) expect(winPackages("1.4.0", a.arch)[0].includes(`-${other.arch}-`)).toBe(a === other);
    expect(() => winPackages("1.4.0", "ia32")).toThrow(/unknown Windows architecture/);
    // the repository variable decides; anything but "1" leaves the release as it was
    expect(releasePlatforms({})).toEqual(["mac", "linux"]);
    expect(releasePlatforms({ TERNO_RELEASE_WINDOWS: "true" })).toEqual(["mac", "linux"]);
    expect(releasePlatforms({ TERNO_RELEASE_WINDOWS: "1" })).toEqual(["mac", "linux", "windows"]);
    // the channel file's installers, read as the Mac's zips are
    const yml = "version: 1.4.0\nfiles:\n  - url: Terno-1.4.0-win-x64-setup.exe\n    sha512: aaa\n    size: 3\n  - url: Terno-1.4.0-win-arm64-setup.exe\n    sha512: bbb\n    size: 4\npath: Terno-1.4.0-win-x64-setup.exe\n";
    expect(channelZips(yml, ".exe").map((f: { url: string }) => f.url)).toEqual(["Terno-1.4.0-win-x64-setup.exe", "Terno-1.4.0-win-arm64-setup.exe"]);
    expect(channelZips(yml)).toEqual([]);
  });

  it("a nightly: its own channel file, and the packages record a version that sorts before the release (~)", () => {
    expect(releaseAssets("1.4.0-nightly.3", ["mac"])).toContain("nightly-mac.yml");
    expect(channelOf("1.4.0")).toBe("latest");
    expect(linuxPackages("1.4.0-nightly.3", "arm64")).toEqual(["Terno-1.4.0-nightly.3-linux-arm64.deb", "Terno-1.4.0-nightly.3-linux-aarch64.rpm"]);
    expect(() => linuxPackages("1.4.0", "ia32")).toThrow(/unknown architecture/);
    expect(packageVersion("1.4.0-nightly.3")).toBe("1.4.0~nightly.3");
    expect(packageVersion("1.4.0")).toBe("1.4.0");
  });

  it("plan 359: each Mac architecture's folder and tool names, and only those two", () => {
    expect(MAC_ARCHES.map((a: { arch: string; lipo: string; clang: string; dir: string }) => [a.arch, a.lipo, a.clang, a.dir])).toEqual([
      ["arm64", "arm64", "arm64", "mac-arm64"],
      ["x64", "x86_64", "x86_64", "mac"],
    ]);
    // electron-updater picks the Apple silicon zip by "arm64" in its name, and excludes it on Intel
    const [arm, intel] = MAC_ARCHES.map((a: { arch: string }) => macPackages("1.4.0", a.arch)[0]);
    expect(arm).toContain("arm64");
    expect(intel).not.toContain("arm64");
    expect(() => macArch("universal")).toThrow(/unknown Mac architecture/);
  });

  it("plan 359: reads the zips the updater chooses from, never the old `path` key", () => {
    const yml = (files: string) => `version: 1.4.0\nfiles:\n${files}path: Terno-1.4.0-x64-mac.zip\nsha512: zzz\nreleaseDate: '2026-12-07T00:00:00.000Z'\n`;
    const arm = "  - url: Terno-1.4.0-arm64-mac.zip\n    sha512: a+b/c==\n    size: 120\n";
    const intel = "  - url: Terno-1.4.0-x64-mac.zip\n    sha512: def\n    size: 130\n";
    expect(channelZips(yml(arm + intel))).toEqual([
      { url: "Terno-1.4.0-arm64-mac.zip", sha512: "a+b/c==", size: 120 },
      { url: "Terno-1.4.0-x64-mac.zip", sha512: "def", size: 130 },
    ]);
    // the Intel zip only in `path`: not listed, so release.mjs refuses the feed
    expect(channelZips(yml(arm)).map((f: { url: string }) => f.url)).toEqual(["Terno-1.4.0-arm64-mac.zip"]);
    // a nightly's file reads the same; anything else throws
    expect(channelZips(yml(arm).replace("1.4.0", "1.4.0-nightly.3"))).toHaveLength(1);
    expect(() => channelZips("version: 1.4.0\n")).toThrow(/no files list/);
    expect(() => channelZips(yml("  - url: Terno-1.4.0-arm64-mac.zip\n    size: 1\n"))).toThrow(/url, sha512 and size/);
  });

  it("plan 359: puts the Apple silicon zip first and names it in `path`, as copies from before read the size from it", () => {
    const intel = "  - url: Terno-1.4.0-x64-mac.zip\n    sha512: INTEL\n    size: 130\n";
    const arm = "  - url: Terno-1.4.0-arm64-mac.zip\n    sha512: ARM\n    size: 120\n";
    const written = `version: 1.4.0\nfiles:\n${intel}${arm}path: Terno-1.4.0-x64-mac.zip\nsha512: INTEL\nreleaseDate: '2026-12-07T00:00:00.000Z'\n`;
    const ordered = armFirst(written);
    expect(channelZips(ordered).map((f: { url: string }) => f.url)).toEqual(["Terno-1.4.0-arm64-mac.zip", "Terno-1.4.0-x64-mac.zip"]);
    expect(ordered).toContain("\npath: Terno-1.4.0-arm64-mac.zip\nsha512: ARM\n");
    // the entries keep their own hashes, and the rest of the file stays
    expect(channelZips(ordered).find((f: { url: string }) => f.url.includes("x64"))?.sha512).toBe("INTEL");
    expect(ordered).toMatch(/^version: 1\.4\.0$/m);
    expect(ordered).toContain("releaseDate: '2026-12-07T00:00:00.000Z'");
    expect(armFirst(ordered)).toBe(ordered);
    // an Intel-only build is left as it is
    const intelOnly = `version: 1.4.0\nfiles:\n${intel}path: Terno-1.4.0-x64-mac.zip\nsha512: INTEL\n`;
    expect(armFirst(intelOnly)).toBe(intelOnly);
  });

  it("names each architecture as deb, rpm and `file` do", () => {
    expect(LINUX_ARCHES.map((a: { arch: string; deb: string; rpm: string }) => [a.arch, a.deb, a.rpm])).toEqual([["x64", "amd64", "x86_64"], ["arm64", "arm64", "aarch64"]]);
  });
});

describe("plan 126: starting a release from this Mac", () => {
  it("dispatches the workflow on main for the commit, with a version only when given", () => {
    expect(dispatchArgs({ sha })).toEqual(["workflow", "run", "release.yml", "--repo", "luisiacc/terno", "--ref", "main", "-f", `sha=${sha}`]);
    expect(dispatchArgs({ sha, version: "1.4.0-nightly.3" }).slice(-2)).toEqual(["-f", "version=1.4.0-nightly.3"]);
  });

  it("releases only main's tip: an older commit would bring older release scripts", () => {
    const answer = (status: number, stdout: string) => () => ({ status, stdout });
    expect(isMainTip(sha, answer(0, `${sha}\n`))).toBe(true);
    expect(isMainTip(sha, answer(0, "fedcba9876543210fedcba9876543210fedcba98\n"))).toBe(false); // not pushed, or main moved on
    expect(isMainTip(sha, answer(1, ""))).toBe(false);
  });

  it("a tag left without a release stops it: gh would reuse the tag wherever it points", () => {
    const asked: string[][] = [];
    expect(tagExists("1.4.0", (args: string[]) => (asked.push(args), { status: 0 }))).toBe(true);
    expect(asked[0]).toContain("repos/luisiacc/terno/git/ref/tags/v1.4.0");
    expect(tagExists("1.4.0", () => ({ status: 1 }))).toBe(false);
  });

  it("returns the URL gh prints for the new run", () => {
    const run = (args: string[]) => (args[0] === "workflow" ? { status: 0, stdout: "https://github.com/luisiacc/terno/actions/runs/42\n", stderr: "" } : { status: 0, stdout: "[]", stderr: "" });
    expect(dispatch({ sha }, run, () => {})).toBe("https://github.com/luisiacc/terno/actions/runs/42");
  });

  it("without a printed URL, returns the first run that wasn't there before, never an earlier one (review)", () => {
    const calls: string[][] = [];
    // the earlier run is seconds old: a timestamp window would have taken it
    const earlier = { databaseId: 1, url: "https://github.com/luisiacc/terno/actions/runs/1" };
    const fresh = { databaseId: 2, url: "https://github.com/luisiacc/terno/actions/runs/2" };
    let lists = 0;
    const run = (args: string[]) => {
      calls.push(args);
      if (args[0] === "workflow") return { status: 0, stdout: "", stderr: "" };
      lists++;
      return { status: 0, stdout: JSON.stringify(lists <= 2 ? [earlier] : [fresh, earlier]), stderr: "" };
    };
    expect(dispatch({ sha }, run, () => {})).toBe(fresh.url);
    expect(calls[1]).toEqual(dispatchArgs({ sha })); // listed once before dispatching
    expect(lists).toBe(3);
  });

  it("a failed dispatch says why, and an unlisted run gives up quietly", () => {
    expect(() => dispatch({ sha }, (args: string[]) => (args[0] === "workflow" ? { status: 1, stdout: "", stderr: "HTTP 404: workflow not found" } : { status: 0, stdout: "[]", stderr: "" }), () => {})).toThrow(/workflow not found/);
    const never = (args: string[]) => ({ status: 0, stdout: args[0] === "run" ? "[]" : "", stderr: "" });
    expect(dispatch({ sha }, never, () => {})).toBeNull();
  });
});

describe("plan 126 review: a failed upload doesn't block the retry", () => {
  const gh = (isDraft: string | null) => {
    const calls: string[][] = [];
    const run = (args: string[]) => {
      calls.push(args);
      if (args[1] === "view") return isDraft === null ? { status: 1, stdout: "" } : { status: 0, stdout: `${isDraft}\n` };
      return { status: 0, stdout: "" };
    };
    return { run, deleted: () => calls.some((a) => a[1] === "delete") };
  };

  it("deletes the draft gh left behind", () => {
    const g = gh("true");
    expect(deleteFailedDraft("1.4.0", g.run)).toBe(true);
    expect(g.deleted()).toBe(true);
  });

  it("never deletes a published release, nor anything when there is none", () => {
    for (const state of ["false", null]) {
      const g = gh(state);
      expect(deleteFailedDraft("1.4.0", g.run)).toBe(false);
      expect(g.deleted()).toBe(false);
    }
  });
});

describe("plan 126 review: the identity electron-builder gets", () => {
  it("drops the Developer ID prefix electron-builder refuses, and leaves others alone", () => {
    const req = createRequire(createRequire(join(__dirname, "../package.json")).resolve("electron-builder"));
    const { appleCertificatePrefixes } = req("app-builder-lib/out/codeSign/macCodeSign.js") as { appleCertificatePrefixes: string[] };
    const name = builderIdentity("Developer ID Application: Luisiacc LLC (ABCDE12345)");
    expect(name).toBe("Luisiacc LLC (ABCDE12345)");
    for (const prefix of appleCertificatePrefixes) expect(name.startsWith(prefix)).toBe(false);
    expect(builderIdentity("Apple Development: Luis (XYZ)")).toBe("Apple Development: Luis (XYZ)");
    expect(builderIdentity("-")).toBe("-");
  });
});

describe("plan 126: the release workflow", () => {
  it("only a person with write access starts it: no push, pull request or other trigger", () => {
    const on = workflow.slice(workflow.indexOf("\non:"), workflow.indexOf("\npermissions:"));
    expect(on).toContain("workflow_dispatch:");
    expect(on).not.toMatch(/pull_request|push:|workflow_run|schedule|issue|release:/);
  });

  it("builds in the release environment, whose secrets deploy from main only, and every job builds main's tip", () => {
    for (const j of ["linux", "mac", "windows"] as const) expect(job(j)).toMatch(/\n {4}environment: release\n/);
    // plan 365: the arm64 check installs what was built and holds no secret
    expect(job("windows-arm64")).not.toContain("environment:");
    expect(job("windows-arm64")).not.toContain("secrets.");
    for (const j of JOBS) expect(step("The commit is main's tip", j)).toContain('[ "$GITHUB_SHA" = "$RELEASE_SHA" ]');
    expect(workflow).not.toMatch(/ref: \$\{\{ inputs/); // never checks out a commit the caller names
  });

  it("plan 426: the Sentry CLI is a pinned build checked against its SHA-256, kept off PATH, and runs with none of the build's secrets", () => {
    for (const j of ["linux", "mac"] as const) {
      const sentry = step("Sign in to Sentry", j);
      expect(sentry).not.toMatch(/\| *(ba)?sh\b/);
      expect(sentry).not.toContain("GITHUB_PATH");
      expect(sentry).toMatch(/releases\/download\/cli@\d+\.\d+\.\d+\//);
      expect(sentry).toMatch(/shasum -a 256 -c -/);
      expect(sentry.match(/sum=[0-9a-f]{64} /g)).toHaveLength(2);
    }
    expect(workflow).not.toContain("cli.sentry.dev/install |");
    expect(sentryBin({ TERNO_SENTRY_BIN: "/runner/tmp/sentry-cli/sentry" })).toBe("/runner/tmp/sentry-cli/sentry");
    expect(sentryBin({})).toBe("sentry");
    // in CI only the pinned one: never whatever is on the runner's PATH
    expect(sentryBin({ CI: "true" })).toBeNull();
    const env = sentryEnv({ PATH: "/bin", HOME: "/h", CI: "true", SENTRY_AUTH_TOKEN: "t", CSC_LINK: "cert", APPLE_APP_SPECIFIC_PASSWORD: "p", TERNO_GOOGLE_DESKTOP_SECRET: "g" });
    expect(Object.keys(env).sort()).toEqual(["CI", "HOME", "PATH", "SENTRY_AUTH_TOKEN", "SENTRY_ORG", "SENTRY_PROJECT"]);
  });

  it("plan 189: only the draft can write, it holds no secret, and it waits for both builds", () => {
    expect(workflow).toMatch(/\npermissions: \{\}\n/);
    expect(job("linux")).toMatch(/permissions:\n {6}contents: read\n/);
    expect(job("mac")).toMatch(/permissions:\n {6}contents: read\n/);
    for (const j of ["windows", "windows-arm64", "store"] as const) expect(job(j)).toMatch(/permissions:\n {6}contents: read\n/);
    expect(job("draft")).toMatch(/permissions:\n {6}contents: write/);
    expect(job("draft")).toContain("needs: [linux, mac, windows, windows-arm64, store]");
    expect(job("draft")).not.toContain("secrets.");
    expect(job("draft")).not.toContain("environment:");
    expect(job("draft")).not.toContain("pnpm install");
    expect(step("Draft the release", "draft")).toContain('release.mjs draft "$RUNNER_TEMP/release-mac" "$RUNNER_TEMP/release-linux" "$RUNNER_TEMP/release-windows"');
    // the build jobs never hold a token that can write, nor call gh
    for (const j of ["linux", "mac", "windows", "windows-arm64", "store"] as const) expect(job(j)).not.toContain("GH_TOKEN");
  });

  it("plan 374: a stable release builds the Microsoft Store's packages beside the others, and the draft waits for them; a nightly never does", () => {
    const store = job("store");
    expect(store).toContain("if: inputs.version == ''");
    expect(store).toMatch(/\n {4}environment: release\n/);
    // main's tip is checked before any secret, the secrets before anything is installed
    const tip = store.indexOf('[ "$GITHUB_SHA" = "$RELEASE_SHA" ]');
    expect(tip).toBeGreaterThan(0);
    expect(tip).toBeLessThan(store.indexOf("secrets."));
    expect(store.indexOf("release-ci.mjs check build-store")).toBeLessThan(store.indexOf("pnpm install"));
    expect(store).toContain("run: node apps/desktop/scripts/release.mjs build-store");
    expect(store).toMatch(/name: store-packages\n {10}path: apps\/desktop\/release\/\*\.msix\n {10}if-no-files-found: error\n {10}retention-days: 90\n/);
    expect(store).not.toMatch(/AZURE_|MAC_CERT|STORE_CLIENT|contents: write/);
    // the draft: the Store's packages built for a stable release, skipped for a nightly, never anything else
    expect(job("draft")).toContain("((inputs.version == '' && needs.store.result == 'success') || (inputs.version != '' && needs.store.result == 'skipped'))");
    // they're not the draft's files: nobody downloads an unsigned MSIX from GitHub
    expect(job("draft")).not.toContain("name: store-packages");
  });

  it("plan 365: Windows runs only when turned on, and the draft needs exactly the builds the variable asks for", () => {
    expect(job("windows")).toContain("if: vars.TERNO_RELEASE_WINDOWS == '1'");
    expect(job("windows-arm64")).toContain("needs: [windows]");
    const draft = job("draft");
    // a skipped dependency would skip the draft: it runs on its own condition, macOS and Linux always required; a run
    // someone cancelled never drafts (nor publishes a nightly), as before Windows (Neon's review: never always())
    expect(draft).toMatch(/!cancelled\(\) && needs\.linux\.result == 'success' && needs\.mac\.result == 'success'/);
    expect(draft).not.toContain("always()");
    expect(draft).toContain("(vars.TERNO_RELEASE_WINDOWS == '1' && needs.windows.result == 'success' && needs.windows-arm64.result == 'success')");
    expect(draft).toContain("(vars.TERNO_RELEASE_WINDOWS != '1' && needs.windows.result == 'skipped' && needs.windows-arm64.result == 'skipped')");
    // the draft's file list follows the same variable (release.mjs releasePlatforms)
    expect(step("Draft the release", "draft")).toContain("TERNO_RELEASE_WINDOWS: ${{ vars.TERNO_RELEASE_WINDOWS }}");
    expect(draft).toMatch(/- if: vars\.TERNO_RELEASE_WINDOWS == '1'\n {8}uses: actions\/download-artifact@[0-9a-f]{40} # \S+\n {8}with:\n {10}name: release-windows/);
  });

  it("plan 365: Windows builds and signs both installers, installs the x64 one as a user does, probes and smoke-tests it, and only then keeps them", () => {
    const win = job("windows");
    const at = (text: string) => win.indexOf(text);
    const compiler = step("Install the bridge's compiler", "windows");
    // a pinned toolchain, checked against its release's hash before anything runs from it
    expect(compiler).toMatch(/llvm-mingw\/releases\/download\/(\d{8})\/llvm-mingw-\1-ucrt-x86_64\.zip/);
    expect(compiler).toMatch(/echo "[0-9a-f]{64} {2}\$RUNNER_TEMP\/llvm-mingw\.zip" \| sha256sum -c -/);
    expect(compiler.indexOf("sha256sum -c")).toBeLessThan(compiler.indexOf("unzip"));
    expect(step("Build, package and sign for Windows", "windows")).toContain("release.mjs build-win");
    for (const name of PHASE_SECRETS["build-win"] as string[]) expect(step("Build, package and sign for Windows", "windows")).toContain(`${name}: \${{ secrets.${name} }}`);
    expect(step("Install the x64 installer", "windows")).toContain("Terno-*-win-x64-setup.exe //S");
    expect(step("Nothing debugs the installed app", "windows")).toMatch(/fuses\.mjs check "\$TERNO_WIN_APP" shipped\n[\s\S]*test:smoke:shipped/);
    expect(step("Let Playwright attach to the installed test copy", "windows")).toContain('fuses.mjs inspectable "$TERNO_WIN_APP"');
    expect(step("Smoke-test the installed app", "windows")).toContain("test:smoke:windows");
    const order = ["- name: Test the agents' bridge", "- name: Build, package and sign for Windows", "- name: Install the x64 installer", "- name: Nothing debugs the installed app", "- name: Let Playwright attach to the installed test copy", "- name: Smoke-test the installed app", "- name: Keep the installers for the draft"];
    for (let i = 1; i < order.length; i++) expect(at(order[i - 1]!)).toBeLessThan(at(order[i]!));
    expect(win.match(/fuses\.mjs inspectable/g)).toHaveLength(1);
    expect(win).not.toMatch(/MAC_CERT|APPLE_API/);
    // the arm64 installer, on Windows on Arm itself
    const arm = job("windows-arm64");
    expect(arm).toContain("runs-on: windows-11-arm");
    expect(step("Install the arm64 installer", "windows-arm64")).toContain("Terno-*-win-arm64-setup.exe //S");
    expect(step("Smoke-test the installed app", "windows-arm64")).toContain("test:smoke:windows");
    // the Mac's job is untouched by any of it
    // (its text ends with the next job's comment, which is about Windows)
    const macSteps = job("mac").split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");
    expect(macSteps).not.toMatch(/windows|AZURE_|TERNO_RELEASE_WINDOWS/i);
  });

  it("plan 189: Linux builds both architectures, installs the x64 deb, smoke-tests it sandboxed, and only then keeps the packages", () => {
    const linux = job("linux");
    const at = (text: string) => linux.indexOf(text);
    expect(step("Install the packaging and test tools", "linux")).toMatch(/\brpm\b[\s\S]*xvfb[\s\S]*gnome-keyring/);
    // plan 293: the agents' bridge is compiled for both architectures on the x64 runner
    expect(step("Install the packaging and test tools", "linux")).toMatch(/\bgcc\b[\s\S]*\bgcc-aarch64-linux-gnu\b/);
    expect(step("Build and package for Linux", "linux")).toContain("release.mjs build-linux");
    const install = step("Install the x64 package", "linux");
    expect(install).toContain("kernel.apparmor_restrict_unprivileged_userns=1");
    expect(install).toContain("apt-get install -y ./apps/desktop/release/Terno-*-linux-amd64.deb");
    expect(step("Smoke-test the installed app", "linux")).toContain("test:smoke:linux");
    expect(at("- name: Build and package for Linux")).toBeLessThan(at("- name: Install the x64 package"));
    expect(at("- name: Install the x64 package")).toBeLessThan(at("- name: Smoke-test the installed app"));
    // plan 283: the installed copy is checked as shipped and probed first; only then is the inspect fuse turned back on
    // in that copy, for Playwright
    expect(step("Nothing debugs the installed app", "linux")).toMatch(/fuses\.mjs check \/opt\/Terno\/terno shipped\n[\s\S]*test:smoke:shipped/);
    expect(step("Let Playwright attach to the installed test copy", "linux")).toContain("sudo node apps/desktop/scripts/fuses.mjs inspectable /opt/Terno/terno");
    expect(at("- name: Install the x64 package")).toBeLessThan(at("- name: Nothing debugs the installed app"));
    expect(at("- name: Nothing debugs the installed app")).toBeLessThan(at("- name: Let Playwright attach to the installed test copy"));
    expect(at("- name: Let Playwright attach to the installed test copy")).toBeLessThan(at("- name: Smoke-test the installed app"));
    expect(linux.match(/fuses\.mjs inspectable/g)).toHaveLength(1);
    expect(at("- name: Smoke-test the installed app")).toBeLessThan(at("- name: Keep the packages for the draft"));
    expect(linux).not.toMatch(/MAC_CERT|APPLE_API/);
  });

  it("plan 189: each platform's artifacts have their own names, and the draft downloads only the packages", () => {
    const names = [...workflow.matchAll(/\n\s+name: (release-\S+|source-maps-\S+)/g)].map((m) => m[1]);
    expect(names).toEqual(["release-linux", "source-maps-linux-${{", "release-mac", "source-maps-mac-${{", "release-windows", "source-maps-windows-${{", "release-windows", "release-mac", "release-linux", "release-windows"]);
    expect(new Set(names.slice(0, 6)).size).toBe(6);
  });

  it("plan 283: the Mac's build is probed for debugging entry points before it's kept, without launching the app", () => {
    const mac = job("mac");
    const probe = step("Nothing debugs the app");
    expect(probe).toContain("playwright test -c playwright.shipped.config.ts --grep-invert @launches");
    expect(mac.indexOf("- name: Build, sign and notarize")).toBeLessThan(mac.indexOf("- name: Nothing debugs the app"));
    expect(mac.indexOf("- name: Nothing debugs the app")).toBeLessThan(mac.indexOf("- name: Keep the app for the draft"));
    // plan 359: the Intel app too, under Rosetta, which the runner has before the build checks its Contacts reader
    const intel = step("Nothing debugs the Intel app");
    expect(intel).toContain("TERNO_SMOKE_APP: ${{ github.workspace }}/apps/desktop/release/mac/Terno.app");
    expect(intel).toContain("playwright test -c playwright.shipped.config.ts --grep-invert @launches");
    expect(mac.indexOf("- name: Nothing debugs the Intel app")).toBeLessThan(mac.indexOf("- name: Keep the app for the draft"));
    expect(step("Install Rosetta")).toContain("softwareupdate --install-rosetta --agree-to-license");
    expect(mac.indexOf("- name: Install Rosetta")).toBeLessThan(mac.indexOf("- name: Build, sign and notarize"));
  });

  it("pins every action to a commit and keeps the checkout's token off the disk (the job holds the signing key)", () => {
    const uses = [...workflow.matchAll(/uses: (\S+)/g)].map((m) => m[1] ?? "");
    expect(uses.length).toBeGreaterThanOrEqual(12);
    for (const u of uses) expect(u).toMatch(/@[0-9a-f]{40}$/);
    expect(workflow).toContain("persist-credentials: false");
  });

  it("installs third-party code before the keys exist on the runner", () => {
    const mac = job("mac");
    const at = (text: string) => mac.indexOf(text);
    for (const before of ["pnpm install", "- name: Sign in to Sentry"]) {
      expect(at(before)).toBeGreaterThan(0);
      expect(at(before)).toBeLessThan(at("- name: Import the Developer ID certificate"));
      expect(at(before)).toBeLessThan(at("- name: Write the notarization key"));
    }
    expect(step("Import the Developer ID certificate")).toContain('codesign --force --sign "$IDENTITY"');
  });

  it("the import step fails when codesign can't use the key, before the build (review)", () => {
    const text = step("Import the Developer ID certificate");
    const script = text.slice(text.indexOf("run: |") + 7).split("\n").map((l) => l.replace(/^ {10}/, "")).join("\n");
    const dir = mkdtempSync(join(tmpdir(), "terno-release-"));
    try {
      const bin = join(dir, "bin");
      mkdirSync(bin);
      const stub = (name: string, body: string) => {
        writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`);
        chmodSync(join(bin, name), 0o755);
      };
      stub("curl", 'while [ $# -gt 0 ]; do [ "$1" = -o ] && : > "$2"; shift; done');
      stub("openssl", "echo pw");
      stub("security", 'if [ "$1" = find-identity ]; then echo \'  1) ABC "Developer ID Application: Synthetic (TEAM)"\'; fi; exit 0');
      const runStep = (codesign: number) => {
        stub("codesign", `exit ${codesign}`);
        return spawnSync("bash", ["-e", "-c", script], { encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin`, RUNNER_TEMP: dir, MAC_CERT_P12: Buffer.from("p12").toString("base64"), MAC_CERT_PASSWORD: "x" } });
      };
      expect(runStep(0).status).toBe(0);
      const failed = runStep(1);
      expect(failed.status).not.toBe(0);
      expect(failed.stdout).not.toContain("✓ signing as");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("no shell line expands an input or a secret (they reach scripts through env only)", () => {
    const lines = workflow.split("\n");
    const shell: string[] = [];
    lines.forEach((line, i) => {
      const m = /^(\s*)(?:- )?run: ?(.*)$/.exec(line);
      if (!m) return;
      const [, indent = "", body = ""] = m;
      shell.push(body);
      if (body !== "|") return;
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j] ?? "";
        if (next.trim() !== "" && next.search(/\S/) <= indent.length) break;
        shell.push(next);
      }
    });
    expect(shell.length).toBeGreaterThan(10);
    expect(shell.filter((l) => l.includes("${{"))).toEqual([]);
  });

  it("each build checks its phase's secrets before installing anything, and its build gets the Google clients", () => {
    for (const [j, phase] of [["mac", "build-mac"], ["linux", "build-linux"], ["windows", "build-win"]] as const) {
      for (const name of PHASE_SECRETS[phase] as string[]) expect(step("Check the secrets", j)).toContain(`${name}: \${{ secrets.${name} }}`);
      expect(step("Check the secrets", j)).toContain(`release-ci.mjs check ${phase}`);
      expect(job(j).indexOf("- name: Check the secrets")).toBeLessThan(job(j).indexOf("pnpm install"));
    }
    expect(step("Check the version", "draft")).toContain("release-ci.mjs check draft");
    const mac = step("Build, sign and notarize");
    for (const name of ["TERNO_GOOGLE_DESKTOP_ID", "TERNO_GOOGLE_DESKTOP_SECRET", "TERNO_MICROSOFT_CLIENT_ID", "TERNO_MICROSOFT_DEV_CLIENT_ID", "APPLE_API_KEY_ID", "APPLE_API_ISSUER"]) expect(mac).toContain(`${name}: \${{ secrets.${name} }}`);
    expect(mac).toContain("release.mjs build-mac");
    const linux = step("Build and package for Linux", "linux");
    for (const name of ["TERNO_GOOGLE_DESKTOP_ID", "TERNO_GOOGLE_DESKTOP_SECRET", "TERNO_MICROSOFT_CLIENT_ID", "TERNO_MICROSOFT_DEV_CLIENT_ID"]) expect(linux).toContain(`${name}: \${{ secrets.${name} }}`);
    // the web client is the web build's alone: a desktop release neither needs nor receives it
    expect(REQUIRED_SECRETS).not.toContain("TERNO_GOOGLE_WEB_ID");
    expect(workflow).not.toContain("TERNO_GOOGLE_WEB_ID");
    expect(step("Draft the release", "draft")).toContain("GH_TOKEN: ${{ github.token }}");
  });

  it("removes the keychain and the notarization key whatever happened", () => {
    const cleanup = step("Remove the keychain and the key");
    expect(cleanup).toContain("if: always()");
    expect(cleanup).toContain("security delete-keychain");
    expect(cleanup).toContain('rm -rf "$RUNNER_TEMP/notary"');
  });
});

// Plan 257: the nightly. Synthetic releases and commits only.
const later = "fedcba9876543210fedcba9876543210fedcba98";
const night = new Date("2026-11-25T08:17:42Z");
type Release = { tag: string; prerelease: boolean; draft: boolean; publishedAt?: string | null };
const rel = (tag: string, o: Partial<Release> = {}): Release => ({ tag, prerelease: /-/.test(tag), draft: false, ...o });
type Reply = { status: number; stdout?: string; stderr?: string };
/** A stand-in for gh that answers each GitHub read the nightly makes, and records every call. */
const fakeGh = (o: { releases?: Release[]; main?: string; pkg?: string; shas?: Record<string, string>; runs?: string[]; edit?: Reply; view?: Reply; delete?: (tag: string) => Reply }) => {
  const calls: string[][] = [];
  const run = (args: string[]): Reply => {
    calls.push(args);
    const path = args[0] === "api" ? (args[1] === "--paginate" ? args[2]! : args[1]!) : "";
    if (path.startsWith("repos/luisiacc/terno/releases?")) return { status: 0, stdout: (o.releases ?? []).map((r) => JSON.stringify(r)).join("\n") };
    if (path === "repos/luisiacc/terno/commits/main") return { status: 0, stdout: `${o.main ?? later}\n` };
    if (path.startsWith("repos/luisiacc/terno/contents/apps/desktop/package.json")) return { status: 0, stdout: Buffer.from(JSON.stringify({ version: o.pkg ?? "0.1.5" })).toString("base64") };
    if (path.startsWith("repos/luisiacc/terno/commits/v")) return { status: 0, stdout: `${o.shas?.[path.split("/").pop()!] ?? sha}\n` };
    if (args[0] === "run" && args[1] === "list") return { status: 0, stdout: JSON.stringify((o.runs ?? []).map((status) => ({ status }))) };
    if (args[0] === "release" && args[1] === "edit") return o.edit ?? { status: 0 };
    if (args[0] === "release" && args[1] === "view") return o.view ?? { status: 1 };
    if (args[0] === "release" && args[1] === "delete") return o.delete?.(args[2]!) ?? { status: 0 };
    return { status: 0, stdout: "" };
  };
  return { run, calls };
};

describe("plan 257: what a nightly is built as", () => {
  it("a nightly names its channel in the publish config: GitHub's publisher never takes it from the version (Codex)", () => {
    // without it the zip target wrote latest-mac.yml for a nightly, which release.mjs refused and no Nightly copy reads
    expect(publishConfig("0.1.6-nightly.202611250817")).toEqual({ provider: "github", owner: "luisiacc", repo: "terno", channel: "nightly" });
    expect(publishConfig("0.1.6")).toEqual({ provider: "github", owner: "luisiacc", repo: "terno" });
  });

  it("app-builder-lib still ignores the version's channel for GitHub, so the explicit one stays needed", () => {
    const req = createRequire(createRequire(join(__dirname, "../package.json")).resolve("electron-builder"));
    const source = readFileSync(req.resolve("app-builder-lib/out/publish/updateInfoBuilder.js"), "utf8");
    expect(source).toMatch(/publishConfig\.provider === "github"/);
    expect(source).toMatch(/publishConfig\.channel \|\| "latest"/);
  });

  it("orders versions as semver and the app's updater do", () => {
    const ordered = ["0.1.5", "0.1.6-nightly.202611240817", "0.1.6-nightly.202611250817", "0.1.6", "0.1.7-nightly.1", "0.2.0"];
    for (let i = 0; i < ordered.length; i++) {
      for (let j = 0; j < ordered.length; j++) {
        expect(compareRelease(ordered[i], ordered[j])).toBe(Math.sign(i - j));
        expect(compareVersions(ordered[i]!, ordered[j]!)).toBe(Math.sign(i - j));
      }
    }
    expect(() => compareRelease("0.1.6-beta.1", "0.1.6")).toThrow(/isn't x\.y\.z/);
  });
});

describe("plan 257: tonight's nightly", () => {
  const base = { pkgVersion: "0.1.5", releases: [rel("v0.1.5")], newestSha: null, mainSha: sha, busy: false, now: night };
  const n24 = rel("v0.1.6-nightly.202611240817");

  it("after a stable release: the next patch, stamped with the run's UTC minute, a version releases accept", () => {
    const plan = nightlyPlan(base);
    expect(plan).toEqual({ build: true, version: "0.1.6-nightly.202611250817" });
    expect(VERSION.test(plan.version)).toBe(true);
    expect(compareVersions(plan.version, "0.1.5")).toBe(1);
    expect(compareVersions(plan.version, "0.1.6")).toBe(-1);
  });

  it("a version bumped but not released yet is the nightly's base", () => {
    expect(nightlyPlan({ ...base, pkgVersion: "0.2.0" }).version).toBe("0.2.0-nightly.202611250817");
  });

  it("a stable release waiting in review is taken: a nightly of newer code is numbered for the next one (Codex review)", () => {
    // stable 0.1.6 built from A sits as a draft; main moved to B. A 0.1.6-nightly of B would sort below 0.1.6, and
    // switching that copy to Stable would install A's older code over B's newer mailbox
    const plan = nightlyPlan({ ...base, pkgVersion: "0.1.6", releases: [rel("v0.1.5"), rel("v0.1.6", { draft: true })] });
    expect(plan.version).toBe("0.1.7-nightly.202611250817");
    expect(compareVersions(plan.version, "0.1.6")).toBe(1);
  });

  it("skips when main is the commit the newest nightly was built from: a quiet day costs no Mac", () => {
    const releases = [rel("v0.1.5"), rel("v0.1.6-nightly.202611230817"), n24];
    expect(nightlyPlan({ ...base, releases, newestSha: sha })).toEqual({ build: false, reason: expect.stringContaining("is already 0.1.6-nightly.202611240817") });
    expect(nightlyPlan({ ...base, releases, newestSha: later })).toEqual({ build: true, version: "0.1.6-nightly.202611250817" });
  });

  it("bump, nightly, then stable published from that commit: nothing to build until main moves", () => {
    // the nightly was built from the very commit the stable release was, so Nightly copies already have its code
    const releases = [rel("v0.1.6"), n24];
    expect(nightlyPlan({ ...base, pkgVersion: "0.1.6", releases, newestSha: sha }).build).toBe(false);
    expect(nightlyPlan({ ...base, pkgVersion: "0.1.6", releases, newestSha: sha, mainSha: later }).version).toBe("0.1.7-nightly.202611250817");
  });

  it("never goes below the newest nightly: a stable draft deleted after nightlies took the next number keeps it", () => {
    expect(nightlyBase("0.1.6", [rel("v0.1.5"), rel("v0.1.7-nightly.202611240817")])).toBe("0.1.7");
    // a clock behind the newest stamp is skipped, never published out of order
    expect(nightlyPlan({ ...base, releases: [rel("v0.1.6-nightly.209901010000")], newestSha: later }).build).toBe(false);
  });

  it("skips while a release run is queued or running: GitHub keeps one waiting run per group, a nightly would replace a stable one", () => {
    expect(nightlyPlan({ ...base, busy: true })).toEqual({ build: false, reason: expect.stringContaining("queued or running") });
  });

  it("the scheduler reads GitHub, then dispatches main's tip with tonight's version", () => {
    const g = fakeGh({ main: later, pkg: "0.1.5", releases: [rel("v0.1.5"), n24], shas: { "v0.1.6-nightly.202611240817": sha }, runs: ["completed"] });
    const started: unknown[] = [];
    const r = startNightly({ run: g.run, now: night, start: (o: unknown) => (started.push(o), "https://github.com/luisiacc/terno/actions/runs/7") });
    expect(r).toMatchObject({ build: true, version: "0.1.6-nightly.202611250817", url: "https://github.com/luisiacc/terno/actions/runs/7" });
    expect(started).toEqual([{ sha: later, version: "0.1.6-nightly.202611250817" }]);
    // the package version is read at the tip it builds, not from the checkout
    expect(g.calls.some((a) => a[1] === `repos/luisiacc/terno/contents/apps/desktop/package.json?ref=${later}`)).toBe(true);
  });

  it("the scheduler dispatches nothing on a quiet night or while a release runs", () => {
    for (const o of [{ main: sha, runs: ["completed"] }, { main: later, runs: ["queued"] }, { main: later, runs: ["in_progress"] }]) {
      const g = fakeGh({ ...o, releases: [rel("v0.1.5"), n24], shas: { "v0.1.6-nightly.202611240817": sha } });
      let dispatched = false;
      expect(startNightly({ run: g.run, now: night, start: () => ((dispatched = true), null) }).build).toBe(false);
      expect(dispatched).toBe(false);
    }
  });

  it("a GitHub read that fails stops the scheduler instead of guessing", () => {
    const down = (args: string[]) => (args[1] === "--paginate" ? { status: 1, stderr: "HTTP 503" } : fakeGh({}).run(args));
    expect(() => startNightly({ run: down, now: night, start: () => null })).toThrow(/couldn't read the releases/);
  });
});

describe("plan 553: second scheduled cron with 12-hour skip", () => {
  const retry = new Date("2026-11-25T12:17:00Z");
  const base = { pkgVersion: "0.1.5", newestSha: sha, mainSha: later, busy: false, now: retry };
  const n24 = rel("v0.1.6-nightly.202611240817", { publishedAt: "2026-11-24T08:42:00Z" });
  const n25Morning = rel("v0.1.6-nightly.202611250817", { publishedAt: "2026-11-25T08:42:00Z" });

  it("scheduled run skips when the newest published nightly is less than 12 hours old, even if main moved", () => {
    expect(NIGHTLY_SCHEDULE_GAP_MS).toBe(12 * 60 * 60_000);
    const plan = nightlyPlan({ ...base, releases: [rel("v0.1.5"), n24, n25Morning], scheduled: true });
    expect(plan).toEqual({ build: false, reason: expect.stringContaining("less than 12 hours old") });
    // 1 ms before the 12-hour boundary still skips
    const justBefore = new Date(Date.parse(n25Morning.publishedAt!) + NIGHTLY_SCHEDULE_GAP_MS - 1);
    expect(nightlyPlan({ ...base, releases: [n25Morning], now: justBefore, scheduled: true }).build).toBe(false);
  });

  it("scheduled run builds when the newest published nightly is at least 12 hours old and main moved", () => {
    // yesterday's nightly (today's first cron failed)
    expect(nightlyPlan({ ...base, releases: [rel("v0.1.5"), n24], scheduled: true })).toEqual({ build: true, version: "0.1.6-nightly.202611251217" });
    // exact 12-hour boundary builds
    const atBoundary = new Date(Date.parse(n25Morning.publishedAt!) + NIGHTLY_SCHEDULE_GAP_MS);
    expect(nightlyPlan({ ...base, releases: [n25Morning], now: atBoundary, scheduled: true })).toEqual({ build: true, version: "0.1.6-nightly.202611252042" });
  });

  it("scheduled run still skips when main is already the newest nightly's commit, regardless of age", () => {
    expect(nightlyPlan({ ...base, releases: [n24], mainSha: sha, scheduled: true })).toEqual({ build: false, reason: expect.stringContaining("is already 0.1.6-nightly.202611240817") });
    expect(nightlyPlan({ ...base, releases: [n25Morning], mainSha: sha, scheduled: true })).toEqual({ build: false, reason: expect.stringContaining("is already 0.1.6-nightly.202611250817") });
  });

  it("manual run (scheduled false or omitted) builds within 12 hours when main moved and nothing is busy", () => {
    expect(nightlyPlan({ ...base, releases: [rel("v0.1.5"), n25Morning], scheduled: false })).toEqual({ build: true, version: "0.1.6-nightly.202611251217" });
    expect(nightlyPlan({ ...base, releases: [rel("v0.1.5"), n25Morning] })).toEqual({ build: true, version: "0.1.6-nightly.202611251217" });
  });

  it("a nightly draft from a failed first attempt does not satisfy the 12-hour skip rule", () => {
    const failedDraft = rel("v0.1.6-nightly.202611250817", { draft: true, publishedAt: null });
    // with yesterday's published nightly
    expect(nightlyPlan({ ...base, releases: [rel("v0.1.5"), n24, failedDraft], scheduled: true })).toEqual({ build: true, version: "0.1.6-nightly.202611251217" });
    // with no prior published nightly at all
    expect(nightlyPlan({ ...base, releases: [rel("v0.1.5"), failedDraft], newestSha: null, scheduled: true })).toEqual({ build: true, version: "0.1.6-nightly.202611251217" });
  });

  it("reads publishedAt first and falls back to a valid 12-digit UTC tag stamp", () => {
    expect(nightlyPublishedAt(n25Morning)).toBe(Date.parse("2026-11-25T08:42:00Z"));
    expect(nightlyPublishedAt(rel("v0.1.6-nightly.1", { publishedAt: "2026-11-25T08:42:00Z" }))).toBe(Date.parse("2026-11-25T08:42:00Z"));
    expect(nightlyPublishedAt(rel("v0.1.6-nightly.202611250817"))).toBe(Date.UTC(2026, 10, 25, 8, 17));
    expect(nightlyPublishedAt(rel("v0.1.6-nightly.202602300817"))).toBeNull();
    expect(nightlyPublishedAt(rel("v0.1.6-nightly.1"))).toBeNull();
  });

  it("distinguishes scheduled CI runs from workflow_dispatch and local runs", () => {
    expect(isScheduledNightly({ GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: "schedule" })).toBe(true);
    expect(isScheduledNightly({ GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: "workflow_dispatch" })).toBe(false);
    expect(isScheduledNightly({ GITHUB_EVENT_NAME: "schedule" })).toBe(false);
    expect(isScheduledNightly({})).toBe(false);
  });

  it("startNightly applies the 12-hour skip only when scheduled, retries after a failed draft, and skips when a morning run is still queued", () => {
    const gPublished = fakeGh({ main: later, pkg: "0.1.5", releases: [rel("v0.1.5"), n25Morning], shas: { "v0.1.6-nightly.202611250817": sha }, runs: ["completed"] });
    let dispatched = 0;
    expect(startNightly({ run: gPublished.run, now: retry, start: () => (++dispatched, null), scheduled: true }).build).toBe(false);
    expect(dispatched).toBe(0);
    expect(startNightly({ run: gPublished.run, now: retry, start: () => (++dispatched, null), scheduled: false }).build).toBe(true);
    expect(dispatched).toBe(1);

    const gFailed = fakeGh({
      main: later,
      pkg: "0.1.5",
      releases: [rel("v0.1.5"), n24, rel("v0.1.6-nightly.202611250817", { draft: true, publishedAt: null })],
      shas: { "v0.1.6-nightly.202611240817": sha },
      runs: ["completed"],
    });
    expect(startNightly({ run: gFailed.run, now: retry, start: () => (++dispatched, null), scheduled: true })).toMatchObject({ build: true, version: "0.1.6-nightly.202611251217" });
    expect(dispatched).toBe(2);

    // morning run still queued at 12:17: retry skips rather than displacing it
    const gQueued = fakeGh({ main: later, pkg: "0.1.5", releases: [rel("v0.1.5"), n24], shas: { "v0.1.6-nightly.202611240817": sha }, runs: ["queued"] });
    expect(startNightly({ run: gQueued.run, now: retry, start: () => (++dispatched, null), scheduled: true })).toMatchObject({ build: false, reason: expect.stringContaining("queued or running") });
    expect(dispatched).toBe(2);
  });

  it("checks active runs before reading releases so a finishing morning build cannot be dispatched twice, and guards competing starts (Codex review)", () => {
    // Transition 1: morning build is in_progress until releases are read, then finishes and publishes.
    // Reading releases before checking active runs would see stale releases + completed run and dispatch a duplicate.
    let morningFinished = false;
    const finishingRun = (args: string[]): Reply => {
      if (args[0] === "api" && args[1] === "--paginate") {
        const res = fakeGh({ releases: morningFinished ? [rel("v0.1.5"), n24, n25Morning] : [rel("v0.1.5"), n24] }).run(args);
        morningFinished = true;
        return res;
      }
      if (args[0] === "run" && args[1] === "list") return { status: 0, stdout: JSON.stringify([{ status: morningFinished ? "completed" : "in_progress" }]) };
      return fakeGh({ main: later, pkg: "0.1.5", shas: { "v0.1.6-nightly.202611240817": sha, "v0.1.6-nightly.202611250817": later } }).run(args);
    };
    let dispatched = 0;
    expect(startNightly({ run: finishingRun, now: retry, start: () => (++dispatched, null), scheduled: true }).build).toBe(false);
    expect(dispatched).toBe(0);

    // Transition 2: idle at first check, then a competing release starts while releases are being read.
    let runChecks = 0;
    const competingStart = (args: string[]): Reply => {
      if (args[0] === "run" && args[1] === "list") return { status: 0, stdout: JSON.stringify([{ status: ++runChecks === 1 ? "completed" : "queued" }]) };
      return fakeGh({ main: later, pkg: "0.1.5", releases: [rel("v0.1.5"), n24], shas: { "v0.1.6-nightly.202611240817": sha } }).run(args);
    };
    expect(startNightly({ run: competingStart, now: retry, start: () => (++dispatched, null), scheduled: true })).toMatchObject({ build: false, reason: expect.stringContaining("queued or running") });
    expect(dispatched).toBe(0);
  });

  it("aborts in dispatch()'s pre-dispatch snapshot when a competing release appears after the initial busy check (Codex review)", () => {
    const calls: string[][] = [];
    const run = (args: string[]): Reply => {
      calls.push(args);
      if (args[0] === "run" && args[1] === "list") {
        // initial releaseBusy() sees idle; dispatch()'s pre-dispatch snapshot (requesting databaseId) sees a competing active run
        const jsonFields = args[args.indexOf("--json") + 1] ?? "";
        if (jsonFields.includes("databaseId")) {
          return {
            status: 0,
            stdout: JSON.stringify([
              { databaseId: 2, url: "https://github.com/luisiacc/terno/actions/runs/2", status: "in_progress" },
              { databaseId: 1, url: "https://github.com/luisiacc/terno/actions/runs/1", status: "completed" },
            ]),
          };
        }
        return { status: 0, stdout: JSON.stringify([{ status: "completed" }]) };
      }
      if (args[0] === "workflow" && args[1] === "run") return { status: 0, stdout: "https://github.com/luisiacc/terno/actions/runs/3\n" };
      return fakeGh({ main: later, pkg: "0.1.5", releases: [rel("v0.1.5"), n24], shas: { "v0.1.6-nightly.202611240817": sha } }).run(args);
    };
    const result = startNightly({ run, now: retry, scheduled: true });
    expect(result).toMatchObject({ build: false, reason: expect.stringContaining("queued or running"), mainSha: later });
    // must not call `gh workflow run`, and must not waste an extra `gh run list` right before dispatch()
    expect(calls.some((a) => a[0] === "workflow" && a[1] === "run")).toBe(false);
    const runListCalls = calls.filter((a) => a[0] === "run" && a[1] === "list");
    expect(runListCalls).toHaveLength(2);
    expect(runListCalls[1]![runListCalls[1]!.indexOf("--json") + 1]).toBe("databaseId,url,status");

    // dispatch({ abortIfBusy: true }) also fails loudly if reading the pre-dispatch snapshot fails, and never dispatches
    let dispatchedOnErr = false;
    const failedSnapshot = (args: string[]): Reply => {
      if (args[0] === "workflow") dispatchedOnErr = true;
      return { status: 1, stderr: "HTTP 502" };
    };
    expect(() => dispatch({ sha: later, version: "0.1.6-nightly.202611251217", abortIfBusy: true }, failedSnapshot, () => {})).toThrow(/couldn't read the release runs/);
    expect(dispatchedOnErr).toBe(false);

    // direct dispatch({ abortIfBusy: true }) throws ReleaseBusyError on an active run, whereas default dispatch still proceeds
    const activeRun = (args: string[]): Reply =>
      args[0] === "run"
        ? { status: 0, stdout: JSON.stringify([{ databaseId: 2, url: "https://github.com/luisiacc/terno/actions/runs/2", status: "queued" }]) }
        : { status: 0, stdout: "https://github.com/luisiacc/terno/actions/runs/3\n" };
    expect(() => dispatch({ sha: later, version: "0.1.6-nightly.202611251217", abortIfBusy: true }, activeRun, () => {})).toThrow(ReleaseBusyError);
    expect(dispatch({ sha: later }, activeRun, () => {})).toBe("https://github.com/luisiacc/terno/actions/runs/3");
  });

  it("CLI nightly entrypoint wires GITHUB_EVENT_NAME=schedule into the 12-hour rule, not workflow_dispatch", () => {
    const dir = mkdtempSync(join(tmpdir(), "terno-nightly-cli-"));
    try {
      const bin = join(dir, "bin");
      mkdirSync(bin);
      const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60_000);
      const recentTag = `v0.1.6-nightly.${nightlyStamp(twoHoursAgo)}`;
      const releaseJson = JSON.stringify({ tag: recentTag, prerelease: true, draft: false, publishedAt: twoHoursAgo.toISOString() });
      const pkgB64 = Buffer.from(JSON.stringify({ version: "0.1.5" })).toString("base64");
      const marker = join(dir, "dispatched");
      writeFileSync(
        join(bin, "gh"),
        `#!/bin/sh
if [ "$1" = "api" ] && [ "$2" = "--paginate" ] && [ "$3" = "repos/luisiacc/terno/releases?per_page=100" ]; then
  printf '%s\\n' '${releaseJson}'
elif [ "$1" = "api" ] && [ "$2" = "repos/luisiacc/terno/commits/main" ]; then
  printf '%s\\n' '${later}'
elif [ "$1" = "api" ] && [ "$2" = "repos/luisiacc/terno/commits/${recentTag}" ]; then
  printf '%s\\n' '${sha}'
elif [ "$1" = "api" ] && [ "$2" = "repos/luisiacc/terno/contents/apps/desktop/package.json?ref=${later}" ]; then
  printf '%s\\n' '${pkgB64}'
elif [ "$1" = "run" ] && [ "$2" = "list" ]; then
  printf '[{"status":"completed"}]\\n'
elif [ "$1" = "workflow" ] && [ "$2" = "run" ]; then
  printf 'dispatched\\n' > "${marker}"
  printf 'https://github.com/luisiacc/terno/actions/runs/99\\n'
else
  printf 'unexpected gh call: %s\\n' "$*" >&2
  exit 1
fi
`,
      );
      chmodSync(join(bin, "gh"), 0o755);
      // restrict PATH to the stub directory and isolate HOME/env so real `gh` or credentials can never be reached
      const runCli = (eventName: string) =>
        spawnSync(process.execPath, [join(__dirname, "../scripts/release-ci.mjs"), "nightly"], {
          encoding: "utf8",
          env: { PATH: bin, HOME: dir, GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: eventName },
        });
      const sched = runCli("schedule");
      expect(sched.status).toBe(0);
      expect(sched.stdout).toContain("less than 12 hours old");
      expect(() => readFileSync(marker)).toThrow();

      const manual = runCli("workflow_dispatch");
      expect(manual.status).toBe(0);
      expect(manual.stdout).toContain("✓ building 0.1.6-nightly.");
      expect(readFileSync(marker, "utf8").trim()).toBe("dispatched");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("plan 257: a nightly by hand (pnpm release:nightly)", () => {
  const gh = (o: { signedIn?: boolean; tip?: string } = {}) => (args: string[]) => {
    if (args[0] === "auth") return { status: o.signedIn === false ? 1 : 0, stdout: "" };
    if (args[1] === "repos/luisiacc/terno/commits/main") return { status: 0, stdout: `${o.tip ?? sha}\n` };
    return { status: 1, stdout: "" };
  };

  it("is ready when gh is signed in and a clean tree is GitHub's main tip", () => {
    expect(localNightlyProblems({ head: sha, dirty: "" }, gh())).toEqual([]);
  });

  it("says what to do when it isn't: sign in, commit, or push (GitHub builds main's tip, not this checkout)", () => {
    expect(localNightlyProblems({ head: sha, dirty: "" }, gh({ signedIn: false }))).toEqual([expect.stringContaining("gh auth login")]);
    expect(localNightlyProblems({ head: sha, dirty: " M apps/desktop/src/main.ts" }, gh())).toEqual([expect.stringContaining("commit and push them first")]);
    expect(localNightlyProblems({ head: sha, dirty: "" }, gh({ tip: later }))).toEqual([expect.stringContaining("push your commits")]);
  });

  it("a failed read of main says so, never \"push your commits\" (Codex review)", () => {
    const down = (args: string[]) => (args[0] === "auth" ? { status: 0, stdout: "" } : { status: 1, stdout: "", stderr: "HTTP 403: rate limit" });
    expect(() => localNightlyProblems({ head: sha, dirty: "" }, down)).toThrow(/couldn't read main's tip from GitHub: HTTP 403/);
  });

  it("stops when main moved after the checks: it would build a commit this checkout doesn't have (Codex review)", () => {
    const g = fakeGh({ main: later, releases: [rel("v0.1.5")], runs: ["completed"] });
    let dispatched = false;
    expect(() => startNightly({ run: g.run, now: night, start: () => ((dispatched = true), null), expect: sha })).toThrow(/main moved to fedcba9876 while this started/);
    expect(dispatched).toBe(false);
    expect(startNightly({ run: g.run, now: night, start: () => null, expect: later }).build).toBe(true);
  });

  it("a run whose commit moved tells a nightly to start again as a nightly, not as a stable release (Codex review)", () => {
    for (const j of JOBS) expect(step("The commit is main's tip", j)).toContain("pnpm release:nightly for a nightly");
  });

  it("is a script at the root and in the desktop package, running the scheduler's own entry", () => {
    const scripts = (p: string) => JSON.parse(readFileSync(join(__dirname, p), "utf8")).scripts;
    expect(scripts("../../../package.json")["release:nightly"]).toBe("node apps/desktop/scripts/release-ci.mjs nightly");
    expect(scripts("../package.json")["release:nightly"]).toBe("node scripts/release-ci.mjs nightly");
  });
});

describe("plan 257: publishing and pruning", () => {
  it("publishes a nightly as a prerelease that is never Latest", () => {
    const g = fakeGh({});
    publishNightly("0.1.6-nightly.202611250817", g.run);
    expect(g.calls[0]).toEqual(["release", "edit", "v0.1.6-nightly.202611250817", "--repo", "luisiacc/terno", "--draft=false", "--prerelease", "--latest=false"]);
  });

  it("a failed edit is read back: published counts, a draft left behind is deleted and the run fails (Codex)", () => {
    const published = fakeGh({ edit: { status: 1, stderr: "timeout" }, view: { status: 0, stdout: "false\ttrue\n" } });
    expect(() => publishNightly("0.1.6-nightly.1", published.run)).not.toThrow();
    expect(published.calls.some((a) => a[1] === "delete")).toBe(false);
    // deleteFailedDraft reads isDraft itself: the view answers "true" for it
    let views = 0;
    const draft = fakeGh({ edit: { status: 1, stderr: "HTTP 500" } });
    const run = (args: string[]) => (args[1] === "view" ? (views++ === 0 ? { status: 0, stdout: "true\tfalse\n" } : { status: 0, stdout: "true\n" }) : draft.run(args));
    expect(() => publishNightly("0.1.6-nightly.1", run)).toThrow(/couldn't publish v0\.1\.6-nightly\.1: HTTP 500 \(its draft was removed/);
    expect(draft.calls.some((a) => a[1] === "delete" && a[2] === "v0.1.6-nightly.1")).toBe(true);
  });

  it("the draft job takes only the number the scheduler would give now (Codex review)", () => {
    const g = fakeGh({ releases: [rel("v0.1.5"), rel("v0.1.6-nightly.202611250817")] });
    expect(() => assertNightlyVersion("0.1.6-nightly.202611260817", "0.1.5", g.run)).not.toThrow();
    // not above the newest: the updater takes the feed's first nightly, so order must match
    expect(() => assertNightlyVersion("0.1.6-nightly.202611240817", "0.1.5", g.run)).toThrow(/doesn't sort above the published 0\.1\.6-nightly\.202611250817/);
    expect(() => assertNightlyVersion("0.1.6-nightly.202611250817", "0.1.5", g.run)).toThrow(/doesn't sort above/);
    // a hand-typed number far ahead would have raised every later nightly's base
    expect(() => assertNightlyVersion("1.4.0-nightly.1", "0.1.5", g.run)).toThrow(/a nightly of this commit is 0\.1\.6-nightly\.N/);
    // a stable release went into review while this nightly built: its number is taken
    const review = fakeGh({ releases: [rel("v0.1.5"), rel("v0.1.6", { draft: true })] });
    expect(() => assertNightlyVersion("0.1.6-nightly.202611260817", "0.1.6", review.run)).toThrow(/is 0\.1\.7-nightly\.N/);
  });

  it("keeps the newest nightlies and never touches a stable release, a stable draft or a nightly-looking full release", () => {
    const nightlies = Array.from({ length: KEEP_NIGHTLIES + 3 }, (_, i) => rel(`v0.1.6-nightly.202611${String(i + 1).padStart(2, "0")}0817`));
    const others = [rel("v0.1.5"), rel("v0.1.6", { draft: true }), rel("v0.1.4-nightly.9", { prerelease: false }), rel("v0.1.4-beta.1")];
    // the API's order isn't the version order
    const pruned = nightliesToPrune([...others, ...nightlies.slice().reverse()]);
    expect(pruned).toEqual(["v0.1.6-nightly.202611030817", "v0.1.6-nightly.202611020817", "v0.1.6-nightly.202611010817"]);
    expect(nightliesToPrune(nightlies.slice(0, KEEP_NIGHTLIES))).toEqual([]);
  });

  it("removes a nightly draft a cancelled run left below the newest nightly, never one above it (Codex review)", () => {
    const releases = [rel("v0.1.6-nightly.202611250817"), rel("v0.1.6-nightly.202611240817", { draft: true }), rel("v0.1.6-nightly.202611260817", { draft: true })];
    expect(nightliesToPrune(releases)).toEqual(["v0.1.6-nightly.202611240817"]);
    expect(nightliesToPrune([rel("v0.1.6-nightly.1", { draft: true })])).toEqual([]);
  });

  it("prunes with the tags, across every page of releases, and reports what it couldn't delete", () => {
    const nightlies = Array.from({ length: KEEP_NIGHTLIES + 2 }, (_, i) => rel(`v0.1.6-nightly.${100 + i}`));
    const g = fakeGh({ releases: nightlies, delete: (tag) => (tag === "v0.1.6-nightly.100" ? { status: 1 } : { status: 0 }) });
    expect(pruneNightlies(g.run)).toEqual(["v0.1.6-nightly.100"]);
    expect(g.calls[0]).toEqual(["api", "--paginate", "repos/luisiacc/terno/releases?per_page=100", "--jq", ".[] | {tag: .tag_name, prerelease, draft, publishedAt: .published_at}"]);
    expect(g.calls.filter((a) => a[1] === "delete")).toEqual(["v0.1.6-nightly.101", "v0.1.6-nightly.100"].map((t) => ["release", "delete", t, "--repo", "luisiacc/terno", "--cleanup-tag", "--yes"]));
  });
});

describe("plan 257: the nightly workflow", () => {
  const nightly = readFileSync(join(__dirname, "../../../.github/workflows/nightly.yml"), "utf8");

  it("runs on a schedule or by hand, never for a push or a pull request", () => {
    const on = nightly.slice(nightly.indexOf("\non:"), nightly.indexOf("\npermissions:"));
    expect(on).toMatch(/schedule:\n\s+(#.*\n\s+)?- cron: "17 8 \* \* \*"/);
    expect(on).toContain("workflow_dispatch:");
    expect(on).not.toMatch(/pull_request|push:|workflow_run|issue|release:/);
  });

  it("plan 553: schedules the two daily crons (08:17 and 12:17 UTC), at least 2 hours and less than 12 hours apart", () => {
    const on = nightly.slice(nightly.indexOf("\non:"), nightly.indexOf("\npermissions:"));
    const exprs = [...on.matchAll(/^\s*-\s*cron:\s*"([^"]+)"/gm)].map(([, expr]) => expr!);
    expect(exprs).toEqual(["17 8 * * *", "17 12 * * *"]);
    const crons = exprs.map((expr) => {
      const [min, hour] = expr.split(/\s+/).map(Number);
      return { min: min!, hour: hour!, totalMin: hour! * 60 + min! };
    });
    const [first, second] = crons.sort((a, b) => a.totalMin - b.totalMin);
    expect(first!.min).not.toBe(0);
    expect(second!.min).not.toBe(0);
    const gapMin = second!.totalMin - first!.totalMin;
    expect(gapMin).toBeGreaterThanOrEqual(2 * 60);
    expect(gapMin).toBeLessThan(12 * 60);
  });

  it("holds no secret and no environment: it reads GitHub and dispatches, from main only", () => {
    expect(nightly).not.toContain("secrets.");
    expect(nightly).not.toContain("environment:");
    expect(nightly).toMatch(/\npermissions: \{\}\n/);
    expect(nightly).toMatch(/permissions:\n {6}contents: read[^\n]*\n {6}actions: write[^\n]*\n {4}steps:/);
    expect(nightly).toContain("if: github.ref == 'refs/heads/main'");
    expect(nightly).toContain("persist-credentials: false");
    expect(nightly).toMatch(/GH_TOKEN: \$\{\{ github\.token \}\}\n {8}run: node apps\/desktop\/scripts\/release-ci\.mjs nightly\n/);
  });

  it("release.yml stops any run not on main before it does anything (Codex)", () => {
    for (const j of JOBS) expect(step("The commit is main's tip", j)).toContain('[ "$GITHUB_REF" = refs/heads/main ]');
  });
});

describe("plan 368: Microsoft Store releases", () => {
  const sha = "a".repeat(40);
  const store = readFileSync(join(__dirname, "../../../.github/workflows/store.yml"), "utf8");
  const answers = (o: { release?: object | null; commit?: string | null; compare?: string | null }) => {
    const calls: string[][] = [];
    const run = (args: string[]) => {
      calls.push(args);
      if (args[1]?.startsWith("repos/luisiacc/terno/releases/tags/")) return o.release === null ? { status: 1, stdout: "", stderr: "Not Found" } : { status: 0, stdout: JSON.stringify(o.release ?? { tag_name: "v1.2.3", draft: false, prerelease: false }), stderr: "" };
      if (args[1]?.startsWith("repos/luisiacc/terno/commits/")) return o.commit === null ? { status: 1, stdout: "", stderr: "" } : { status: 0, stdout: `${o.commit ?? sha}\n`, stderr: "" };
      if (args[1] === `repos/luisiacc/terno/compare/main...${o.commit ?? sha}`) return o.compare === null ? { status: 1, stdout: "", stderr: "" } : { status: 0, stdout: `${o.compare ?? "behind"}\n`, stderr: "" };
      return { status: 1, stdout: "", stderr: "unexpected" };
    };
    return { run, calls };
  };

  it("takes a stable version, with or without its v; never a nightly", () => {
    expect(storeVersionArg("v1.2.3")).toBe("1.2.3");
    expect(storeVersionArg("1.2.3")).toBe("1.2.3");
    for (const v of ["v1.2.3-nightly.202612090817", "1.2", "", undefined, "v1.2.3; rm -rf"]) expect(storeVersionArg(v), String(v)).toBeNull();
  });

  it("only a published stable release goes to the Store: never a draft, a prerelease, or one that doesn't exist", () => {
    expect(storeReleaseProblems({ tag_name: "v1.2.3", draft: false, prerelease: false }, "1.2.3")).toEqual([]);
    expect(storeReleaseProblems(null, "1.2.3")[0]).toMatch(/no release v1\.2\.3/);
    expect(storeReleaseProblems({ tag_name: "v1.2.3", draft: true, prerelease: false }, "1.2.3")[0]).toMatch(/still a draft/);
    expect(storeReleaseProblems({ tag_name: "v1.2.3", draft: false, prerelease: true }, "1.2.3")[0]).toMatch(/prerelease/);
  });

  it("main's scripts resolve the published release's commit; an unpublished, prerelease or unreadable tag has none (Codex code review #2)", () => {
    expect(resolveStoreRelease("1.2.3", answers({}).run)).toEqual({ sha, problems: [] });
    expect(resolveStoreRelease("1.2.3", answers({ release: { tag_name: "v1.2.3", draft: true, prerelease: false } }).run).sha).toBeNull();
    expect(resolveStoreRelease("1.2.3", answers({ release: null }).run).sha).toBeNull();
    expect(resolveStoreRelease("1.2.3", answers({ commit: null }).run).problems[0]).toMatch(/couldn't read/);
    expect(resolveStoreRelease("1.2.3", answers({ commit: "not-a-sha" }).run).sha).toBeNull();
    expect(resolveStoreRelease("1.2.3-nightly.1", answers({}).run).problems[0]).toMatch(/isn't a stable version/);
  });

  it("builds only a tag whose commit main has: never one pushed beside it (Codex plan 374 review #1)", () => {
    expect(resolveStoreRelease("1.2.3", answers({ compare: "identical" }).run).sha).toBe(sha);
    for (const compare of ["ahead", "diverged", null]) expect(resolveStoreRelease("1.2.3", answers({ compare }).run).problems, String(compare)).toEqual([`v1.2.3's commit ${sha.slice(0, 10)} isn't on main: only a release cut from main goes to the Store`]);
  });

  it("a Store build refuses a checkout with changed or untracked files (Codex code review #5)", () => {
    expect(storeTreeProblems("")).toEqual([]);
    expect(storeTreeProblems(" M apps/desktop/src/app.ts\n?? apps/desktop/native/extra.c\n")[0]).toMatch(/apps\/desktop\/src\/app\.ts, apps\/desktop\/native\/extra\.c/);
  });

  it("starts store.yml from main with the version, and its build needs no signing secret", () => {
    expect(storeDispatchArgs("1.2.3")).toEqual(["workflow", "run", "store.yml", "--repo", "luisiacc/terno", "--ref", "main", "-f", "version=1.2.3", "-f", "submit=false"]);
    expect(storeDispatchArgs("1.2.3", { submit: true }).slice(-2)).toEqual(["-f", "submit=true"]);
    expect(PHASE_SECRETS["build-store"]).toEqual(["TERNO_GOOGLE_DESKTOP_ID", "TERNO_GOOGLE_DESKTOP_SECRET", "TERNO_MICROSOFT_CLIENT_ID"]);
    expect(preflight({ RELEASE_SHA: sha }, "build-store")).toHaveLength(3);
  });

  it("store.yml: started by hand only, from main, checks the release before any secret, keeps the packages, writes nothing", () => {
    const on = store.slice(store.indexOf("\non:"), store.indexOf("\npermissions:"));
    expect(on).toContain("workflow_dispatch:");
    expect(on).not.toMatch(/pull_request|push:|workflow_run|schedule|release:/);
    expect(store).toMatch(/\npermissions: \{\}\n/);
    expect(store).toMatch(/permissions:\n {6}contents: read\n/);
    expect(store).toContain("environment: release");
    expect(store).toContain('[ "$GITHUB_REF" = refs/heads/main ]');
    // main's checkout decides, then the release's SHA is checked out and read as data before its code runs
    const resolve = store.indexOf("release-ci.mjs store-resolve");
    const release = store.indexOf("ref: ${{ env.RELEASE_SHA }}");
    expect(resolve).toBeGreaterThan(0);
    expect(store.lastIndexOf("uses: actions/checkout", resolve)).toBeLessThan(resolve);
    expect(store.slice(store.lastIndexOf("uses: actions/checkout", resolve), resolve)).not.toContain("ref:");
    expect(resolve).toBeLessThan(release);
    expect(release).toBeLessThan(store.indexOf('[ "$(git rev-parse HEAD)" = "$RELEASE_SHA" ]'));
    expect(store.indexOf('[ "$(git rev-parse HEAD)" = "$RELEASE_SHA" ]')).toBeLessThan(store.indexOf("release-ci.mjs check build-store"));
    expect(store.indexOf("release-ci.mjs check build-store")).toBeLessThan(store.indexOf("pnpm install"));
    expect(store).toContain("release.mjs build-store");
    expect(store).toContain("name: store-packages");
    expect(store).not.toMatch(/contents: write|AZURE_|MAC_CERT/);
    // the inputs reach a shell only through the environment
    expect(store.split("\n").filter((l) => l.includes("${{ inputs")).map((l) => l.trim())).toEqual([
      "group: store-${{ inputs.version }}-${{ inputs.submit && 'submit' || 'build' }}",
      "STORE_VERSION: ${{ inputs.version }}",
      "STORE_VERSION: ${{ inputs.version }}",
      "STORE_VERSION: ${{ inputs.version }}",
    ]);
  });

  it("plan 374: `submit` sends the packages to Partner Center in a job of its own, on main's code, the only one with the Store's key", () => {
    expect(store).toMatch(/ {6}submit:\n {8}description: [^\n]+\n {8}type: boolean\n {8}default: false\n/);
    const [build, submit] = [store.slice(0, store.indexOf("\n  submit:\n")), store.slice(store.indexOf("\n  submit:\n"))];
    expect(build).not.toContain("STORE_TENANT_ID");
    expect(submit).toContain("needs: [find, store]\n");
    // the release run's packages, or this run's when it built them; never after a failed or cancelled build
    expect(submit).toContain("!cancelled() && inputs.submit && github.ref == 'refs/heads/main' && needs.find.result == 'success' &&");
    expect(submit).toContain("(needs.store.result == 'success' || needs.store.result == 'skipped')");
    expect(submit).toContain("run-id: ${{ needs.find.outputs.run || github.run_id }}");
    expect(submit).toMatch(/permissions:\n {6}contents: read\n/);
    expect(submit).toContain("environment: release");
    expect(submit).toContain('[ "$GITHUB_REF" = refs/heads/main ]');
    // main's checkout, never the release's: no ref, and nothing but this script runs
    const checkout = submit.slice(submit.indexOf("uses: actions/checkout"), submit.indexOf("uses: actions/download-artifact"));
    expect(checkout).not.toContain("ref:");
    expect(submit).not.toMatch(/pnpm|npm |release\.mjs/);
    expect(submit).toContain("path: ${{ runner.temp }}/store-packages");
    // the key reaches one step's environment only
    const secrets = submit.split("\n").filter((l) => l.includes("secrets.")).map((l) => l.trim());
    expect(secrets).toEqual(["STORE_TENANT_ID: ${{ secrets.STORE_TENANT_ID }}", "STORE_CLIENT_ID: ${{ secrets.STORE_CLIENT_ID }}", "STORE_CLIENT_SECRET: ${{ secrets.STORE_CLIENT_SECRET }}"]);
    expect(submit.slice(submit.indexOf("STORE_CLIENT_SECRET:"))).toContain('run: node apps/desktop/scripts/store-submit.mjs "$STORE_VERSION" "$RUNNER_TEMP/store-packages"');
  });

  it("plan 374: publishing finds the release run's packages (main's code, no secret) and builds only when none is kept or no submission is asked", () => {
    const find = store.slice(store.indexOf("\n  find:\n"), store.indexOf("\n  store:\n"));
    expect(find).not.toMatch(/secrets\.|environment:|contents: write/);
    expect(find).toMatch(/permissions:\n {6}contents: read\n {6}actions: read\n/);
    expect(find.slice(find.indexOf("uses: actions/checkout"), find.indexOf("release-ci.mjs store-find"))).not.toContain("ref:");
    // the run id reaches the outputs only as digits
    expect(find).toContain('[[ -z "$run" || "$run" =~ ^[0-9]+$ ]]');
    const build = store.slice(store.indexOf("\n  store:\n"), store.indexOf("\n  submit:\n"));
    expect(build).toContain("needs: find\n");
    expect(build).toContain("if: ${{ needs.find.outputs.run == '' || !inputs.submit }}");
  });

  it("finds the newest successful release run of the commit that still keeps the Store's packages; a nightly's run has none", () => {
    const answer = (runs: string, artifacts: Record<string, string>, status = 0) => (args: string[]) => {
      if (args[1]?.startsWith("repos/luisiacc/terno/actions/workflows/release.yml/runs?")) {
        expect(args[1]).toBe(`repos/luisiacc/terno/actions/workflows/release.yml/runs?head_sha=${sha}&branch=main&event=workflow_dispatch&status=success&per_page=10`);
        return { status, stdout: runs, stderr: "" };
      }
      const id = /actions\/runs\/(\d+)\/artifacts\?name=store-packages$/.exec(args[1] ?? "")?.[1];
      return id ? { status: 0, stdout: artifacts[id] ?? "", stderr: "" } : { status: 1, stdout: "", stderr: "" };
    };
    expect(storePackagesRun(sha, answer("30\n20\n", { "20": "555\n" }))).toBe("20");
    expect(storePackagesRun(sha, answer("30\n", {}))).toBeNull();
    expect(storePackagesRun(sha, answer("", {}, 1))).toBeNull();
    expect(storePackagesRun(sha, answer("1; rm -rf\n", { "1": "5" }))).toBeNull();
  });

  it("`pnpm release:store` builds only, unless --submit; anything else is refused", () => {
    expect(storeCommandArgs(["v1.2.3"])).toEqual({ version: "1.2.3", submit: false });
    expect(storeCommandArgs(["v1.2.3", "--submit"])).toEqual({ version: "1.2.3", submit: true });
    expect(storeCommandArgs(["--submit", "1.2.3"])).toEqual({ version: "1.2.3", submit: true });
    for (const args of [[], ["v1.2.3", "--no-submit"], ["v1.2.3", "v1.2.4"], ["--submit"]]) expect(storeCommandArgs(args), args.join(" ")).toBeNull();
  });

  it("publishing a stable release starts store.yml on main; a draft, a prerelease or another tag doesn't", () => {
    const relay = readFileSync(join(__dirname, "../../../.github/workflows/store-on-release.yml"), "utf8");
    const on = relay.slice(relay.indexOf("\non:"), relay.indexOf("\npermissions:"));
    expect(on).toContain("release:\n    types: [published]");
    expect(on).not.toMatch(/pull_request|push:|workflow_run|schedule|workflow_dispatch/);
    expect(relay).toMatch(/\npermissions: \{\}\n/);
    // it can only start a workflow: no checkout, no code, no secret
    expect(relay).toMatch(/permissions:\n {6}actions: write\n/);
    expect(relay).not.toMatch(/actions\/checkout|secrets\.|contents: write|environment:/);
    expect(relay).toContain("if: ${{ !github.event.release.prerelease && !github.event.release.draft }}");
    // the tag reaches the shell only through the environment, and only an x.y.z tag starts anything
    expect(relay.split("\n").filter((l) => l.includes("github.event")).map((l) => l.trim())).toEqual([
      "if: ${{ !github.event.release.prerelease && !github.event.release.draft }}",
      "TAG: ${{ github.event.release.tag_name }}",
    ]);
    const check = relay.indexOf('[[ ! "$TAG" =~ ^v[0-9]+\\.[0-9]+\\.[0-9]+$ ]]');
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(relay.indexOf("gh workflow run store.yml"));
    // and asks for the submission too (plan 374)
    expect(relay).toContain('gh workflow run store.yml --repo "$GITHUB_REPOSITORY" --ref main -f version="${TAG#v}" -f submit=true');
  });

  it("is a script at the root and in the desktop package", () => {
    const scripts = (p: string) => JSON.parse(readFileSync(join(__dirname, p), "utf8")).scripts;
    expect(scripts("../../../package.json")["release:store"]).toBe("node apps/desktop/scripts/release-ci.mjs store");
    expect(scripts("../package.json")["dist:win:store"]).toBe("node scripts/package-win-store.mjs");
  });
});
