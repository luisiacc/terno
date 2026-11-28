import type { TrustedKey } from "@terno/cloud-protocol";

/**
 * Plan 298 §1: a local build's cloud, from its environment. `TERNO_CLOUD_URL` names the server; the keys its
 * entitlements are signed with come from `TERNO_ENTITLEMENT_KEYS` (JSON: one `{ keyId, publicKey }` or a list), or the
 * file the server's dev setup wrote (`apps/cloud/.dev-public-key.json`). A release build reads none of this: no cloud.
 */
export function cloudConfig(env: Record<string, string | undefined>, readFile: (path: string) => string | null, devKeyFile?: string): { cloudUrl: string; entitlementKeys: TrustedKey[] } | undefined {
  const cloudUrl = env.TERNO_CLOUD_URL?.trim();
  if (!cloudUrl) return undefined;
  const raw = env.TERNO_ENTITLEMENT_KEYS?.trim() || (devKeyFile ? readFile(devKeyFile) : null);
  return { cloudUrl, entitlementKeys: raw ? parseKeys(raw) : [] };
}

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
    return key && typeof key.keyId === "string" && typeof key.publicKey === "string" ? [{ keyId: key.keyId, publicKey: key.publicKey }] : [];
  });
}
