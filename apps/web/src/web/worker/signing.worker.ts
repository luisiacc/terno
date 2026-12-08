/// <reference lib="webworker" />
import { mlDsaWorkerMain } from "@terno/sync/ml-dsa-worker";
// plan 320 (the post-quantum review, A5): ML-DSA-65 signing off the backend worker's loop
mlDsaWorkerMain(self);
