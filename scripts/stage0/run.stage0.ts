/**
 * Plan 320's Stage 0 (§0): two simulated devices, one on SQLite and one on IndexedDB, take the written demo mailbox
 * (plan 292) independently, with their own ids and ingest orders, and run the real background jobs (the backend's
 * workers, limiter and stores) on a simulated clock against a scripted model. Per job and scenario: how many of the
 * second device's live model calls had a twin the other device had already sent (avoidable), and how many open rows
 * (dated items, follow-ups) both devices hold with the same identity.
 *
 *   pnpm exec vitest run --config scripts/stage0/vitest.config.ts [-t <scenario>]
 *   STAGE0_LABEL=before|after (default after): the run's name; with both runs in STAGE0_DIR, RESULTS.txt is written.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { demoCorpusDataset, type MockDataset, type MockMessage } from "../../packages/mock-data/src/index";
import { DEMO_CORPUS_DIR, readCorpusSources } from "../../packages/mock-data/src/demo-corpus/node";
import { afterAll, describe, it } from "vitest";
import { DAY, DEFAULT_DEVICE_SETTINGS, fnv, HOUR, MIN, openDevice, openRows, SEC, type CallRecord, type Device, type DeviceSettings, type OpenRow } from "../../packages/backend/src/test/stage0.fixture";

const LABEL = process.env.STAGE0_LABEL ?? "after";
const OUT_DIR = process.env.STAGE0_DIR ?? join(tmpdir(), "terno-stage0");
const RESULTS = process.env.STAGE0_OUT ?? join(import.meta.dirname, "RESULTS.txt");
/** live days simulated (the corpus's last two weeks: its anchor is its "now") */
const LIVE_DAYS = Number(process.env.STAGE0_DAYS ?? 14);

const { sources } = readCorpusSources(DEMO_CORPUS_DIR);
const dataset: MockDataset = demoCorpusDataset(sources);
const ANCHOR = Date.parse(sources.world.anchor);
const START = ANCHOR - LIVE_DAYS * DAY;
const keyOf = (m: MockMessage) => m.rfcMessageId;

// ─── the settings each scenario varies (drawn from the corpus, so they touch mail that arrives) ───

const liveMail = dataset.messages.filter((m) => m.date >= START);
const bySender = (pick: (m: MockMessage) => boolean) => {
  const n = new Map<string, number>();
  for (const m of liveMail) if (!m.isSent && !m.isSpam && pick(m)) n.set(m.from.email, (n.get(m.from.email) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([e]) => e);
};
const people = bySender((m) => !m.bulk);
const machines = bySender((m) => m.bulk);
/** the owner's sign-off as his sent mail ends, on the account he sends most from */
const signature = (() => {
  const n = new Map<string, number>();
  for (const m of dataset.messages) if (m.isSent) {
    const tail = m.bodyText.trimEnd().split("\n").slice(-3).join("\n");
    n.set(tail, (n.get(tail) ?? 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1])[0]![0];
})();

interface Variation {
  name: string;
  /** what the second device has differently (the first keeps the defaults) */
  b: Partial<DeviceSettings>;
  /** history or a body, not a setting: nothing to sync */
  unsyncable?: boolean;
  noBody?: boolean;
}
const VARIATIONS: Variation[] = [
  { name: "display name", b: { displayName: "Luis" } },
  { name: "language", b: { language: "es" } },
  { name: "signature", b: { signature } },
  { name: "mutes", b: { mutes: [people[0]!, people[3]!, machines[0]!] } },
  { name: "always-shown senders", b: { shown: [machines[1]!, machines[2]!] } },
  { name: "person rules", b: { personRules: [{ email: people[1]!, person: false }, { email: machines[3]!, person: true }] } },
  { name: "What matters words", b: { words: "Bills and payments first. Hide newsletters." } },
  { name: "sync window (sent mail history)", b: { syncWindowDays: 30 }, unsyncable: true },
  { name: "a body fetched on one only", b: {}, unsyncable: true, noBody: true },
];

// ─── scenarios ──────────────────────────────────────────────────────────────

interface Scenario {
  name: string;
  delivery: "push" | "poll";
  /** the second device joins this long after the first */
  joinAfter?: number;
  /** the second device sleeps from START + at, for `for` */
  asleep?: { at: number; for: number };
  zoneB?: string;
  settings?: { a: DeviceSettings; b: DeviceSettings };
  noBodyB?: boolean;
  group: "live" | "varied" | "synced";
}

const SCENARIOS: Scenario[] = [
  { name: "both live, IMAP push", delivery: "push", group: "live" },
  { name: "both live, Gmail 40 s polls", delivery: "poll", group: "live" },
  { name: "one asleep a day, then catching up", delivery: "push", asleep: { at: 4 * DAY + 20 * HOUR, for: DAY }, group: "live" },
  { name: "one added after a week", delivery: "push", joinAfter: 7 * DAY, group: "live" },
  { name: "one in another time zone", delivery: "push", zoneB: "America/New_York", group: "live" },
  ...VARIATIONS.flatMap((v): Scenario[] => {
    const b = { ...DEFAULT_DEVICE_SETTINGS, ...v.b };
    const differing: Scenario = { name: `${v.name}: differing`, delivery: "push", settings: { a: DEFAULT_DEVICE_SETTINGS, b }, noBodyB: v.noBody, group: "varied" };
    return v.unsyncable ? [differing] : [differing, { name: `${v.name}: synced`, delivery: "push", settings: { a: b, b }, group: "synced" }];
  }),
];

// ─── one run ────────────────────────────────────────────────────────────────

interface Snapshot {
  day: number;
  dated: Agreement;
  followups: Agreement;
}
interface Agreement {
  a: number;
  b: number;
  /** 2·|A ∩ B| / (|A| + |B|) by identity (message key, item, text) */
  identity: number;
  /** the same, an unmatched row matched by its fallback identity (message key, kind, due day) */
  withFallback: number;
}
interface RunResult {
  scenario: string;
  group: Scenario["group"];
  calls: CallRecord[];
  snapshots: Snapshot[];
  /** marks still queued at the end (bodies never fetched, held senders) */
  leftA: number;
  leftB: number;
  seconds: number;
}

function agreement(a: readonly OpenRow[], b: readonly OpenRow[]): Agreement {
  const total = a.length + b.length;
  if (!total) return { a: 0, b: 0, identity: 1, withFallback: 1 };
  /** multiset intersection on `key`; the rows of each side left unmatched */
  const match = (x: readonly OpenRow[], y: readonly OpenRow[], key: (r: OpenRow) => string) => {
    const left = new Map<string, number>();
    for (const r of y) left.set(key(r), (left.get(key(r)) ?? 0) + 1);
    const restX: OpenRow[] = [];
    let n = 0;
    for (const r of x) {
      const k = left.get(key(r)) ?? 0;
      if (k) {
        left.set(key(r), k - 1);
        n++;
      } else restX.push(r);
    }
    const restY: OpenRow[] = [];
    for (const r of y) {
      const k = left.get(key(r)) ?? 0;
      if (k) {
        left.set(key(r), k - 1);
        restY.push(r);
      }
    }
    return { n, restX, restY };
  };
  const exact = match(a, b, (r) => r.identity);
  const loose = match(exact.restX, exact.restY, (r) => r.fallback);
  return { a: a.length, b: b.length, identity: (2 * exact.n) / total, withFallback: (2 * (exact.n + loose.n)) / total };
}

/** the moments each device sees each live message: push within seconds, a poll on its own 40 s phase */
function seenAt(device: string, m: MockMessage, delivery: Scenario["delivery"]): number {
  if (delivery === "push") return m.date + 500 + (fnv(`${device}:${keyOf(m)}`) % 2500);
  const phase = (fnv(`poll:${device}`) % 40) * SEC;
  return m.date + ((phase - ((m.date - START) % (40 * SEC)) + 40 * SEC) % (40 * SEC)) + 200;
}

async function run(s: Scenario): Promise<RunResult> {
  const began = Date.now();
  const clock = { now: START - HOUR };
  const calls: CallRecord[] = [];
  let phase = "setup";
  const settings = s.settings ?? { a: DEFAULT_DEVICE_SETTINGS, b: DEFAULT_DEVICE_SETTINGS };
  const joinB = START + (s.joinAfter ?? HOUR);
  const accounts = dataset.accounts.map((_, i) => i);
  const devices: Record<"A" | "B", Device | null> = { A: null, B: null };
  /** a device's first sync: its history (its own order), its settings first, then its account checks */
  const open = async (name: "A" | "B") => {
    const st = name === "A" ? settings.a : settings.b;
    const d = await openDevice(dataset, { name, engine: name === "A" ? "sqlite" : "idb", clock, calls, zone: name === "B" ? s.zoneB : undefined, accountOrder: name === "A" ? accounts : [...accounts].reverse(), phase: () => phase });
    phase = "setup";
    await d.apply(st);
    const history = dataset.messages.filter((m) => m.date < clock.now && m.date >= clock.now - st.syncWindowDays * DAY);
    // A takes each account oldest first, B newest first (a first sync's pages): other ids, other insertion orders
    await d.ingest(name === "A" ? history : [...history].reverse(), { live: false });
    phase = "check";
    await d.synced();
    await d.settle();
    phase = "live";
    devices[name] = d;
    return d;
  };

  // the timeline: each device's deliveries, its catch-up after sleep, and the days' ends
  type Event = { at: number; device: "A" | "B"; messages: MockMessage[]; refetch?: boolean } | { at: number; device: "both"; dayEnd: number };
  const events: Event[] = [];
  const live = dataset.messages.filter((m) => m.date >= START && m.date < START + LIVE_DAYS * DAY);
  for (const device of ["A", "B"] as const) {
    const groups = new Map<number, MockMessage[]>();
    for (const m of live) {
      if (device === "B" && m.date < joinB) continue;
      let at = seenAt(device, m, s.delivery);
      if (device === "B" && s.asleep && at >= START + s.asleep.at && at < START + s.asleep.at + s.asleep.for) at = START + s.asleep.at + s.asleep.for;
      groups.set(at, [...(groups.get(at) ?? []), m]);
    }
    for (const [at, messages] of groups) events.push({ at, device, messages });
  }
  for (let day = 1; day <= LIVE_DAYS; day++) events.push({ at: START + day * DAY - 1, device: "both", dayEnd: day });
  events.sort((x, y) => x.at - y.at || (x.device === "B" ? 1 : 0) - (y.device === "B" ? 1 : 0));
  const noBody = (m: MockMessage) => !!s.noBodyB && !m.isSent && !m.bulk && fnv(`body:${keyOf(m)}`) % 100 < 15;
  const refetches: { at: number; messages: MockMessage[] }[] = [];

  clock.now = START;
  await open("A");
  const snapshots: Snapshot[] = [];
  let leftA = 0;
  let leftB = 0;
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    // the second device appears, takes its first sync, and is live from then
    if (!devices.B && e.at >= joinB) {
      clock.now = joinB;
      await open("B");
    }
    // a body the second device didn't fetch arrives 20 minutes later (opened, or the background fetch)
    while (refetches.length && refetches[0]!.at <= e.at && devices.B) {
      const r = refetches.shift()!;
      clock.now = r.at;
      await devices.B.ingest(r.messages, { live: true });
      leftB = (await devices.B.settle()).left;
    }
    clock.now = e.at;
    if (e.device === "both") {
      const [a, b] = [devices.A!, devices.B];
      leftA = (await a.settle({ list: true })).left;
      if (b && !(s.asleep && e.at >= START + s.asleep.at && e.at < START + s.asleep.at + s.asleep.for)) leftB = (await b.settle({ list: true })).left;
      if (b) {
        const [ra, rb] = [await openRows(a), await openRows(b)];
        snapshots.push({ day: e.dayEnd, dated: agreement(ra.dated, rb.dated), followups: agreement(ra.followups, rb.followups) });
      }
      continue;
    }
    const d = devices[e.device];
    if (!d) continue;
    if (e.device === "B" && s.noBodyB) {
      const missing = e.messages.filter(noBody);
      if (missing.length) refetches.push({ at: e.at + 20 * MIN, messages: missing });
      await d.ingest(e.messages, { live: true, noBody });
    } else await d.ingest(e.messages, { live: true });
    const left = (await d.settle()).left;
    if (e.device === "A") leftA = left;
    else leftB = left;
  }
  for (const d of [devices.A, devices.B]) await d?.stop();
  return { scenario: s.name, group: s.group, calls, snapshots, leftA, leftB, seconds: (Date.now() - began) / 1000 };
}

// ─── the numbers ────────────────────────────────────────────────────────────

const JOBS = ["dated reader", "promise reads (sent)", "promise reads (owed)", "new-mail summaries", "digest", "words matcher"] as const;

interface JobNumbers {
  a: number;
  b: number;
  avoidable: number;
}

/** Per job: each device's calls in `phase`, and how many had a twin the other device sent no later. */
function avoidable(calls: readonly CallRecord[], phase: string): Map<string, JobNumbers> {
  const out = new Map<string, JobNumbers>();
  const first = new Map<string, Map<string, number>>();
  for (const c of calls) {
    const seen = first.get(c.digest) ?? new Map<string, number>();
    if (!seen.has(c.device) || seen.get(c.device)! > c.at) seen.set(c.device, c.at);
    first.set(c.digest, seen);
  }
  for (const c of calls) {
    if (c.phase !== phase) continue;
    const n = out.get(c.job) ?? { a: 0, b: 0, avoidable: 0 };
    if (c.device === "A") n.a++;
    else n.b++;
    const other = first.get(c.digest)?.get(c.device === "A" ? "B" : "A");
    // the twin had left (answered, or being answered) when this one was made
    if (other !== undefined && (other < c.at || (other === c.at && c.device === "B"))) n.avoidable++;
    out.set(c.job, n);
  }
  return out;
}

const pct = (x: number) => (Number.isFinite(x) ? `${(100 * x).toFixed(0)}%` : "–");
/** of the smaller device's calls; a device asking the same twice (a re-read) can count twice, so it's capped at all of them */
const share = (n: JobNumbers | undefined) => (n && Math.min(n.a, n.b) ? Math.min(1, n.avoidable / Math.min(n.a, n.b)) : NaN);
/** steady state: the days after both have been live a full day */
const steady = (r: RunResult) => r.snapshots.slice(2);
const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

function table(results: readonly RunResult[], label: string): string {
  const lines: string[] = [`── ${label} ──`, ""];
  lines.push("Avoidable live calls: the share of the smaller device's live calls whose twin (the same canonical first request) the other device had sent no later.");
  lines.push(`${"scenario".padEnd(44)}${JOBS.map((j) => j.padStart(22)).join("")}`);
  for (const r of results) {
    const by = avoidable(r.calls, "live");
    lines.push(`${r.scenario.padEnd(44)}${JOBS.map((j) => {
      const n = by.get(j);
      return (n ? `${pct(share(n))} (${n.a}/${n.b})` : "–").padStart(22);
    }).join("")}`);
  }
  lines.push("", "The first sync's account checks (backfill), the same way:");
  for (const r of results) {
    const by = avoidable(r.calls, "check");
    lines.push(`${r.scenario.padEnd(44)}${JOBS.map((j) => {
      const n = by.get(j);
      return (n ? `${pct(share(n))} (${n.a}/${n.b})` : "–").padStart(22);
    }).join("")}`);
  }
  lines.push("", "Open-row agreement, steady state (mean of the daily snapshots from day 3): identity / with the fallback identity, rows on A and B at the end.");
  lines.push(`${"scenario".padEnd(44)}${"dated items".padStart(34)}${"follow-ups".padStart(34)}${"queued at end A/B".padStart(20)}`);
  for (const r of results) {
    const s = steady(r);
    const last = r.snapshots.at(-1);
    const cell = (k: "dated" | "followups") => `${pct(mean(s.map((x) => x[k].identity)))} / ${pct(mean(s.map((x) => x[k].withFallback)))} (${last?.[k].a ?? 0}, ${last?.[k].b ?? 0})`.padStart(34);
    lines.push(`${r.scenario.padEnd(44)}${cell("dated")}${cell("followups")}${`${r.leftA}/${r.leftB}`.padStart(20)}`);
  }
  return lines.join("\n");
}

/** The gates (§0), on the scenarios with settings alike: the live ones and the synced variations. */
function gates(all: readonly RunResult[]): string {
  return [gatesOf(all.filter((r) => r.group !== "varied"), "settings alike: the five live scenarios and every synced variation"), gatesOf(all.filter((r) => r.group !== "varied" && !r.scenario.includes("time zone")), "the same without the device in another time zone (§7 accepts that miss)")].join("\n\n");
}

function gatesOf(alike: readonly RunResult[], title: string): string {
  const lines = [`── The gates (${title}) ──`, ""];
  for (const j of JOBS) {
    let sum = 0;
    let base = 0;
    for (const r of alike) {
      const n = avoidable(r.calls, "live").get(j);
      if (!n) continue;
      sum += Math.min(n.avoidable, Math.min(n.a, n.b));
      base += Math.min(n.a, n.b);
    }
    lines.push(`${j.padEnd(24)} ${base ? `${pct(sum / base)} avoidable (${sum} of ${base})` : "no live calls"}  → ${base && sum / base >= 0.6 ? "shared (≥ 60%)" : "not shared (< 60%)"}`);
  }
  const rows = alike.flatMap(steady);
  const agree = mean(rows.flatMap((x) => [x.dated.withFallback, x.followups.withFallback]));
  const exact = mean(rows.flatMap((x) => [x.dated.identity, x.followups.identity]));
  lines.push("", `open-row agreement: ${pct(agree)} with the fallback identity (${pct(exact)} by identity alone) → Part 2 ${agree >= 0.97 ? "passes (≥ 97%)" : "doesn't pass (< 97%)"}`);
  return lines.join("\n");
}

const results: RunResult[] = [];
describe(`Stage 0 (${LABEL})`, () => {
  for (const s of SCENARIOS)
    it(s.name, async () => {
      const r = await run(s);
      results.push(r);
      process.stdout.write(`${s.name}: ${r.calls.length} calls, ${r.seconds.toFixed(0)} s\n`);
    });
  afterAll(() => {
    if (!results.length) return;
    mkdirSync(OUT_DIR, { recursive: true });
    const text = `${table(results, LABEL)}\n\n${gates(results)}\n`;
    writeFileSync(join(OUT_DIR, `${LABEL}.txt`), text);
    writeFileSync(join(OUT_DIR, `${LABEL}.json`), JSON.stringify(results.map((r) => ({ ...r, calls: r.calls.map((c) => [c.device, c.job, c.digest, c.at, c.phase, c.accepted]) }))));
    process.stdout.write(`\n${text}\n`);
    const before = join(OUT_DIR, "before.txt");
    if (LABEL === "after" && results.length === SCENARIOS.length) writeFileSync(RESULTS, `${HEADER}\n\n${existsSync(before) ? `${readFileSync(before, "utf8")}\n\n` : ""}${text}`);
  });
});

const HEADER = `Plan 320, Stage 0: ${new Date().toISOString().slice(0, 10)}. Two devices (A: SQLite, B: IndexedDB through fake-indexeddb) take
the written demo mailbox (plan 292: ${dataset.messages.length} messages, ${dataset.accounts.length} accounts) on their own: A each account
oldest first, B newest first and its accounts in the other order, so ids differ. Each runs the real backend: its
workers, limiter (20 background requests a minute, waited out in simulated time), stores and checks; a model call takes
6 s of the device's time, one after another. ${LIVE_DAYS} live days end at the corpus's anchor; each device's first sync takes
the year before (30 days with the shorter window), then its account checks. Push: each device sees a message 0.5–3 s
after it's sent; polls: each on its own 40 s phase. A scripted model answers every task with an answer its check takes:
whether it notes something, its quote and its day come from the mail (the same on every device), its words from the
request (one request, one answer: what the call cache would give a twin; a different request words it differently 2
times in 3). Avoidable: a live call whose canonical first request the other device had already sent (answered or in
flight). Replies (Reply ready) and categorizing are off: §1.1 leaves them out.

Not simulated faithfully, so not numbered: version skew (two prompt versions during an update), a travelling laptop's
zone changing under it, Outlook. The words matcher is asked what an open What matters shows, once a simulated day (a
person opening it more often asks more, in batches made the same way); it runs only where the person has words, so it
has calls only in the What matters words scenarios.`;
