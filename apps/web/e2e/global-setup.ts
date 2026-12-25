import { execFileSync } from "node:child_process";
import { constants, copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inputsKey, kept } from "../scripts/e2e-cache.mjs";
import { E2E_NOW, TEMPLATE_ENV } from "./constants";

const SEED = { threads: 3000, accounts: 4 };

/**
 * Seeds the deterministic demo mailbox, once for as long as nothing that writes it changes. Each run takes its own copy
 * (perf.spec tells runs apart by its path), and each test copies that into its own directory and gets a private backend
 * (independent, parallel-safe).
 */
export default async function globalSetup() {
  execFileSync(process.execPath, [fileURLToPath(new URL("../../../packages/backend/scripts/build-incoming-worker.mjs", import.meta.url))]);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const key = () => inputsKey(["packages", "patches", "apps/backend-dev", "apps/web/e2e/global-setup.ts", "apps/web/e2e/constants.ts", ":!packages/ui", ":!packages/mock-data/demo-corpus", ":!*.test.ts", ":!*.test.tsx"], { SEED, zone });
  const seeded = await kept("mailbox", key, async (dir) => {
    // loaded only to seed: the whole backend, a second or more
    const { startDevServer } = await import("../../backend-dev/src/server");
    const server = await startDevServer({ port: 0, dataDir: dir, token: "seed", fresh: true, ...SEED, now: () => E2E_NOW, autoSync: false });
    await server.close(); // stop() truncates the WAL into the main file
  });
  const run = mkdtempSync(join(tmpdir(), "terno-e2e-template-"));
  for (const file of readdirSync(seeded)) copyFileSync(join(seeded, file), join(run, file), constants.COPYFILE_FICLONE);
  process.env[TEMPLATE_ENV] = join(run, "terno.db");
  return () => rmSync(run, { recursive: true, force: true });
}
