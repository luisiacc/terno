import { defineConfig } from "vitest/config";

// timing gates in workerd (Miniflare), run alone: `pnpm --filter @terno/cloud test:perf`
export default defineConfig({
  test: {
    include: ["test/**/*.perf.test.ts"],
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
