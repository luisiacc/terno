/** Plan 321's code review (A15): a take-over's backlog at 50k eligible marks, a page per slice (the store contract's measure). */
import { measureForwardBacklog } from "@terno/store/conformance";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "vitest";
import { BULK_SLICE } from "../../backend/src/slicer";
import { openDatabase } from "./index";
import { SqlMailStore } from "./sql-store";
import { copyMigrated } from "./test/helpers";
import { threadCpuMs } from "./test/timing";

const MULT = Number(process.env.PERF_BUDGET_MULTIPLIER ?? "1");

it("a take-over's count and plan go a page of marks at a time, each within a slice, at 50k marks", async () => {
  const dir = mkdtempSync(join(tmpdir(), "terno-backlog-perf-"));
  try {
    const store = new SqlMailStore(openDatabase(copyMigrated(join(dir, "s.db"))));
    await measureForwardBacklog(store, { now: Date.UTC(2026, 11, 7, 12), budget: MULT, sliceMs: BULK_SLICE.targetMs, cpu: threadCpuMs, log: (line) => process.stderr.write(`[SQL] ${line}\n`) });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 600_000);
