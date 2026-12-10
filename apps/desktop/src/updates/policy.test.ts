import { describe, expect, it } from "vitest";
import { applyTestBuild } from "../test-build";
import {
  bundleOf,
  Grants,
  inboundHeaders,
  outboundHeaders,
  installOutcome,
  mayDownload,
  parsePending,
  feedMinimum,
  parsePrefs,
  resolveFeed,
  signedFromCodesign,
  unsupportedReason,
  updateRequestAllowed,
  offerFor,
  offerForWindows,
  exeForArch,
  parseDn,
  publisherNames,
  signatureAccepted,
  zipForArch,
  type LocationProbe,
} from "./policy";

describe("updates: the network policy (setting × grants; local mode doesn't stop updates, plan 97)", () => {
  it.each([
    // mode, trigger → download
    ["auto", "auto", true],
    ["manual", "auto", false],
    ["auto", "manual", true],
    ["manual", "manual", true],
  ] as const)("%s updates, %s trigger → download %s", (mode, trigger, download) => {
    expect(mayDownload({ mode, trigger })).toBe(download);
  });

  it("grants: the session is open only while one is; releasing twice is harmless", () => {
    const g = new Grants();
    expect(g.active).toBe(false);
    const auto = g.grant("auto");
    const manual = g.grant("manual");
    expect(g.active).toBe(true);
    g.release(auto);
    expect(g.active).toBe(true);
    g.release(manual);
    expect(g.active).toBe(false);
    g.release(auto);
    expect(g.active).toBe(false);
  });
});

describe("updates: where requests may go", () => {
  it.each([
    ["https://github.com/luisiacc/terno/releases.atom", true],
    ["https://github.com/luisiacc/terno/releases/download/v0.2.0/latest-mac.yml", true],
    ["https://objects.githubusercontent.com/github-production-release-asset/1/2?X-Amz=1", true],
    ["https://release-assets.githubusercontent.com/github-production-release-asset/1/2", true],
    ["https://api.github.com/repos/luisiacc/terno/releases", true],
    ["http://github.com/luisiacc/terno/releases.atom", false],
    ["https://github.com:8443/x", false],
    ["https://user:token@github.com/x", false],
    ["https://evil.example/latest-mac.yml", false],
    ["https://github.com.evil.example/x", false],
    ["https://raw.githubusercontent.com/x", false],
    ["http://127.0.0.1:8765/latest-mac.yml", false],
    ["not a url", false],
  ])("%s → %s", (url, allowed) => {
    expect(updateRequestAllowed(url, null)).toBe(allowed);
  });

  it("no identifier or credential goes out (electron-updater's x-user-staging-id included), and no cookie comes back", () => {
    // what electron-updater actually sends on a check (computeFinalHeaders + getUpdateInfoAndProvider)
    const sent = { accept: "*/*", "User-Agent": "electron-builder", "x-user-staging-id": "6f1c1b2e-0000-4000-8000-000000000000", Cookie: "a=b", Authorization: "token x", "Proxy-Authorization": "Basic y" };
    expect(outboundHeaders(sent)).toEqual({ accept: "*/*", "User-Agent": "electron-builder" });
    expect(inboundHeaders({ "Set-Cookie": ["a=b"], "set-cookie2": ["c"], "Content-Type": ["text/yaml"] })).toEqual({ "Content-Type": ["text/yaml"] });
  });

  it("a test build reaches its own feed's origin, and only that", () => {
    const feed = "http://127.0.0.1:8765/feed/";
    expect(updateRequestAllowed("http://127.0.0.1:8765/feed/Terno-0.1.1-arm64-mac.zip", feed)).toBe(true);
    expect(updateRequestAllowed("http://127.0.0.1:8766/x", feed)).toBe(false);
    expect(updateRequestAllowed("http://localhost:8765/x", feed)).toBe(false);
  });
});

describe("updates: which copies can update themselves", () => {
  const ok: LocationProbe = { packaged: true, platform: "darwin", signed: true, translated: false, bundlePath: "/Applications/Terno.app", volumeReadOnly: false, parentWritable: true };
  it.each([
    ["a signed copy in Applications", ok, null],
    ["a dev build", { ...ok, packaged: false }, "dev"],
    ["an ad-hoc signed build", { ...ok, signed: false }, "unsigned"],
    ["App Translocation (opened from Downloads with the quarantine bit)", { ...ok, bundlePath: "/private/var/folders/ab/T/AppTranslocation/1234/d/Terno.app" }, "translocated"],
    ["the DMG", { ...ok, bundlePath: "/Volumes/Terno/Terno.app", volumeReadOnly: true }, "dmg"],
    ["another read-only volume", { ...ok, bundlePath: "/Users/me/ro/Terno.app", volumeReadOnly: true }, "read-only"],
    ["a folder it can't write", { ...ok, parentWritable: false }, "not-writable"],
    ["under Rosetta", { ...ok, translated: true }, "translated"],
    ["a writable external disk is fine", { ...ok, bundlePath: "/Volumes/Work/Apps/Terno.app" }, null],
    ["signature unknown (codesign failed) doesn't block", { ...ok, signed: null }, null],
    ["plan 189: a Linux package (deb or rpm) never updates itself", { ...ok, platform: "linux" }, "linux"],
    ["plan 189: an unpackaged Linux run is still a dev build", { ...ok, platform: "linux", packaged: false }, "dev"],
  ] as const)("%s", (_name, probe, reason) => {
    expect(unsupportedReason(probe as LocationProbe)).toBe(reason);
  });

  it("finds the bundle from the executable, and reads codesign", () => {
    expect(bundleOf("/Applications/Terno.app/Contents/MacOS/Terno")).toBe("/Applications/Terno.app");
    expect(bundleOf("/usr/local/bin/electron")).toBeNull();
    expect(signedFromCodesign("Executable=/A/Terno.app/Contents/MacOS/Terno\nSignature=adhoc\nTeamIdentifier=not set")).toBe(false);
    expect(signedFromCodesign("Authority=Apple Development: x (DA229N496G)\nTeamIdentifier=75G23QY623")).toBe(true);
    expect(signedFromCodesign("code object is not signed at all")).toBeNull();
  });
});

describe("updates: the feed, prefs and the install record", () => {
  it("a release (no baked test config) ignores the environment: GitHub's feed, the user's own profile", async () => {
    const before = { ...process.env };
    process.env.TERNO_TEST = "1";
    process.env.TERNO_UPDATE_FEED = "http://127.0.0.1:1/evil/";
    try {
      const { TEST_BUILD, applyTestBuild } = await import("../test-build");
      expect(TEST_BUILD).toBeUndefined();
      expect(resolveFeed(TEST_BUILD)).toEqual({ provider: "github", owner: "luisiacc", repo: "terno" });
      const env: NodeJS.ProcessEnv = { TERNO_USER_DATA: "/tmp/mine" };
      applyTestBuild(env);
      expect(env).toEqual({ TERNO_USER_DATA: "/tmp/mine" });
    } finally {
      process.env = before;
    }
  });

  it("a test build's baked feed and profile win over whatever the environment says", () => {
    const baked = { feed: "http://127.0.0.1:8765/", userData: "/tmp/t/profile", appData: "/tmp/t/appdata", appName: "TernoUpdateTest" };
    expect(resolveFeed(baked)).toEqual({ provider: "generic", url: "http://127.0.0.1:8765/" });
    const env: NodeJS.ProcessEnv = { TERNO_USER_DATA: "/tmp/mine" };
    applyTestBuild(env, baked);
    expect(env).toEqual({ TERNO_USER_DATA: "/tmp/t/profile", TERNO_TEST_APP_DATA: "/tmp/t/appdata", TERNO_TEST_APP_NAME: "TernoUpdateTest" });
  });

  it("prefs default to automatic and stable, and anything malformed falls back", () => {
    expect(parsePrefs(undefined)).toEqual({ mode: "auto", channel: "stable", checkedAt: null, requiredMinimum: null });
    expect(parsePrefs({ mode: "manual", channel: "nightly", checkedAt: 5, requiredMinimum: "0.3.0" })).toEqual({ mode: "manual", channel: "nightly", checkedAt: 5, requiredMinimum: "0.3.0" });
    expect(parsePrefs({ mode: "x", channel: 1, checkedAt: "now", requiredMinimum: "latest" })).toEqual({ mode: "auto", channel: "stable", checkedAt: null, requiredMinimum: null });
  });

  it("a feed's minimum counts only when a published version meets it (plan 95)", () => {
    expect(feedMinimum("0.3.0", "0.3.0", "0.2.0")).toBe("0.3.0");
    expect(feedMinimum("0.3.0", "0.4.0", "0.2.0")).toBe("0.3.0");
    expect(feedMinimum("0.3.0", "0.2.5", "0.2.0")).toBeNull();
    expect(feedMinimum("0.3.0", null, "0.2.0")).toBeNull();
    expect(feedMinimum("0.2.0", "0.3.0", "0.2.0")).toBeNull();
    expect(feedMinimum(3, "0.3.0", "0.2.0")).toBeNull();
  });

  it("the install record: applied when the target runs, not applied when the old one still does, silent otherwise", () => {
    const p = parsePending({ from: "0.1.0", to: "0.2.0", txId: "abc", at: 1 })!;
    expect(installOutcome(p, "0.2.0")).toBe("applied");
    expect(installOutcome(p, "0.1.0")).toBe("not-applied");
    expect(installOutcome(p, "0.3.0")).toBeNull();
    expect(parsePending({ from: "0.1.0", to: "../../etc", txId: "a", at: 1 })).toBeNull();
    expect(parsePending("junk")).toBeNull();
  });
});

describe("updates: each Mac's own zip (plan 359)", () => {
  const arm = { url: "Terno-1.2.0-arm64-mac.zip", size: 120 };
  const intel = { url: "Terno-1.2.0-x64-mac.zip", size: 130 };
  const blockmap = { url: "Terno-1.2.0-x64-mac.zip.blockmap", size: 1 };

  it("takes the architecture's zip whichever comes first, so the size offered is the download's", () => {
    for (const files of [[arm, intel], [intel, arm], [blockmap, intel, arm]]) {
      expect(zipForArch(files, true)).toBe(arm);
      expect(zipForArch(files, false)).toBe(intel);
    }
  });

  it("as electron-updater does: an Intel Mac never takes an arm64 zip; an Apple silicon Mac takes the other when it's alone", () => {
    expect(zipForArch([arm], false)).toBeNull();
    expect(zipForArch([intel], true)).toBe(intel);
    expect(zipForArch(undefined, true)).toBeNull();
  });

  it("offers an update with this Mac's zip's size, and never one it can't install: no download, nothing required", () => {
    const feed = { version: "1.2.0", releaseDate: "2026-12-07", files: [intel, arm], minimumVersion: "1.2.0" };
    expect(offerFor(feed, true, true)).toEqual({ update: { version: "1.2.0", releaseNotes: null, releaseDate: "2026-12-07", size: 120 }, minimum: "1.2.0" });
    expect(offerFor(feed, true, false).update?.size).toBe(130);
    // an Apple-silicon-only release, checked from an Intel Mac
    expect(offerFor({ ...feed, files: [arm] }, true, false)).toEqual({ update: null, minimum: null });
    // nothing new: the feed's minimum still reads (plan 95), and no feed at all is nothing
    expect(offerFor(feed, false, false)).toEqual({ update: null, minimum: "1.2.0" });
    expect(offerFor(null, false, true)).toEqual({ update: null, minimum: null });
  });
});

describe("plan 365: Windows updates", () => {
  const win: LocationProbe = { packaged: true, platform: "win32", signed: true, translated: false, bundlePath: "", volumeReadOnly: false, parentWritable: true };

  it("a packaged signed copy updates itself, an unsigned one says so, an unpackaged run is a dev build", () => {
    expect(unsupportedReason(win)).toBeNull();
    expect(unsupportedReason({ ...win, signed: false })).toBe("unsigned");
    expect(unsupportedReason({ ...win, packaged: false })).toBe("dev");
    // not knowing (null) never blocks, as on the Mac
    expect(unsupportedReason({ ...win, signed: null })).toBeNull();
  });

  it("plan 368: the Store's copy never updates itself, signed or not; the Store flag means nothing off Windows", () => {
    expect(unsupportedReason({ ...win, store: true })).toBe("store");
    expect(unsupportedReason({ ...win, store: true, signed: false })).toBe("store");
    expect(unsupportedReason({ ...win, store: false })).toBeNull();
    expect(unsupportedReason({ ...win, platform: "darwin", bundlePath: "/Applications/Terno.app", store: true })).toBeNull();
  });

  it("the Mac's and Linux's reasons are unchanged", () => {
    const mac: LocationProbe = { ...win, platform: "darwin", bundlePath: "/Applications/Terno.app" };
    expect(unsupportedReason(mac)).toBeNull();
    expect(unsupportedReason({ ...mac, signed: false })).toBe("unsigned");
    expect(unsupportedReason({ ...mac, platform: "linux" })).toBe("linux");
  });

  const x64 = { url: "Terno-1.2.0-win-x64-setup.exe", size: 90 };
  const arm = { url: "Terno-1.2.0-win-arm64-setup.exe", size: 80 };
  const blockmap = { url: "Terno-1.2.0-win-x64-setup.exe.blockmap", size: 1 };

  it("exeForArch takes this architecture's installer whichever comes first, never the other's", () => {
    for (const files of [[x64, arm], [arm, x64], [blockmap, arm, x64]]) {
      expect(exeForArch(files, "arm64")).toBe(arm);
      expect(exeForArch(files, "x64")).toBe(x64);
    }
    expect(exeForArch([x64], "arm64")).toBeNull();
    expect(exeForArch([arm], "x64")).toBeNull();
    expect(exeForArch(undefined, "x64")).toBeNull();
    // a blockmap isn't an installer
    expect(exeForArch([blockmap], "x64")).toBeNull();
  });

  it("offerForWindows offers this installer's size; a feed without it offers nothing and requires nothing", () => {
    const feed = { version: "1.2.0", releaseDate: "2026-12-09", files: [x64, arm], minimumVersion: "1.2.0" };
    expect(offerForWindows(feed, true, "arm64")).toEqual({ update: { version: "1.2.0", releaseNotes: null, releaseDate: "2026-12-09", size: 80 }, minimum: "1.2.0" });
    expect(offerForWindows(feed, true, "x64").update?.size).toBe(90);
    expect(offerForWindows({ ...feed, files: [x64] }, true, "arm64")).toEqual({ update: null, minimum: null });
    // nothing new: the feed's minimum still reads (plan 95), and no feed at all is nothing
    expect(offerForWindows(feed, false, "x64")).toEqual({ update: null, minimum: "1.2.0" });
    expect(offerForWindows(null, false, "x64")).toEqual({ update: null, minimum: null });
  });

  it("publisherNames reads the block list, the inline form and quotes; none for an unsigned build", () => {
    expect(publisherNames("publisherName:\n  - Luisiacc LLC\n")).toEqual(["Luisiacc LLC"]);
    expect(publisherNames("version: 1.2.0\npublisherName:\n  - Luisiacc LLC\n  - \"Other, Inc\"\nupdaterCacheDirName: terno-updater\n")).toEqual(["Luisiacc LLC", "Other, Inc"]);
    expect(publisherNames("publisherName: Luisiacc LLC\n")).toEqual(["Luisiacc LLC"]);
    expect(publisherNames("publisherName: 'Luisiacc LLC'\n")).toEqual(["Luisiacc LLC"]);
    expect(publisherNames("provider: github\nowner: luisiacc\n")).toEqual([]);
    expect(publisherNames("")).toEqual([]);
    // an empty key never takes the next line as a publisher
    expect(publisherNames("publisherName:\nsha512: abc\n")).toEqual([]);
  });

  describe("signatureAccepted", () => {
    const file = "C:\\Users\\me\\AppData\\Local\\terno-updater\\pending\\Terno-1.2.0-win-x64-setup.exe";
    const answer = (over: Record<string, unknown> = {}) => JSON.stringify({ Status: 0, Path: file, SignerCertificate: { Subject: "CN=Luisiacc LLC, O=Luisiacc LLC, L=Miami, S=Florida, C=US" }, ...over });
    const terno = ["Luisiacc LLC"];

    it("a valid signature by the publisher's CN is accepted", () => {
      expect(signatureAccepted(answer(), file, terno)).toBe(true);
    });

    it("anything else is a refusal: not valid, another signer, nobody named, an unreadable answer", () => {
      expect(signatureAccepted(answer({ Status: 1 }), file, terno)).toBe(false);
      expect(signatureAccepted(answer({ Status: "0" }), file, terno)).toBe(false);
      expect(signatureAccepted(answer({ SignerCertificate: { Subject: "CN=Somebody Else" } }), file, terno)).toBe(false);
      expect(signatureAccepted(answer({ SignerCertificate: null }), file, terno)).toBe(false);
      expect(signatureAccepted(answer(), file, [])).toBe(false);
      expect(signatureAccepted("not json", file, terno)).toBe(false);
      expect(signatureAccepted("", file, terno)).toBe(false);
    });

    it("a bare name is the CN only, not a longer one that merely contains it", () => {
      expect(signatureAccepted(answer({ SignerCertificate: { Subject: "CN=Luisiacc LLC Fake, O=Luisiacc LLC" } }), file, terno)).toBe(false);
      expect(signatureAccepted(answer({ SignerCertificate: { Subject: "O=Luisiacc LLC, CN=Someone" } }), file, terno)).toBe(false);
    });

    it("a full distinguished name compares every part", () => {
      const dn = ["CN=Luisiacc LLC, O=Luisiacc LLC, C=US"];
      expect(signatureAccepted(answer(), file, dn)).toBe(true);
      expect(signatureAccepted(answer({ SignerCertificate: { Subject: "CN=Luisiacc LLC, O=Luisiacc LLC, C=ES" } }), file, dn)).toBe(false);
      expect(signatureAccepted(answer({ SignerCertificate: { Subject: "CN=Luisiacc LLC, C=US" } }), file, dn)).toBe(false);
    });

    it("the signature must be of the file asked about (compared case-insensitively)", () => {
      expect(signatureAccepted(answer({ Path: file.toUpperCase() }), file, terno)).toBe(true);
      expect(signatureAccepted(answer({ Path: "C:\\other\\Terno.exe" }), file, terno)).toBe(false);
    });

    it("any one of several publishers will do", () => {
      expect(signatureAccepted(answer(), file, ["Old Name", "Luisiacc LLC"])).toBe(true);
    });
  });

  it("parseDn reads quoted values with commas, doubled quotes and any case of key; not a name → empty", () => {
    expect([...parseDn('CN="Doe, Inc.", O=Doe, c=US')]).toEqual([["CN", "Doe, Inc."], ["O", "Doe"], ["C", "US"]]);
    expect(parseDn('CN="Say ""hi"""').get("CN")).toBe('Say "hi"');
    expect(parseDn("Luisiacc LLC").size).toBe(0);
    expect(parseDn("").size).toBe(0);
  });
});
