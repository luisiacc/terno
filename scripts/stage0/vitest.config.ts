import { defineConfig } from "vitest/config";

// Plan 320's Stage 0: never part of `pnpm test` (minutes of simulated weeks). Run:
//   pnpm exec vitest run --config scripts/stage0/vitest.config.ts [-t <scenario>]
// It writes scripts/stage0/RESULTS.txt (STAGE0_OUT names another file).
export default defineConfig({
  test: {
    include: ["scripts/stage0/*.stage0.ts"],
    // the backend's incoming worker, built once, as the unit project does
    globalSetup: ["packages/backend/scripts/test-worker-setup.mjs"],
    environment: "node",
    fileParallelism: false,
    testTimeout: 3_600_000,
    hookTimeout: 600_000,
  },
});
