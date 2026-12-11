import { bakedCloud, type CloudSetup } from "@terno/backend/portable";

/**
 * Plan 380 §1: the Pro server the phone talks to, from app.json's `extra.cloud` (`{ cloudUrl, entitlementKeys }`, the
 * desktop's baked shape, plan 340). Only public keys and a public address, so it lives in the config rather than the
 * build's secrets; checked as a release desktop checks its own (an HTTPS origin and at least one well-formed key), so a
 * bad edit means no Pro, never a server it can't trust. The sample mail has none (`chooseCloud`'s demo rule).
 */
export function phoneCloud(extra: unknown, demo: boolean): CloudSetup | undefined {
  if (demo || !extra) return undefined;
  return bakedCloud(JSON.stringify(extra));
}
