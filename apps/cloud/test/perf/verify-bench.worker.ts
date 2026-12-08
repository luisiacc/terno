/** Plan 320 §4.2: a bench Worker for share-verify.perf.test.ts, the object's hybrid check run `n` times per request in workerd. */
import { fromBase64Url, verifySharedSignature } from "@terno/cloud-protocol";

export default {
  async fetch(req: Request): Promise<Response> {
    const { n, key, sig, body } = (await req.json()) as { n: number; key: string; sig: string; body: string };
    const raw = new TextEncoder().encode(body);
    const verifyKey = fromBase64Url(key)!;
    let ok = 0;
    for (let i = 0; i < n; i++) if (await verifySharedSignature(verifyKey, sig, "records/push", 1, "inst_abcdef12", raw)) ok++;
    // whether workerd's WebCrypto has ML-DSA (the object would use it if it did)
    let webCryptoMlDsa = true;
    try {
      await crypto.subtle.importKey("raw-public" as "raw", verifyKey.slice(32), { name: "ML-DSA-65" }, false, ["verify"]);
    } catch {
      webCryptoMlDsa = false;
    }
    return Response.json({ ok, webCryptoMlDsa });
  },
};
