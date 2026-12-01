// node scripts/share-sim/config.ts [--seeds N]
// Part 3 (plan 320 §5b): synced filters and category forwards run on every device, but their effects outside the app
// must happen once per account. Compares "today" (each device acts on its own) with the plan's rules (forwards claimed
// once in the object, a home device when the object can't be reached, catch-up mailbox actions checked first), across
// sleeping, crashing and unreachable worlds. Counts forwards sent twice, forwards never sent, forward delays, and
// archives re-applied after the person moved a message back to the Inbox.
import { DAY, HOUR, MIN, Rng, SEC, Sim, type Window, within } from "./core.ts";

type Strategy = "today" | "plan" | "plan+outbox";
interface Dev {
  name: string;
  sleeps: Window[];
  crashes: number[];
  home: boolean; // the forward's home device
}
interface World {
  name: string;
  about: string;
  devices: Dev[];
  /** the object unreachable */
  outages: Window[];
  days: number;
  perDay: number;
  /** share of mail the filter matches (archive + file + forward) */
  matchRate: number;
  /** of archived matches, the share the person moves back to the Inbox, and when (after arrival) */
  restoreRate: number;
}

const LEASE = 10 * MIN;
const NOTICE = 10 * SEC;
const UNREACHABLE_WAIT = 15 * MIN;
const CATCH_UP = 10 * MIN;

function run(w: World, strategy: Strategy, seed: number) {
  const sim = new Sim(seed);
  const rng = new Rng(seed * 13 + 5);
  const up = (d: Dev) => !within(d.sleeps, sim.now) && !d.crashes.some((c) => sim.now >= c && sim.now < c + MIN);
  const objectUp = () => !within(w.outages, sim.now);
  // the object's once-records
  const once = new Map<string, { state: "held" | "done"; holder: string; until: number }>();
  // the world: what's been sent, what the mailbox looks like
  const sends = new Map<string, number[]>(); // message → send times
  const inInbox = new Map<string, boolean>();
  const restoredAt = new Map<string, number>();
  let reArchived = 0;
  const eligible: { id: string; at: number }[] = [];
  const ingested = new Map<string, Set<string>>();
  // plan+outbox: done-records a device couldn't write while the object was down, sent when it's back
  const outbox = new Map<string, string[]>();
  const record = (d: Dev, key: string) => {
    if (objectUp()) once.set(key, { state: "done", holder: d.name, until: Infinity });
    else if (strategy === "plan+outbox") (outbox.get(d.name) ?? outbox.set(d.name, []).get(d.name)!).push(key);
  };
  const flushOutbox = (d: Dev) => {
    if (!objectUp() || !up(d)) return;
    for (const key of outbox.get(d.name) ?? []) if (!once.has(key) || once.get(key)!.state !== "done") once.set(key, { state: "done", holder: d.name, until: Infinity });
    outbox.set(d.name, []);
  };

  const send = (msg: string) => {
    const xs = sends.get(msg) ?? [];
    xs.push(sim.now);
    sends.set(msg, xs);
  };
  const archive = (msg: string) => {
    if (restoredAt.has(msg) && sim.now > restoredAt.get(msg)! && !inInbox.get(msg)) return; // already out
    if (restoredAt.has(msg) && sim.now > restoredAt.get(msg)!) reArchived++;
    inInbox.set(msg, false);
  };

  /** a device sees a message: runs the filter's mailbox action and its forward */
  const ingest = (d: Dev, msg: string, arrivedAt: number) => {
    const seen = ingested.get(msg) ?? new Set();
    if (seen.has(d.name)) return;
    seen.add(d.name);
    ingested.set(msg, seen);
    const catchUp = sim.now - arrivedAt > CATCH_UP;
    // --- the mailbox action (archive)
    if (strategy === "today") archive(msg);
    else if (!catchUp) {
      archive(msg);
      record(d, `arch:${msg}`);
    } else if (objectUp() && !once.has(`arch:${msg}`)) {
      archive(msg);
      record(d, `arch:${msg}`);
    }
    // --- the forward (only new mail: plan 116 never forwards mail older than 3 days)
    if (sim.now - arrivedAt > 3 * DAY) return;
    if (strategy === "today") {
      sim.after(NOTICE, () => up(d) && send(msg));
      return;
    }
    void forwardOnce(d, msg, arrivedAt);
  };

  const forwardOnce = async (d: Dev, msg: string, arrivedAt: number): Promise<void> => {
    const key = `fwd:${msg}`;
    const deadline = sim.now + UNREACHABLE_WAIT;
    for (;;) {
      if (!up(d)) return; // asleep or crashed: the next device (or this one on wake) takes it
      if (objectUp()) {
        const cur = once.get(key);
        if (cur?.state === "done") return;
        if (cur?.state === "held" && cur.until > sim.now && cur.holder !== d.name) return; // another device has it
        once.set(key, { state: "held", holder: d.name, until: sim.now + LEASE });
        await sim.sleep(NOTICE);
        if (!up(d)) return; // crashed in the 10 s: the lease lapses, another device takes it
        // a device taking over checks the Sent folder for the forward's id before sending
        if (!sends.has(msg)) send(msg);
        // crash between send and done: the record stays held, the next claimer finds it in Sent
        if (!up(d)) return;
        record(d, key);
        return;
      }
      if (sim.now >= deadline) {
        if (d.home && !sends.has(msg)) send(msg); // only the home device sends without a check
        return;
      }
      await sim.sleep(MIN);
    }
    void arrivedAt;
  };

  for (const o of w.outages) sim.at(o.to + 1, () => w.devices.forEach(flushOutbox));
  // mail
  const n = w.days * w.perDay;
  for (let i = 0; i < n; i++) {
    const at = Math.floor(i / w.perDay) * DAY + 7 * HOUR + rng.int(14 * HOUR);
    if (!rng.chance(w.matchRate)) continue;
    const id = `m${i}`;
    inInbox.set(id, true);
    eligible.push({ id, at });
    // the person restores some archived bills to the Inbox, on whichever device, 10 min to 6 h later
    if (rng.chance(w.restoreRate)) {
      const t = at + 10 * MIN + rng.int(6 * HOUR);
      sim.at(t, () => {
        restoredAt.set(id, t);
        inInbox.set(id, true);
      });
    }
    for (const d of w.devices) {
      const delay = 2 * SEC + rng.int(5 * SEC);
      sim.at(at + delay, () => {
        if (up(d)) ingest(d, id, at);
        else pendingFor(d).push({ id, at });
      });
    }
  }
  const pending = new Map<string, { id: string; at: number }[]>();
  const pendingFor = (d: Dev) => pending.get(d.name) ?? (pending.set(d.name, []), pending.get(d.name)!);
  // catch-up on wake: everything that arrived meanwhile, and forwards a crashed holder left behind
  for (const d of w.devices) {
    for (const s of d.sleeps) sim.at(s.to + 1, () => flushAndRetry(d));
    for (const c of d.crashes) sim.at(c + MIN + 1, () => flushAndRetry(d));
  }
  const flushAndRetry = (d: Dev) => {
    const list = pendingFor(d);
    pending.set(d.name, []);
    for (const m of list) ingest(d, m.id, m.at);
    flushOutbox(d);
    if (strategy !== "today") {
      // a lease a dead holder left: whoever claims next sends (Sent is checked first)
      for (const e of eligible) {
        const cur = once.get(`fwd:${e.id}`);
        if (cur?.state === "held" && cur.until <= sim.now && sim.now - e.at < 3 * DAY) void forwardOnce(d, e.id, e.at);
      }
    }
  };
  // a sweep every 10 min on each awake device for leases left behind (in the app: on the forward queue's timer)
  for (let t = 0; t < (w.days + 1) * DAY; t += 10 * MIN) {
    sim.at(t, () => {
      for (const d of w.devices) flushOutbox(d);
      if (strategy === "today") return;
      for (const d of w.devices) {
        if (!up(d)) continue;
        for (const e of eligible) {
          if (sim.now - e.at > 3 * DAY || !ingested.get(e.id)?.has(d.name)) continue;
          const cur = once.get(`fwd:${e.id}`);
          if (cur?.state === "held" && cur.until <= sim.now) void forwardOnce(d, e.id, e.at);
        }
      }
    });
  }

  return sim.run((w.days + 4) * DAY).then(() => {
    let dup = 0;
    let missed = 0;
    const delays: number[] = [];
    for (const e of eligible) {
      const xs = sends.get(e.id) ?? [];
      if (xs.length > 1) dup++;
      if (xs.length === 0) missed++;
      else delays.push(Math.min(...xs) - e.at);
    }
    delays.sort((a, b) => a - b);
    const p = (q: number) => (delays.length ? delays[Math.min(delays.length - 1, Math.floor(q * delays.length))]! : 0);
    const restored = restoredAt.size;
    return { eligible: eligible.length, dup, missed, p50: p(0.5), p95: p(0.95), reArchived, restored };
  });
}

const mac = (name: string, extra: Partial<Dev> = {}): Dev => ({ name, sleeps: [], crashes: [], home: false, ...extra });
const nights = (days: number, from = 23, to = 31) => Array.from({ length: days }, (_, d) => ({ from: d * DAY + from * HOUR, to: d * DAY + to * HOUR }));
const base = { days: 14, perDay: 80, matchRate: 0.2, restoreRate: 0.1, outages: [] as Window[] };
const WORLDS: World[] = [
  { name: "twins", about: "two Macs, always on", ...base, devices: [mac("desktop", { home: true }), mac("laptop")] },
  { name: "sleeper", about: "the laptop sleeps nights and three whole days, then catches up", ...base, devices: [mac("desktop", { home: true }), mac("laptop", { sleeps: [...nights(14), { from: 3 * DAY, to: 6 * DAY }] })] },
  { name: "home-asleep", about: "the forward's home device is the one that sleeps nights", ...base, devices: [mac("desktop"), mac("laptop", { home: true, sleeps: nights(14) })] },
  { name: "crashy", about: "the desktop crashes every 90 minutes, sometimes mid-forward", ...base, devices: [mac("desktop", { home: true, crashes: Array.from({ length: 14 * 16 }, (_, i) => i * 90 * MIN + 7 * MIN) }), mac("laptop")] },
  { name: "object-down", about: "the object is unreachable for 2 hours every day", ...base, devices: [mac("desktop", { home: true }), mac("laptop")], outages: Array.from({ length: 14 }, (_, d) => ({ from: d * DAY + 10 * HOUR, to: d * DAY + 12 * HOUR })) },
  { name: "down-home-asleep", about: "the object is down while the home device sleeps", ...base, devices: [mac("desktop", { sleeps: nights(14, 9, 18) }), mac("laptop", { home: true, sleeps: nights(14, 20, 32) })], outages: Array.from({ length: 14 }, (_, d) => ({ from: d * DAY + 9 * HOUR, to: d * DAY + 13 * HOUR })) },
  { name: "three", about: "three devices: desktop, sleeping laptop, a tablet awake 2 h a day", ...base, devices: [mac("desktop", { home: true }), mac("laptop", { sleeps: nights(14) }), mac("tablet", { sleeps: nights(14, 9, 31) })] },
];

const args = process.argv.slice(2);
const seeds = Number(args[args.indexOf("--seeds") + 1] || 10);
const s = (ms: number) => (ms < 120_000 ? `${(ms / 1000).toFixed(0)}s` : `${(ms / 60_000).toFixed(0)}min`);
console.log(`Part 3, once per account: forwards and archives, ${seeds} seeds per world (a fifth of mail matches a filter that archives, files and forwards; a tenth of those the person moves back to the Inbox)`);
let problems = 0;
for (const w of WORLDS) {
  console.log(`\n${w.name}: ${w.about}`);
  for (const strategy of ["today", "plan", "plan+outbox"] as const) {
    let e = 0;
    let dup = 0;
    let missed = 0;
    let re = 0;
    let restored = 0;
    const p50: number[] = [];
    const p95: number[] = [];
    for (let seed = 1; seed <= seeds; seed++) {
      const r = await run(w, strategy, seed * 101);
      e += r.eligible;
      dup += r.dup;
      missed += r.missed;
      re += r.reArchived;
      restored += r.restored;
      p50.push(r.p50);
      p95.push(r.p95);
    }
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    if (strategy === "plan+outbox" && (dup > 0 || missed > 0 || re > 0)) problems++;
    console.log(
      `  ${strategy.padEnd(11)} forwards ${e}  sent twice ${dup} (${((100 * dup) / e).toFixed(1)}%)  never sent ${missed}  delay p50 ${s(avg(p50))} p95 ${s(avg(p95))}  re-archived after a restore ${re} of ${restored}`,
    );
  }
}
console.log(problems ? `\n${problems} world(s) where the plan's rules still sent twice, lost a forward or re-archived` : "\nthe plan's rules: no forward sent twice, none lost, no restore undone");
