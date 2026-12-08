import { Worker } from "node:worker_threads";
import { recordsPushResponse, SEED_PUSH_MAX_BYTES, toBase64Url, type WireRecord } from "@terno/cloud-protocol";
import { deriveShareKeys, MlDsaWorker, newRoot, recordId, sealRecord, type ShareKeys } from "@terno/sync";
import { expect, it } from "vitest";
import { watchLoop } from "../../../db/src/test/timing";
import { CloudClient } from "../cloud/client";
import { BULK_SLICE } from "../slicer";
import { ACCOUNT, EMAIL, shareKeys } from "./testing/fixtures";
import { ShareTransport, TimeSync } from "./transport";

const MULT = Number(process.env.PERF_BUDGET_MULTIPLIER ?? "1");
const META = { time: Date.now(), gen: 0, seq: 1, epoch: 1 };
const HLC = "001765000000000:000000:inst_aaaaaaaa";
/** a slice's budget, with room for the timer's grain */
const BUDGET_MS = BULK_SLICE.targetMs * 2 * MULT;

/**
 * Plan 320 §11 (the substrate's review, A14): the largest push there is, a seed of SEED_PUSH_MAX_BYTES, sealed record by
 * record and signed as the transport sends it, never holds the backend's event loop past a slice's budget. The server
 * answers at once without reading the body, so only this Mac's side is timed: Ed25519 over the 8 MiB body itself held it
 * for about 200 ms; over its SHA-256 (WebCrypto, off the loop) it's a few dozen bytes. Timed with `watchLoop` (busy
 * time between 1 ms ticks): `monitorEventLoopDelay` didn't see that 200 ms block at all.
 */
it("seals and signs a maximum-size seed push without blocking the event loop past a slice's budget", async () => {
  const keys = await shareKeys();
  const answer = () => new Response(JSON.stringify(META), { status: 200, headers: { "content-type": "application/json" } });
  const client = new CloudClient("https://share.test", async () => answer());
  const transport = new ShareTransport({ client, accountId: ACCOUNT, email: EMAIL, installId: "inst_aaaaaaaa", session: "sess", pro: true }, new TimeSync(), () => {});
  const plain = new TextEncoder().encode(JSON.stringify({ k: "x", d: false, v: "y".repeat(5_900) }));

  const stalls: number[] = [];
  for (let run = 0; run < 3; run++) {
    const loop = watchLoop(BUDGET_MS);
    const records: WireRecord[] = [];
    let bytes = 64;
    for (let i = 0; ; i++) {
      const key = `cat-${i}`;
      const id = recordId(keys.kIndex, "category", key);
      const ct = await sealRecord(keys.kSeal, { kind: "category", id, epoch: 1, hlc: HLC, holds: "" }, plain);
      const w: WireRecord = { id: toBase64Url(id), kind: "category", holds: "", hlc: HLC, ct: toBase64Url(ct) };
      const size = JSON.stringify(w).length + 1;
      if (bytes + size > SEED_PUSH_MAX_BYTES) break;
      bytes += size;
      records.push(w);
    }
    const sent = await transport.call("records/push", { epoch: 1, records, seedFamily: "categories" }, recordsPushResponse, { sign: { keys, epoch: 1, route: "records/push" } });
    const report = loop.stop();
    expect(sent.ok).toBe(true);
    expect(bytes).toBeGreaterThan(SEED_PUSH_MAX_BYTES - 16_384);
    stalls.push(report.stall);
  }
  process.stderr.write(`[sync] an 8 MiB seed push sealed and signed: longest stall ${stalls.map((s) => s.toFixed(1)).join(", ")} ms\n`);
  // the best of three runs: a busy machine's one stall isn't the push's
  expect(Math.min(...stalls)).toBeLessThan(BUDGET_MS);
});

/**
 * Post-quantum (2026-12-08): ML-DSA-65's signing loops until a candidate passes its bounds, so a pure-JS signature costs
 * ~10 ms with a tail past 60 ms. Devices sign through WebCrypto (off the event loop); 200 signed pushes show no stall
 * past a slice's budget, which noble's signing on the loop would.
 */
it("signs 200 pushes without blocking the event loop past a slice's budget (ML-DSA off the loop)", async () => {
  const keys = await shareKeys();
  expect("webCrypto" in keys.signingKey.mlDsa).toBe(true);
  await twoHundredPushes(keys, "WebCrypto");
});

/**
 * The post-quantum review, A5: where WebCrypto has no ML-DSA (the web build) noble signs in the host's signing worker,
 * forced here with a real worker thread, and the backend's loop stays as free as with WebCrypto.
 */
it("with WebCrypto's ML-DSA forced off, signs 200 pushes in the signing worker without blocking the event loop", async () => {
  const thread = new Worker(new URL("./testing/signing-worker.fixture.ts", import.meta.url));
  try {
    const worker = new MlDsaWorker({ postMessage: (value) => thread.postMessage(value), addEventListener: (_type, listener) => thread.on("message", (data) => listener({ data })) });
    const keys = await deriveShareKeys(newRoot(), { webCrypto: false, worker: () => worker });
    expect("worker" in keys.signingKey.mlDsa).toBe(true);
    await twoHundredPushes(keys, "the signing worker");
  } finally {
    await thread.terminate();
  }
});

async function twoHundredPushes(keys: ShareKeys, where: string): Promise<void> {
  const answer = () => new Response(JSON.stringify(META), { status: 200, headers: { "content-type": "application/json" } });
  const client = new CloudClient("https://share.test", async () => answer());
  const transport = new ShareTransport({ client, accountId: ACCOUNT, email: EMAIL, installId: "inst_aaaaaaaa", session: "sess", pro: true }, new TimeSync(), () => {});
  const stalls: number[] = [];
  for (let run = 0; run < 3; run++) {
    const loop = watchLoop(BUDGET_MS);
    for (let i = 0; i < 200; i++) {
      const sent = await transport.call("records/push", { epoch: 1, records: [] }, recordsPushResponse, { sign: { keys, epoch: 1, route: "records/push" } });
      expect(sent.ok).toBe(true);
    }
    stalls.push(loop.stop().stall);
  }
  process.stderr.write(`[sync] 200 signed pushes (ML-DSA in ${where}): longest stall ${stalls.map((s) => s.toFixed(1)).join(", ")} ms\n`);
  expect(Math.min(...stalls)).toBeLessThan(BUDGET_MS);
}
