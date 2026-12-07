import { createAi, type ModelTransport, type ProviderConfig } from "@terno/ai";
import { deriveShareKeys } from "@terno/sync";
import { expect, it } from "vitest";
import { threadCpuMs, watchLoop } from "../../../db/src/test/timing";
import { BULK_SLICE } from "../slicer";
import { CallShareClient } from "./calls";
import { FakeCalls } from "./testing/fake-calls";

const MULT = Number(process.env.PERF_BUDGET_MULTIPLIER ?? "1");
const TASKS = 200;
/** §11: the task layer's own work, per task */
const PER_TASK_MS = 1 * MULT;

const config: ProviderConfig = { id: "openai", model: "gpt-test", apiKey: "k", fetch, timeoutMs: 1000, maxRetries: 0 };
const answer = JSON.stringify({ results: [{ id: "1", label: "work", confidence: 0.9 }] });
const model: ModelTransport = { complete: async () => ({ text: answer, stop: "end" }) };
/** a 20k-character prompt, a different one per task */
const input = (i: number) => ({ labels: ["work", "home"] as const, items: [{ id: "1", text: `${i} ${"Lorem ipsum dolor sit amet, ñandú café. ".repeat(500)}`.slice(0, 20_000) }], instructions: "" });

/** this thread's CPU for `TASKS` tasks, ms (WebCrypto's hashing and sealing run off it) */
async function cpu(run: (i: number) => Promise<unknown>): Promise<number> {
  const at = threadCpuMs();
  for (let i = 0; i < TASKS; i++) await run(i);
  return threadCpuMs() - at;
}

/**
 * Plan 320 §11's perf gate: the call cache adds at most 1 ms of this Mac's own work to a task with a 20k-character
 * prompt (the first request built and keyed, the claim, sealing, signing and putting the answer; or a hit opened and
 * checked), against the same task unshared on an instant model; and none of it holds the event loop past a slice.
 */
it("the task layer adds ≤ 1 ms of local work per task at a 20k-character prompt, and never blocks the event loop", async () => {
  const keys = await deriveShareKeys(new Uint8Array(32).fill(9));
  const calls = new FakeCalls();
  const client = (install: string) =>
    new CallShareClient({ access: async () => ({ acct: "acct_12345678", transport: calls.transport(install), keys, epoch: 1, stopped: new AbortController().signal, refused: () => {} }), localGuard: () => {}, clearPending: { get: async () => false, set: async () => {} }, now: () => calls.t, log: () => {} });
  const plain = createAi(config, { transport: model });
  const asker = createAi(config, { transport: model, share: client("inst_aaaaaaaa").hook("terno-ai/openai/gpt-test", new AbortController().signal, async () => true) });
  const hitter = createAi(config, { transport: model, share: client("inst_bbbbbbbb").hook("terno-ai/openai/gpt-test", new AbortController().signal, async () => true) });
  const stored = () => [...calls.rows.values()].filter((r) => r.state === "stored").length;

  // warm: the JIT, the schema's JSON Schema, the HMAC key
  for (let i = 0; i < 20; i++) await plain.classify(input(-i));
  for (let i = 0; i < 20; i++) await asker.classify(input(-100 - i));

  const best = { asked: Infinity, hit: Infinity };
  let stall = Infinity;
  for (let round = 0; round < 3; round++) {
    const base = await cpu((i) => plain.classify(input(round * 1_000 + i)));
    const loop = watchLoop(BULK_SLICE.targetMs * 2 * MULT);
    const before = stored();
    const asked = await cpu(async (i) => {
      await asker.classify(input(round * 1_000 + i));
      // the put goes in the background: its work is counted with the task's
      while (stored() < before + i + 1) await new Promise((r) => setImmediate(r));
    });
    const hit = await cpu((i) => hitter.classify(input(round * 1_000 + i)));
    stall = Math.min(stall, loop.stop().stall);
    best.asked = Math.min(best.asked, (asked - base) / TASKS);
    best.hit = Math.min(best.hit, (hit - base) / TASKS);
  }
  process.stderr.write(`[sync] the call cache's own work per 20k-character task: asked and put ${best.asked.toFixed(3)} ms, a hit ${best.hit.toFixed(3)} ms (over unshared); longest stall ${stall.toFixed(1)} ms\n`);
  expect(best.asked).toBeLessThanOrEqual(PER_TASK_MS);
  expect(best.hit).toBeLessThanOrEqual(PER_TASK_MS);
  expect(stall).toBeLessThan(BULK_SLICE.targetMs * 2 * MULT);
});
