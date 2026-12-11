import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { WORKER_BUNDLES, WORKER_LOADER } from "../src/host/worker-bundles";
import { buildWorkers } from "./build-workers";

describe("plan 376 step 5: the phone's worker bundles", () => {
  it("ship the code as it is (else: pnpm --filter @terno/mobile workers)", async () => {
    const js = await buildWorkers();
    // what the app ships, opened as the runtime opens it (Astra's review of step 5, 6: not a hash beside it)
    const shipped: Record<string, string> = {
      load: Buffer.from(WORKER_LOADER, "base64").toString("latin1"),
      ...Object.fromEntries(Object.entries(WORKER_BUNDLES).map(([name, data]) => [name, gunzipSync(Buffer.from(data, "base64")).toString("utf8")])),
    };
    for (const name of Object.keys(js) as (keyof typeof js)[]) expect({ name, same: shipped[name] === js[name] }).toEqual({ name, same: true });
    // the worklet reads the loader as ASCII (the loader opens the others with the runtime's own TextDecoder)
    expect([...js.load].every((c) => c.charCodeAt(0) < 128)).toBe(true);
  });
});
