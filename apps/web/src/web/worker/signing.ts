import type { SignerPort } from "@terno/sync";

/** Plan 320 (the post-quantum review, A5): the browsers' WebCrypto has no ML-DSA, so the backend signs in this worker, made once a key needs it. */
export const webSigningWorker = (): SignerPort => new Worker(new URL("./signing.worker.ts", import.meta.url), { type: "module", name: "terno-signing" });
