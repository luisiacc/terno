import { ed25519 } from "@noble/curves/ed25519.js";
import { fromBase64Url, signedMessage, toBase64Url, type ShareSignedRoute } from "@terno/cloud-protocol";

/**
 * Plan 320 §4.2: one signature per destructive request, over `signedMessage` of the exact body bytes sent (its SHA-256,
 * from WebCrypto off the event loop, so Ed25519 runs over a few dozen bytes whatever the body's size), carried in
 * `SHARE_SIG_HEADER`. The object verifies with WebCrypto (`verifySharedSignature` in cloud-protocol); this is the
 * devices' side.
 */
export async function signRequest(signingKey: Uint8Array, route: ShareSignedRoute, epoch: number, installId: string, body: Uint8Array): Promise<string> {
  return toBase64Url(ed25519.sign(await signedMessage(route, epoch, installId, body), signingKey));
}

/** strict RFC 8032 (not ZIP-215), as WebCrypto checks */
export async function verifyRequest(verifyKey: Uint8Array, sig: string, route: ShareSignedRoute, epoch: number, installId: string, body: Uint8Array): Promise<boolean> {
  const bytes = fromBase64Url(sig);
  if (!bytes || bytes.length !== 64) return false;
  const message = await signedMessage(route, epoch, installId, body);
  try {
    return ed25519.verify(bytes, message, verifyKey, { zip215: false });
  } catch {
    return false;
  }
}
