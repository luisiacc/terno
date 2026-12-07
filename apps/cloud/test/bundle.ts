import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    workerBundle: string;
  }
}

/** The Worker as wrangler would bundle it (one ES module), built once for every test file. */
export default async function setup(project: TestProject) {
  const dir = mkdtempSync(join(tmpdir(), "terno-cloud-test-"));
  const outfile = join(dir, "worker.mjs");
  await build({
    entryPoints: [join(import.meta.dirname, "../src/index.ts")],
    outfile,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2023",
    mainFields: ["module", "main"],
    conditions: ["workerd", "worker", "import"],
    // workerd's own modules (the Durable Object base class)
    external: ["cloudflare:*"],
    logLevel: "error",
  });
  project.provide("workerBundle", outfile);
  return () => rmSync(dir, { recursive: true, force: true });
}
