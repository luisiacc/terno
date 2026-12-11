import { describe, expect, it } from "vitest";
import { WORKER_HASHES } from "../src/host/worker-bundles";
import { buildWorkers, sha256, WORKER_ENTRIES } from "./build-workers";

describe("plan 376 step 5: the phone's worker bundles", () => {
  it("are built from the code as it is (else: pnpm --filter @terno/mobile workers)", async () => {
    const js = await buildWorkers();
    for (const name of WORKER_ENTRIES) expect({ name, hash: sha256(js[name]) }).toEqual({ name, hash: WORKER_HASHES[name] });
    // the worklet reads the loader as ASCII (the loader opens the others with the runtime's own TextDecoder)
    expect([...js.load].every((c) => c.charCodeAt(0) < 128)).toBe(true);
  });
});
