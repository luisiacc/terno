import { ed25519 } from "@noble/curves/ed25519.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { SHARE_SIG_BYTES, signedMessage, toBase64Url, ED25519_SIG_BYTES, type ShareSigRoute } from "@terno/cloud-protocol";
import type { SigningKey } from "./keys";

/**
 * Plan 320 §4.2: one hybrid signature per destructive request, over `signedMessage` of the exact body bytes sent (its
 * SHA-512, from WebCrypto off the event loop, so both signatures run over a few dozen bytes whatever the body's size):
 * Ed25519's 64 bytes then ML-DSA-65's 3,309, carried in `SHARE_SIG_HEADER`. The object needs both to verify
 * (`verifySharedSignature` in cloud-protocol); this is the devices' side. ML-DSA signs through WebCrypto where the platform
 * has it, else in the host's signing worker: noble's pure-JS signing costs ~10 ms, with rejection sampling's tail past
 * 60 ms, too long for the event loop (on it only where neither is there, which the keyring logs).
 */
export async function signRequest(key: SigningKey, route: ShareSigRoute, epoch: number, installId: string, body: Uint8Array): Promise<string> {
  const message = await signedMessage(route, epoch, installId, body);
  const pq =
    "webCrypto" in key.mlDsa
      ? new Uint8Array(await crypto.subtle.sign({ name: "ML-DSA-65" }, key.mlDsa.webCrypto, new Uint8Array(message)))
      : "worker" in key.mlDsa
        ? await key.mlDsa.worker.sign(message)
        : ml_dsa65.sign(message, key.mlDsa.noble);
  const out = new Uint8Array(SHARE_SIG_BYTES);
  out.set(ed25519.sign(message, key.ed25519));
  out.set(pq, ED25519_SIG_BYTES);
  return toBase64Url(out);
}
