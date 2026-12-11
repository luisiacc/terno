import { describe, expect, it } from "vitest";
import { phoneCloud } from "./cloud";

const key = { keyId: "k1", publicKey: "uG_D5Upja59hJJVPQNjg0wXB8ezPIGxpm0MlE_8pcv0" };

describe("phoneCloud", () => {
  it("takes the config's server and keys", () => {
    expect(phoneCloud({ cloudUrl: "https://cloud.terno.app", entitlementKeys: [key] }, false)).toEqual({ cloudUrl: "https://cloud.terno.app", entitlementKeys: [key] });
  });

  it("gives the sample mail none", () => {
    expect(phoneCloud({ cloudUrl: "https://cloud.terno.app", entitlementKeys: [key] }, true)).toBeUndefined();
  });

  it("refuses a server it can't trust: not HTTPS, a path, or no good key", () => {
    expect(phoneCloud({ cloudUrl: "http://cloud.terno.app", entitlementKeys: [key] }, false)).toBeUndefined();
    expect(phoneCloud({ cloudUrl: "https://cloud.terno.app/x", entitlementKeys: [key] }, false)).toBeUndefined();
    expect(phoneCloud({ cloudUrl: "https://cloud.terno.app", entitlementKeys: [{ keyId: "k", publicKey: "short" }] }, false)).toBeUndefined();
    expect(phoneCloud(undefined, false)).toBeUndefined();
  });
});
