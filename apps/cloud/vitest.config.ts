import { defineConfig } from "vitest/config";

// The Worker runs in workerd (Miniflare) with a local D1; Creem and the AI providers are faked at its fetch boundary.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // timing gates run alone (vitest.perf.config.ts)
    exclude: ["test/**/*.perf.test.ts", "**/node_modules/**"],
    environment: "node",
    globalSetup: ["test/bundle.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
