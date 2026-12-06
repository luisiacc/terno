import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildCloud, PRODUCTION_CLOUD } from "../../../scripts/release-env.mjs";

// Plan 340: the Pro server a desktop build carries (synthetic keys only).
const KEY = { keyId: "production-2026-12-06", publicKey: "A".repeat(43) };
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));
/** a checkout whose production public key file holds `keys` (or none at all) */
function root(keys?: unknown): string {
  const r = mkdtempSync(join(tmpdir(), "terno-cloud-build-"));
  roots.push(r);
  if (keys !== undefined) {
    mkdirSync(join(r, "apps/cloud"), { recursive: true });
    writeFileSync(join(r, "apps/cloud/production-public-key.json"), typeof keys === "string" ? keys : JSON.stringify(keys));
  }
  return r;
}

describe("plan 340: the build's Pro server", () => {
  it("a release carries production's address and its public keys; dev, demo and test builds carry none", () => {
    expect(buildCloud({ TERNO_RELEASE: "1" }, root([KEY]))).toEqual({ cloudUrl: "https://cloud.terno.app", entitlementKeys: [KEY] });
    expect(PRODUCTION_CLOUD).toBe("https://cloud.terno.app");
    expect(buildCloud({}, root([KEY]))).toBeNull();
    expect(buildCloud({ TERNO_RELEASE: "0" }, root([KEY]))).toBeNull();
    // a fork's release: none
    expect(buildCloud({ TERNO_RELEASE: "1", TERNO_CLOUD_URL: "" }, root([KEY]))).toBeNull();
  });

  it("a release never goes out trusting nothing, or something that isn't an Ed25519 key with an id of its own", () => {
    expect(() => buildCloud({ TERNO_RELEASE: "1" }, root())).toThrow(/production-public-key\.json/);
    for (const bad of ["{", [], [{ keyId: "", publicKey: KEY.publicKey }], [{ keyId: "k", publicKey: "short" }], [{ keyId: "k", publicKey: `${KEY.publicKey}=` }], [KEY, KEY], { keyId: KEY.keyId }]) {
      expect(() => buildCloud({ TERNO_RELEASE: "1" }, root(bad)), JSON.stringify(bad)).toThrow();
    }
  });
});
