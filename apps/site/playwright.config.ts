import { defineConfig, devices } from "@playwright/test";

// plan 97: the built site under `wrangler dev` (the real Worker, local D1 with the migrations applied).
// SITE_PORT lets two checkouts run side by side. --local-upstream: without it wrangler gives the Worker the route's host
// (terno.app), and every local page is sent to https.
const PORT = Number(process.env.SITE_PORT ?? 8797);
const MAC_CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: 4,
  timeout: 30_000,
  outputDir: "../../test-results/site",
  reporter: [["list"]],
  // a Mac's Chrome: "Desktop Chrome" says Windows, which the page read as a Mac until Windows had its own download
  // (plan 367); a test that's about another system says so in its own context
  use: { baseURL: `http://127.0.0.1:${PORT}`, ...devices["Desktop Chrome"], userAgent: MAC_CHROME, viewport: { width: 1440, height: 900 } },
  webServer: {
    command: `pnpm build && rm -rf .wrangler/state-e2e && wrangler d1 migrations apply DB --local --persist-to .wrangler/state-e2e && wrangler dev --port ${PORT} --ip 127.0.0.1 --local-upstream 127.0.0.1:${PORT} --persist-to .wrangler/state-e2e`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
