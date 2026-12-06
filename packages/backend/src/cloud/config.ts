import type { TrustedKey } from "@terno/cloud-protocol";

export interface CloudSetup {
  cloudUrl: string;
  entitlementKeys: TrustedKey[];
}

/**
 * Plan 298 §1: a local build's cloud, from its environment. `TERNO_CLOUD_URL` names the server; the keys its
 * entitlements are signed with come from `TERNO_ENTITLEMENT_KEYS` (JSON: one `{ keyId, publicKey }` or a list), or the
 * file the server's dev setup wrote (`apps/cloud/.dev-public-key.json`). A release build reads none of this: it has its
 * own, baked in (`bakedCloud`, plan 340).
 */
export function cloudConfig(env: Record<string, string | undefined>, readFile: (path: string) => string | null, devKeyFile?: string): CloudSetup | undefined {
  const cloudUrl = env.TERNO_CLOUD_URL?.trim();
  if (!cloudUrl) return undefined;
  const raw = env.TERNO_ENTITLEMENT_KEYS?.trim() || (devKeyFile ? readFile(devKeyFile) : null);
  return { cloudUrl, entitlementKeys: raw ? parseKeys(raw) : [] };
}

/**
 * Plan 340: the server a release build was made for (`TERNO_BUILD_CLOUD`, scripts/release-env.mjs's `buildCloud`, JSON
 * `{ cloudUrl, entitlementKeys }`), or none: no value, or one that isn't a whole HTTPS address with at least one key.
 */
export function bakedCloud(raw: string | undefined): CloudSetup | undefined {
  if (!raw) return undefined;
  let value: { cloudUrl?: unknown; entitlementKeys?: unknown };
  try {
    value = JSON.parse(raw) as typeof value;
  } catch {
    return undefined;
  }
  if (typeof value?.cloudUrl !== "string" || !/^https:\/\/[^/?#]+$/.test(value.cloudUrl)) return undefined;
  const entitlementKeys = parseKeys(JSON.stringify(value.entitlementKeys ?? []));
  return entitlementKeys.length ? { cloudUrl: value.cloudUrl, entitlementKeys } : undefined;
}

/**
 * Plan 340: which server this run talks to. A demo, whatever the binary (a signed release can still open the demo
 * mailbox) and a dev build too: none, so a demo never sells or reaches a server (Codex's code review, 5). A dev build:
 * its environment (`cloudConfig`), as before. Anything else: what the build carries (none in a test build, production's
 * in a release).
 */
export function chooseCloud(o: { devMode: boolean; demo: boolean; fromEnv: () => CloudSetup | undefined; baked: string | undefined }): CloudSetup | undefined {
  if (o.demo) return undefined;
  if (o.devMode) return o.fromEnv();
  return bakedCloud(o.baked);
}

/** Ed25519's raw public key: 32 bytes, base64url. */
const PUBLIC_KEY = /^[A-Za-z0-9_-]{43}$/;

/** The trusted keys in `raw` that are well formed (a 32-byte public key), each id once (the first kept, plan 340). */
export function parseKeys(raw: string): TrustedKey[] {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  const list = Array.isArray(value) ? value : [value];
  return list.flatMap((k: unknown) => {
    const key = k as Partial<TrustedKey> | null;
    return key && typeof key.keyId === "string" && key.keyId.length > 0 && typeof key.publicKey === "string" && PUBLIC_KEY.test(key.publicKey) ? [{ keyId: key.keyId, publicKey: key.publicKey }] : [];
  }).filter((k, i, all) => all.findIndex((o) => o.keyId === k.keyId) === i);
}
