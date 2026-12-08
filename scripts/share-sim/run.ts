// node scripts/share-sim/run.ts [world…] [--seeds N] [--variant name]
// The other models, each run on its own: pairing.ts (§4.3, the code pairing), join.ts (§4.7, joining by signing in),
// acts.ts (§5.2, the person's acts), config.ts (plan 321's effects outside the app); the last output is in RESULTS.txt.
// Runs each world with and without sharing on the same seeds and prints what sharing saved (paired per seed, with its
// spread), what it cost, and every invariant it broke. The variants change one rule at a time, then all of them:
//   draft3    plan 320 draft 3 as written
//   wait      + wait while the holder lives (2 min cap) and the breaker
//   retry     + a lost claim sent again once, a lost put twice
//   order     + mail order within a conversation, stable ties, content order, oldest-first account checks
//   globalOrder  order, but oldest mail first across the whole queue (tried: new mail waits behind a backlog)
//   settle    + summaries 60 s after a conversation's last arrival (tried and rejected: a minute later, no gain)
//   proposed  wait + retry + order
//   proposed+ proposed, and a claim only once the limiter lets the call go (tried: no gain)
//   adaptive  proposed, but a live holder is waited for only about as long as this job's calls usually take (tried: loses savings)
//   deferIfBusy proposed, and a held task steps aside while other conversations' mail is due
//   draft5    = deferIfBusy: plan 320 draft 5
//   gate, gateSolo, identity, accounts: mail accounts on different devices, on top of draft5
//   final     draft 8: draft5 + the account gate with put-only for the rest + the synced identity + claim attempt ids
//   lookupPut draft 9's test of Gemini's proposal: look up, call on a miss, put write-once; no claim, no wait
//   stagger5/10/20  lookupPut, with live mail due later by the device's rank among the account's holders
//   simple    Fable's middle way: claim when the call goes, one fixed 2-minute lease, no renewals, no stepping aside
//   draft9    final without stepping aside (plan draft 9)
//   fixedLease  draft9 with one fixed 110 s lease and no renewals (drafts 10-11)
//   noInventory  fixedLease with no inventory: every account claims and puts (the plan from draft 12 on)
//   noSolo    draft9 without the put-only publish for accounts no other device holds (tried, rejected)
//   --poll    every device sees mail by its own 40 s poll (Gmail), not by push
// Deterministic: a seed replays exactly, and the model's latency, failures and answers come from per-(device, mail,
// attempt, call) streams, so sharing on and off draw the same model behaviour.
import { MIN, SEC } from "./core.ts";
import type { WorldKnobs } from "./device.ts";
import { WORLDS } from "./scenarios.ts";
import { runWorld, type RunResult } from "./world.ts";

const WAIT: Partial<WorldKnobs> = { waitWhileAliveMs: 2 * MIN, breakAfter: 2, breakerMaxMs: 24 * 60 * MIN };
const AFTER_LIMITER: Partial<WorldKnobs> = { claimAfterLimiter: true };
const RETRY: Partial<WorldKnobs> = { putRetries: 2, claimRetries: 1 };
const ORDER: Partial<WorldKnobs> = { canonicalOrder: "thread", stableTies: true, contentOrder: true, backfillOrder: "oldestFirst" };
const GLOBAL_ORDER: Partial<WorldKnobs> = { ...ORDER, canonicalOrder: true };
const SETTLE: Partial<WorldKnobs> = { summarySettleMs: 60 * SEC };
export const VARIANTS: Record<string, Partial<WorldKnobs>> = {
  draft3: {},
  wait: WAIT,
  retry: RETRY,
  order: ORDER,
  settle: SETTLE,
  globalOrder: GLOBAL_ORDER,
  proposed: { ...WAIT, ...RETRY, ...ORDER },
  "proposed+": { ...WAIT, ...RETRY, ...ORDER, ...AFTER_LIMITER },
  adaptive: { ...WAIT, ...RETRY, ...ORDER, adaptiveWait: true },
  deferIfBusy: { ...WAIT, ...RETRY, ...ORDER, onHeld: "deferIfBusy" },
  draft5: { ...WAIT, ...RETRY, ...ORDER, onHeld: "deferIfBusy" },
  draft7: { ...WAIT, ...RETRY, ...ORDER, onHeld: "deferIfBusy", accountGate: "overlapSolo", syncedIdentity: true },
  final: { ...WAIT, ...RETRY, ...ORDER, onHeld: "deferIfBusy", accountGate: "overlapSolo", syncedIdentity: true, claimAttemptIds: true },
  // draft 9 (the second-opinion round): no claim, no wait; look up, call on a miss, put write-once
  lookupPut: { ...ORDER, accountGate: "overlapSolo", syncedIdentity: true, putRetries: 2, protocol: "lookupPut" },
  stagger5: { ...ORDER, accountGate: "overlapSolo", syncedIdentity: true, putRetries: 2, protocol: "lookupPut", staggerMs: 5 * SEC },
  stagger10: { ...ORDER, accountGate: "overlapSolo", syncedIdentity: true, putRetries: 2, protocol: "lookupPut", staggerMs: 10 * SEC },
  stagger20: { ...ORDER, accountGate: "overlapSolo", syncedIdentity: true, putRetries: 2, protocol: "lookupPut", staggerMs: 20 * SEC },
  // draft 9: Fable's middle way: claim when the call goes, one fixed 2-minute lease (no renewals), wait while it lives,
  // no stepping aside
  simple: { ...WAIT, ...RETRY, ...ORDER, accountGate: "overlapSolo", syncedIdentity: true, claimAttemptIds: true, claimAfterLimiter: true, fixedLeaseMs: 2 * MIN },
  // Gemini's second pass: one fixed lease of 110 s taken at the claim (no renewals, no claim after the limiter)
  fixedLease: { ...WAIT, ...RETRY, ...ORDER, accountGate: "overlapSolo", syncedIdentity: true, claimAttemptIds: true, fixedLeaseMs: 110 * SEC },
  // Gemini's fourth pass: no inventory at all: every account goes through claim and put, whoever else holds it
  noInventory: { ...WAIT, ...RETRY, ...ORDER, accountGate: "none", syncedIdentity: true, claimAttemptIds: true, fixedLeaseMs: 110 * SEC },
  // draft 9: final without stepping aside (Fable, Gemini): every ordinary world unchanged; the firehose's median
  // 1 min → 71 min, still far under unshared (4 h)
  draft9: { ...WAIT, ...RETRY, ...ORDER, accountGate: "overlapSolo", syncedIdentity: true, claimAttemptIds: true },
  // tried in the second-opinion round's second pass (Fable): nothing published for an account no other device holds.
  // Rejected: the laptop adding an account the desktop always had: backfill hits 99% → 0%, diverged 4% → 22%
  noSolo: { ...WAIT, ...RETRY, ...ORDER, accountGate: "overlap", syncedIdentity: true, claimAttemptIds: true },
  // mail accounts on different devices (§4.6), each on top of final
  gate: { ...WAIT, ...RETRY, ...ORDER, onHeld: "deferIfBusy", accountGate: "overlap" },
  gateSolo: { ...WAIT, ...RETRY, ...ORDER, onHeld: "deferIfBusy", accountGate: "overlapSolo" },
  identity: { ...WAIT, ...RETRY, ...ORDER, onHeld: "deferIfBusy", syncedIdentity: true },
  accounts: { ...WAIT, ...RETRY, ...ORDER, onHeld: "deferIfBusy", accountGate: "overlapSolo", syncedIdentity: true },
};
/** what a plain run compares; the others ran once, are recorded in the plan, and stay runnable with --variant */
const DEFAULT = ["draft3", "order", "final", "lookupPut", "draft9", "noInventory"];

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const seeds = Number(opt("--seeds") ?? 3);
const only = opt("--variant")?.split(",");
/** --poll: every device sees mail by its own 40 s poll (Gmail), not by push */
const poll = args.includes("--poll") ? 40 * SEC : 0;
const names = args.filter((a, i) => !a.startsWith("--") && !["--seeds", "--variant"].includes(args[i - 1] ?? ""));
if (poll) for (const k of Object.keys(VARIANTS)) VARIANTS[k] = { ...VARIANTS[k], pollMs: poll };
const worlds = names.length ? WORLDS.filter((w) => names.includes(w.name)) : WORLDS;
const variants = Object.entries(VARIANTS).filter(([k]) => (only ?? DEFAULT).includes(k));

const pc = (x: number) => `${(100 * x).toFixed(0)}%`;
const s = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const sd = (xs: number[]) => {
  const m = avg(xs);
  return Math.sqrt(avg(xs.map((x) => (x - m) ** 2)));
};
const pct = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
};
const fails = (r: RunResult) => Object.values(r.failed).reduce((a, b) => a + b, 0) / Math.max(1, r.tasks);
/**
 * Server cost a month at Cloudflare's rates (§9): every share request passes the Worker ($0.30/M) and the object
 * ($0.15/M); the object's busy time (the union of held waits) at 128 MB ($12.50/M GB-s); rows written ($1/M).
 * Extrapolated from the days with mail.
 */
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
    // paired per seed: the same mail, delivery and model draws with and without sharing
    const saved = on.map((r, i) => (off[i]!.modelCalls ? 1 - r.modelCalls / off[i]!.modelCalls : 0));
    const bf = on.map((r) => r.backfill).filter((b): b is NonNullable<RunResult["backfill"]> => !!b);
    const jobs: Record<string, number[]> = {};
    for (const r of on) for (const [j, v] of Object.entries(r.perJob)) (jobs[j] ??= []).push(v.hits / Math.max(1, v.tasks));
    const failMix = new Map<string, number>();
    for (const r of on) for (const [k, v] of Object.entries(r.failed)) failMix.set(k, (failMix.get(k) ?? 0) + v);
    const totalsOn = on.flatMap((r) => r.totalMs);
    const totalsOff = off.flatMap((r) => r.totalMs);
    console.log(
      `  ${vname.padEnd(9)} saved ${pc(avg(saved)).padStart(4)} ±${(100 * sd(saved)).toFixed(1)}  same-request ${pc(avg(on.map((r) => r.identity))).padStart(4)}  diverged ${pc(avg(on.map((r) => r.divergence))).padStart(4)}  ` +
        `fail ${pc(avg(on.map(fails)))}/${pc(avg(off.map(fails)))}  queued→done p50 ${s(pct(totalsOn, 0.5))}/${s(pct(totalsOff, 0.5))} p95 ${s(pct(totalsOn, 0.95))}/${s(pct(totalsOff, 0.95))}  shareP95 ${s(pct(on.flatMap((r) => r.shareMs), 0.95))}` +
        `${bf.length ? `  backfill hits ${pc(avg(bf.map((b) => b.hits / Math.max(1, b.tasks))))}` : ""}  server ${avg(on.map(month)).toFixed(1)}¢/mo  ` +
        Object.entries(jobs).map(([j, v]) => `${j} ${pc(avg(v))}`).join(" ") +
        (failMix.size ? `  fails ${[...failMix].map(([k, v]) => `${k}:${v}`).join(",")}` : "") +
        `  waiters≤${Math.max(...on.map((r) => r.server.maxWaiters))}  unread answers ${pc(avg(on.map((r) => r.unread)))}`,
    );
    const violations = new Set(on.flatMap((r) => r.violations.map((v) => v.split(" ").slice(0, 7).join(" "))));
    const liveness = new Set(on.flatMap((r) => r.liveness));
    for (const v of violations) console.log(`    ✗ ${v}`);
    for (const l of liveness) console.log(`    ✗ liveness: ${l}`);
    if (violations.size || liveness.size) broken++;
  }
}
console.log(`\n${worlds.length} worlds × ${variants.length} variants × ${seeds} seeds; ${broken ? `${broken} runs broke an invariant` : "no invariant broken"}`);
