import { defineConfig } from "@playwright/test";

// Plan 365: the installed Windows app (e2e/windows.smoke.ts), as the release job installs it
// (%LOCALAPPDATA%\Programs\Terno\Terno.exe, or TERNO_WIN_APP). Launches stay behind the user's work.
process.env.TERNO_TEST_BACKGROUND ??= "1";

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/windows.smoke.ts",
  timeout: 120_000,
  workers: 1,
  reporter: [["list"]],
  outputDir: "../../test-results/desktop-windows-smoke",
});
