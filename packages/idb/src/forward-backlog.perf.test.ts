import "fake-indexeddb/auto";
/** Plan 321's code review (A15): a take-over's backlog at 50k eligible marks, a page per slice (the store contract's measure). */
import { measureForwardBacklog } from "@terno/store/conformance";
import type { Platform } from "@terno/store";
import { it } from "vitest";
import { BULK_SLICE } from "../../backend/src/slicer";
import { IdbMailStore } from "./store";

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const MULT = Number(env.PERF_BUDGET_MULTIPLIER ?? "1");
const platform: Pick<Platform, "uuid" | "yield"> = { uuid: () => crypto.randomUUID(), yield: () => new Promise((r) => setTimeout(r, 0)) };

it("a take-over's count and plan go a page of marks at a time, each within a slice, at 50k marks", async () => {
  const store = await IdbMailStore.open({ name: `backlog-perf-${Date.now()}`, factory: indexedDB, platform, instantSearch: false });
  try {
    await measureForwardBacklog(store, { now: Date.UTC(2026, 11, 7, 12), budget: MULT, sliceMs: BULK_SLICE.targetMs, log: (line) => process.stderr.write(`[IDB] ${line}\n`) });
  } finally {
    await store.close();
  }
}, 600_000);
