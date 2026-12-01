// node scripts/share-sim/run.ts [world…] [--seeds N] [--variant draft3|proposed]
// Runs each world with and without sharing on the same seeds, in plan 320's draft 3 and with the proposed fixes, and
// prints what sharing saved, what it cost, and every invariant it broke. Deterministic: a seed replays exactly.
import { MIN, SEC } from "./core.ts";
import type { WorldKnobs } from "./device.ts";
import { WORLDS } from "./scenarios.ts";
import { runWorld, type RunResult } from "./world.ts";

export const VARIANTS: Record<string, Partial<WorldKnobs>> = {
  draft3: {},
  proposed: { waitWhileAliveMs: 2 * MIN, breakAfter: 2, breakerMaxMs: 24 * 60 * MIN, putRetries: 2, claimRetries: 1, canonicalOrder: true, summarySettleMs: 60 * SEC, stableTies: true, contentOrder: true },
};

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const seeds = Number(opt("--seeds") ?? 3);
const only = opt("--variant");
const names = args.filter((a, i) => !a.startsWith("--") && !["--seeds", "--variant"].includes(args[i - 1] ?? ""));
const worlds = names.length ? WORLDS.filter((w) => names.includes(w.name)) : WORLDS;
const variants = Object.entries(VARIANTS).filter(([k]) => !only || k === only);

const pc = (x: number) => `${(100 * x).toFixed(0)}%`;
const s = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const fails = (r: RunResult) => Object.values(r.failed).reduce((a, b) => a + b, 0) / Math.max(1, r.tasks);
/** server cost a month at Cloudflare's rates (§9): requests $0.30/M Worker + $0.15/M object, GB-s $12.50/M, rows written $1/M */
const month = (r: RunResult) => {
  const scale = 30 / r.simDays;
  const reqs = Object.values(r.server.requests).reduce((a, b) => a + b, 0) * scale;
  const gbs = (r.server.waitMs / 1000) * 0.128 * scale;
  return 100 * (reqs * 0.45e-6 + gbs * 12.5e-6 + r.server.rowsWritten * scale * 1e-6);
};

let broken = 0;
for (const w of worlds) {
  console.log(`\n${w.name}: ${w.about}`);
  for (const [vname, variant] of variants) {
    const on: RunResult[] = [];
    const off: RunResult[] = [];
    for (let seed = 1; seed <= seeds; seed++) {
      on.push(await runWorld(w, seed * 7919, true, variant));
      off.push(await runWorld(w, seed * 7919, false, variant));
    }
    const callsOn = avg(on.map((r) => r.modelCalls));
    const callsOff = avg(off.map((r) => r.modelCalls));
    const bf = on.map((r) => r.backfill).filter((b): b is NonNullable<RunResult["backfill"]> => !!b);
    const jobs: Record<string, number[]> = {};
    for (const r of on) for (const [j, v] of Object.entries(r.perJob)) (jobs[j] ??= []).push(v.hits / Math.max(1, v.tasks));
    const failMix = new Map<string, number>();
    for (const r of on) for (const [k, v] of Object.entries(r.failed)) failMix.set(k, (failMix.get(k) ?? 0) + v);
    console.log(
      `  ${vname.padEnd(9)} saved ${pc(callsOff ? 1 - callsOn / callsOff : 0).padStart(4)}  same-request ${pc(avg(on.map((r) => r.identity))).padStart(4)}  diverged ${pc(avg(on.map((r) => r.divergence))).padStart(4)}  ` +
        `fail ${pc(avg(on.map(fails)))}/${pc(avg(off.map(fails)))}  p95 ${s(avg(on.map((r) => r.totalP95)))}/${s(avg(off.map((r) => r.totalP95)))}  shareP95 ${s(avg(on.map((r) => r.shareP95)))}` +
        `${bf.length ? `  backfill hits ${pc(avg(bf.map((b) => b.hits / Math.max(1, b.tasks))))}` : ""}  server ${avg(on.map(month)).toFixed(1)}¢/mo  ` +
        Object.entries(jobs).map(([j, v]) => `${j} ${pc(avg(v))}`).join(" ") +
        (failMix.size ? `  fails ${[...failMix].map(([k, v]) => `${k}:${v}`).join(",")}` : "") +
        `  waiters≤${Math.max(...on.map((r) => r.server.maxWaiters))}`,
    );
    const violations = new Set(on.flatMap((r) => r.violations.map((v) => v.split(" ").slice(0, 7).join(" "))));
    const liveness = new Set(on.flatMap((r) => r.liveness));
    for (const v of violations) console.log(`    ✗ ${v}`);
    for (const l of liveness) console.log(`    ✗ liveness: ${l}`);
    if (violations.size || liveness.size) broken++;
  }
}
console.log(`\n${worlds.length} worlds × ${variants.length} variants × ${seeds} seeds; ${broken ? `${broken} runs broke an invariant` : "no invariant broken"}`);
