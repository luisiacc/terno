/**
 * Plan 320 §4.2 (post-quantum, 2026-12-08): what the object's hybrid signature check costs in workerd, once per signed
 * request. workerd's clocks stand still while a request computes, so the time is taken from outside: requests that verify
 * 1 and 41 times, the difference over 40. `pnpm --filter @terno/cloud test:perf`, with the machine to itself.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deriveShareKeys, signRequest } from "@terno/sync";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { afterAll, beforeAll, expect, it } from "vitest";
import { toBase64Url } from "@terno/cloud-protocol";

const MULT = Number(process.env.PERF_BUDGET_MULTIPLIER ?? "1");
/** per verification: ~1 ms measured (2026-12-08; noble ML-DSA-65 is most of it) */
const BUDGET_MS = 5 * MULT;

let mf: Miniflare;
let dir: string;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "terno-verify-bench-"));
  const outfile = join(dir, "bench.mjs");
  await build({ entryPoints: [join(import.meta.dirname, "verify-bench.worker.ts")], outfile, bundle: true, format: "esm", platform: "neutral", target: "es2023", mainFields: ["module", "main"], conditions: ["workerd", "worker", "import"], logLevel: "error" });
  mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: readFileSync(outfile, "utf8"), compatibilityDate: "2026-10-01" }));
});
afterAll(async () => {
  await mf?.dispose();
  rmSync(dir, { recursive: true, force: true });
});

it("the object's hybrid signature check costs a few milliseconds of workerd CPU per signed request", async () => {
  const keys = await deriveShareKeys(new Uint8Array(32).fill(3));
  const body = JSON.stringify({ epoch: 1, records: [] });
  const sig = await signRequest(keys.signingKey, "records/push", 1, "inst_abcdef12", new TextEncoder().encode(body));
  const run = async (n: number) => {
    const start = performance.now();
    const res = await mf.dispatchFetch("http://bench/", { method: "POST", body: JSON.stringify({ n, key: toBase64Url(keys.verifyKey), sig, body }) });
    const out = (await res.json()) as { ok: number; webCryptoMlDsa: boolean };
    expect(out.ok).toBe(n);
    return { ms: performance.now() - start, webCryptoMlDsa: out.webCryptoMlDsa };
  };
  for (let i = 0; i < 3; i++) await run(41);
  const perVerify: number[] = [];
  let webCryptoMlDsa = false;
  for (let i = 0; i < 5; i++) {
    const one = await run(1);
    const many = await run(41);
    webCryptoMlDsa = many.webCryptoMlDsa;
    perVerify.push((many.ms - one.ms) / 40);
  }
  perVerify.sort((a, b) => a - b);
  process.stderr.write(`[cloud] hybrid verify in workerd: ${perVerify.map((x) => x.toFixed(2)).join(", ")} ms each; WebCrypto ML-DSA in workerd: ${webCryptoMlDsa}\n`);
  expect(perVerify[2]!).toBeLessThan(BUDGET_MS);
});
