import { defineConfig } from "vitest/config";

// The Worker runs in workerd (Miniflare) with a local D1; Creem and the AI providers are faked at its fetch boundary.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    globalSetup: ["test/bundle.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
