import { describe, expect, it } from "vitest";
import { bakedCloud, chooseCloud, cloudConfig, parseKeys } from "./config";

// Plan 340: which Pro server a run talks to, and which keys it trusts.
const KEY = { keyId: "production-2026-12-06", publicKey: "A".repeat(43) };
const baked = JSON.stringify({ cloudUrl: "https://cloud.terno.app", entitlementKeys: [KEY] });
const staging = { cloudUrl: "https://cloud.staging.terno.app", entitlementKeys: [{ keyId: "staging", publicKey: "B".repeat(43) }] };

describe("plan 340: the run's Pro server", () => {
  it("a release's own; a dev build's environment (never the release's); a demo none, whatever the binary", () => {
    expect(chooseCloud({ devMode: false, demo: false, fromEnv: () => staging, baked })).toEqual({ cloudUrl: "https://cloud.terno.app", entitlementKeys: [KEY] });
    expect(chooseCloud({ devMode: true, demo: false, fromEnv: () => staging, baked })).toEqual(staging);
    expect(chooseCloud({ devMode: true, demo: false, fromEnv: () => undefined, baked })).toBeUndefined();
    // a signed release opening the demo mailbox, and a stale environment on a release: no server either way
    expect(chooseCloud({ devMode: false, demo: true, fromEnv: () => staging, baked })).toBeUndefined();
    // a dev build's demo too, whatever its environment says
    expect(chooseCloud({ devMode: true, demo: true, fromEnv: () => staging, baked })).toBeUndefined();
    // a test build carries none
    expect(chooseCloud({ devMode: false, demo: false, fromEnv: () => staging, baked: "" })).toBeUndefined();
  });

  it("a baked server is a whole HTTPS address with at least one well-formed key, or none", () => {
    for (const bad of [undefined, "", "{", "null", JSON.stringify({ cloudUrl: "http://cloud.terno.app", entitlementKeys: [KEY] }), JSON.stringify({ cloudUrl: "https://cloud.terno.app/x", entitlementKeys: [KEY] }), JSON.stringify({ cloudUrl: "https://cloud.terno.app", entitlementKeys: [] }), JSON.stringify({ cloudUrl: "https://cloud.terno.app", entitlementKeys: [{ keyId: "k", publicKey: "short" }] })]) {
      expect(bakedCloud(bad), String(bad)).toBeUndefined();
    }
  });

  it("trusts only Ed25519 public keys (32 bytes, base64url), each id once", () => {
    expect(parseKeys(JSON.stringify([KEY, { ...KEY, publicKey: "C".repeat(43) }, { keyId: "", publicKey: "D".repeat(43) }, { keyId: "x", publicKey: "E".repeat(44) }, { keyId: "y", publicKey: "F".repeat(42) }]))).toEqual([KEY]);
    expect(parseKeys(JSON.stringify(KEY))).toEqual([KEY]);
    expect(parseKeys("nope")).toEqual([]);
    // a dev run's environment still works as before
    expect(cloudConfig({ TERNO_CLOUD_URL: "https://cloud.staging.terno.app", TERNO_ENTITLEMENT_KEYS: JSON.stringify(staging.entitlementKeys) }, () => null)).toEqual(staging);
  });
});
