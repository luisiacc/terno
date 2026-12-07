// node scripts/share-sim/acts.ts [--seeds N]
// Part 2's rules (plan 320 §5) for the person's acts (Done, Later, Reopen) on the event loop: pushes and pulls travel
// with their own delays, devices act while offline (several at once, on the same items), a new device acts before it
// has ever heard the server's time (its clock a day behind, or a day ahead), and clocks jump after calibration (a dead
// battery, a manual change). The object keeps the act with the newest hybrid logical clock. Measured by the winning
// act's id: items whose final act isn't the person's last one, and items the devices disagree on at the end.
import { DAY, HOUR, MIN, Rng, SEC, Sim } from "./core.ts";

type State = "open" | "done" | "later";
interface Hlc {
  l: number;
  c: number;
  by: string;
}
const newer = (a: Hlc, b: Hlc) => a.l > b.l || (a.l === b.l && (a.c > b.c || (a.c === b.c && a.by > b.by)));
interface Act {
  id: number;
  item: number;
  state: State;
  hlc: Hlc;
  realAt: number;
  /** the device's raw clock when it acted */
  raw: number;
  /** stamped while the device didn't know its offset (never contacted, or its clock jumped since) */
  provisional: boolean;
  /** the monotonic clock when it was made, in this process (lost on a restart) */
  mono: number | null;
  /** times the object refused it */
  refusals: number;
}

interface Variant {
  name: string;
  /** the clock's wall time: the device's own, or corrected by the server's */
  offset: boolean;
  /** provisional acts are restamped with the learned offset before they're pushed */
  restampOutgoing: boolean;
  /** ...and the device's own copy and its clock are restamped with them (review 2026-12-01) */
  restampLocal: boolean;
  /** the object refuses an act more than 5 minutes past its own clock; the device relearns and restamps */
  refuseFuture: boolean;
  /** the device notices its wall clock jumping against its monotonic clock and treats its offset as unknown */
  jumpDetect: boolean;
  clamp: boolean;
  rollback: boolean;
  /** draft 9 (Gemini): restamp a provisional act from the monotonic clock (the server's time now, less the monotonic
   *  time since the act); after a restart, when that's lost, at the server's time now */
  monoRestamp: boolean;
  /** draft 10 (Fable's second round): a plain hybrid clock on the server-corrected wall time, the offset learned from
   *  every response (pairing is the first), no provisional acts, no jump detection; a stamp the object refuses as
   *  more than 5 minutes ahead is restamped at the server's time and sent again */
  simpleClock: boolean;
}
interface DeviceSpec {
  name: string;
  skewMs: number;
  /** clock jumps after setup: from `at`, the skew becomes `skew` */
  jumps?: { at: number; skew: number }[];
  offline: { from: number; to: number }[];
  joinAt: number;
  /** the app restarts at these times (the monotonic clock's anchor is lost) */
  restarts?: number[];
}

function run(seed: number, v: Variant, specs: DeviceSpec[], items: number, days: number, actsPerDay: number) {
  const sim = new Sim(seed);
  const rng = new Rng(seed * 7 + 1);
  const server = new Map<number, Act>();
  const history = new Map<number, Act[]>();
  const last = new Map<number, Act>();
  let actId = 0;
  /** acts the object refused 30 times: draft 8's restamp from the raw clock loops when the clock was corrected offline */
  let dropped = 0;
  const devs = specs.map((spec) => ({ spec, clock: { l: 0, c: 0 }, items: new Map<number, Act>(), outbox: [] as Act[], offset: null as number | null, bootAt: 0 }));
  type D = (typeof devs)[number];
  const skew = (d: D) => {
    let s = d.spec.skewMs;
    for (const j of d.spec.jumps ?? []) if (sim.now >= j.at) s = j.skew;
    return s;
  };
  const online = (d: D) => sim.now >= d.spec.joinAt && !d.spec.offline.some((w) => sim.now >= w.from && sim.now < w.to);
  const raw = (d: D) => sim.now + skew(d);
  const wall = (d: D) => raw(d) - (v.offset && d.offset !== null ? d.offset : 0);
  const tick = (d: D, seen?: Hlc): Hlc => {
    const w = wall(d);
    const p = d.clock;
    const s = seen ?? { l: -1, c: 0, by: "" };
    const l = Math.max(p.l, w, s.l);
    const c = l === p.l && l === s.l ? Math.max(p.c, s.c) + 1 : l === p.l ? p.c + 1 : l === s.l ? s.c + 1 : 0;
    d.clock = { l, c };
    return { l, c, by: d.spec.name };
  };
  const lat = () => Math.max(20, rng.lognormal(150, 1.0));
  /** any response carries the server's time: the device learns its offset (±300 ms of noise) */
  const learn = (d: D) => {
    d.offset = skew(d) + (rng.next() - 0.5) * 600;
  };
  /** the corrected wall time of a provisional act: the raw clock less the offset (draft 8), or from the monotonic
   *  clock (draft 9: the server's time now less the time since the act; at the server's time after a restart) */
  const stampOf = (d: D, a: Act) => {
    if (!v.monoRestamp) return a.raw - d.offset!;
    const serverNow = raw(d) - d.offset!;
    return a.mono !== null && a.mono >= d.bootAt ? serverNow - (sim.now - a.mono) : serverNow;
  };
  /** restamp provisional acts with the offset now known; with restampLocal, the device's own copy and clock too */
  const restamp = (d: D) => {
    if (!v.restampOutgoing || d.offset === null) return;
    for (const a of d.outbox) {
      if (!a.provisional) continue;
      a.hlc = { ...a.hlc, l: stampOf(d, a) };
      a.provisional = false;
    }
    if (v.restampLocal) {
      for (const [item, a] of d.items) if (a.provisional || d.outbox.some((o) => o.id === a.id)) d.items.set(item, d.outbox.find((o) => o.id === a.id) ?? { ...a, hlc: { ...a.hlc, l: stampOf(d, a) }, provisional: false });
      let top = wall(d);
      for (const a of d.items.values()) top = Math.max(top, a.hlc.l);
      d.clock = { l: top, c: 0 };
    }
  };
  for (const d of devs) {
    // pairing is a contact: a device that can sync has heard the server's time
    if (v.simpleClock) sim.at(d.spec.joinAt, () => learn(d));
    for (const t of d.spec.restarts ?? []) sim.at(t, () => (d.bootAt = sim.now));
    for (const j of d.spec.jumps ?? []) {
      sim.at(j.at, () => {
        if (v.jumpDetect) d.offset = null; // the wall clock moved against the monotonic one: the offset is unknown again
      });
    }
  }
  const push = (d: D) => {
    if (!online(d) || !d.outbox.length) return;
    if (v.restampOutgoing && d.offset === null && d.outbox.some((a) => a.provisional)) {
      // learn the offset first (any response carries it), then restamp and push
      sim.after(2 * lat(), () => {
        if (!online(d)) return;
        learn(d);
        push(d);
      });
      return;
    }
    restamp(d);
    const batch = d.outbox;
    d.outbox = [];
    sim.after(lat(), () => {
      const refused: Act[] = [];
      for (const a0 of batch) {
        let a = a0;
        if (v.refuseFuture && a.hlc.l > sim.now + 5 * MIN) {
          if (v.simpleClock) {
            // restamped at the server's time with increasing counters in their original order (Gemini: keeping each
            // act's own counter could give two refused acts the same stamp)
            a.refusals++;
            refused.push(a);
            continue;
          }
          if (++a.refusals < 30) refused.push(a); // past 30, the simulation calls it stuck
          else dropped++;
          continue;
        }
        if (v.clamp && a.hlc.l > sim.now + 5 * MIN) a = { ...a, hlc: { ...a.hlc, l: sim.now + 5 * MIN } };
        const cur = server.get(a.item);
        if (!cur || newer(a.hlc, cur.hlc)) {
          server.set(a.item, a);
          (history.get(a.item) ?? history.set(a.item, []).get(a.item)!).push(a);
        }
      }
      sim.after(lat(), () => {
        if (!online(d)) {
          d.outbox.push(...refused);
          return;
        }
        learn(d);
        if (refused.length) {
          // refused as from the future: relearned the offset; restamp them (and the local copy) and send again
          if (v.simpleClock) {
            refused.sort((x, y) => (newer(x.hlc, y.hlc) ? 1 : -1));
            refused.forEach((a, i) => (a.hlc = { l: sim.now, c: i + 1, by: a.hlc.by }));
            for (const a of refused) if (d.items.get(a.item)?.id === a.id) d.items.set(a.item, a);
            let top = wall(d);
            for (const a of d.items.values()) top = Math.max(top, a.hlc.l);
            d.clock = { l: Math.min(top, sim.now + 5 * MIN), c: 0 };
          }
          for (const a of refused) a.provisional = !v.simpleClock;
          d.outbox.push(...refused);
          push(d);
        }
      });
    });
  };
  const pull = (d: D) => {
    if (!online(d)) return;
    sim.after(lat(), () => {
      const snapshot = [...server.values()].map((a) => (v.rollback && rng.chance(0.05) ? rng.pick(history.get(a.item)!) : a));
      sim.after(lat(), () => {
        if (!online(d)) return;
        learn(d);
        restamp(d);
        for (const a of snapshot) {
          const mine = d.items.get(a.item);
          if (!mine || newer(a.hlc, mine.hlc)) {
            d.items.set(a.item, a);
            tick(d, a.hlc);
          }
        }
      });
    });
  };

  for (let i = 0; i < days * actsPerDay; i++) {
    const t = rng.int(days * DAY);
    sim.at(t, () => {
      const usable = devs.filter((d) => sim.now >= d.spec.joinAt);
      if (!usable.length) return;
      const d = rng.pick(usable);
      pull(d);
      sim.after(rng.int(4 * SEC), () => {
        const item = rng.int(items);
        const provisional = v.offset && !v.simpleClock && d.offset === null;
        const act: Act = { id: ++actId, item, state: rng.pick(["done", "later", "open"] as const), hlc: tick(d), realAt: sim.now, raw: raw(d), provisional, mono: sim.now, refusals: 0 };
        d.items.set(item, act);
        d.outbox.push(act);
        const prev = last.get(item);
        if (!prev || act.realAt >= prev.realAt) last.set(item, act);
        sim.after(2 * SEC, () => push(d));
      });
    });
  }
  for (const d of devs) for (const w of d.spec.offline) sim.at(w.to + 1, () => (push(d), pull(d)));
  return sim.run(days * DAY + HOUR).then(async () => {
    for (const d of devs) d.spec.offline = [];
    for (let round = 0; round < 3; round++) {
      for (const d of devs) push(d);
      await sim.run(sim.now + MIN);
      for (const d of devs) pull(d);
      await sim.run(sim.now + MIN);
    }
    let wrong = 0;
    let disagree = 0;
    const stuck = devs.reduce((n, d) => n + d.outbox.length, 0) + dropped;
    for (const [item, a] of last) {
      if (server.get(item)?.id !== a.id) wrong++;
      if (new Set(devs.map((d) => d.items.get(item)?.id)).size > 1) disagree++;
    }
    return { wrong, disagree, n: last.size, stuck };
  });
}

const offlineDays = (...days: number[]) => days.map((d) => ({ from: d * DAY + 8 * HOUR, to: d * DAY + 20 * HOUR }));
const base: DeviceSpec[] = [
  { name: "desktop", skewMs: 0, offline: offlineDays(4), joinAt: 0 },
  { name: "laptop", skewMs: DAY, offline: offlineDays(2, 3, 4, 7), joinAt: 0 }, // a day ahead, offline with the desktop on day 4
  { name: "phone", skewMs: -3 * MIN, offline: offlineDays(4, 7), joinAt: 0 },
];
const WORLDS: { name: string; about: string; devices: DeviceSpec[] }[] = [
  {
    name: "new-behind",
    about: "a new device a day behind acts offline before it ever reaches the server",
    devices: [...base, { name: "late-mac", skewMs: -DAY, offline: [{ from: 9 * DAY, to: 9 * DAY + 22 * HOUR }], joinAt: 9 * DAY + 3 * HOUR }],
  },
  {
    name: "new-ahead",
    about: "a new device a day ahead acts offline before it ever reaches the server",
    devices: [...base, { name: "late-mac", skewMs: DAY, offline: [{ from: 9 * DAY, to: 9 * DAY + 22 * HOUR }], joinAt: 9 * DAY + 3 * HOUR }],
  },
  {
    name: "jumps",
    about: "after calibration, the desktop's clock jumps a day ahead for a day, the phone's a day behind for good, both acting offline after",
    devices: [
      { name: "desktop", skewMs: 0, jumps: [{ at: 6 * DAY, skew: DAY }, { at: 7 * DAY, skew: 0 }], offline: [...offlineDays(4), { from: 6 * DAY, to: 6 * DAY + 20 * HOUR }], joinAt: 0 },
      { name: "laptop", skewMs: 0, offline: offlineDays(2, 3), joinAt: 0 },
      { name: "phone", skewMs: 0, jumps: [{ at: 8 * DAY, skew: -DAY }], offline: [{ from: 8 * DAY, to: 9 * DAY + 12 * HOUR }], joinAt: 0 },
    ],
  },
  {
    name: "ntp-fix",
    about: "the desktop's clock jumps a day ahead while offline, it acts, and macOS corrects the clock before Terno reconnects (Gemini)",
    devices: [
      { name: "desktop", skewMs: 0, jumps: [{ at: 6 * DAY, skew: DAY }, { at: 6 * DAY + 19 * HOUR, skew: 0 }], offline: [...offlineDays(4), { from: 6 * DAY, to: 6 * DAY + 20 * HOUR }], joinAt: 0 },
      { name: "laptop", skewMs: 0, offline: offlineDays(2, 3), joinAt: 0 },
      { name: "phone", skewMs: 0, offline: offlineDays(4, 7), joinAt: 0 },
    ],
  },
  {
    name: "ntp-fix-restart",
    about: "the same, and the app restarts before it reconnects (the monotonic anchor is lost)",
    devices: [
      { name: "desktop", skewMs: 0, jumps: [{ at: 6 * DAY, skew: DAY }, { at: 6 * DAY + 19 * HOUR, skew: 0 }], offline: [...offlineDays(4), { from: 6 * DAY, to: 6 * DAY + 20 * HOUR }], joinAt: 0, restarts: [6 * DAY + 19 * HOUR + 30 * MIN] },
      { name: "laptop", skewMs: 0, offline: offlineDays(2, 3), joinAt: 0 },
      { name: "phone", skewMs: 0, offline: offlineDays(4, 7), joinAt: 0 },
    ],
  },
];
const V = (name: string, f: Partial<Variant>): Variant => ({ name, offset: false, restampOutgoing: false, restampLocal: false, refuseFuture: false, jumpDetect: false, clamp: false, rollback: false, ...f });
const VARIANTS: Variant[] = [
  V("device clock", {}),
  V("device clock + server clamp", { clamp: true }),
  V("draft 7: offset, outgoing restamped", { offset: true, restampOutgoing: true }),
  V("+ local copy and clock restamped", { offset: true, restampOutgoing: true, restampLocal: true }),
  V("+ future refused + jumps noticed", { offset: true, restampOutgoing: true, restampLocal: true, refuseFuture: true, jumpDetect: true }),
  V("the same + rollback server", { offset: true, restampOutgoing: true, restampLocal: true, refuseFuture: true, jumpDetect: true, rollback: true }),
  V("draft 9: + monotonic restamp", { offset: true, restampOutgoing: true, restampLocal: true, refuseFuture: true, jumpDetect: true, monoRestamp: true }),
  V("draft 9 + rollback server", { offset: true, restampOutgoing: true, restampLocal: true, refuseFuture: true, jumpDetect: true, monoRestamp: true, rollback: true }),
  V("draft 10: plain hybrid clock, refused → now", { offset: true, refuseFuture: true, simpleClock: true }),
  V("draft 10 + rollback server", { offset: true, refuseFuture: true, simpleClock: true, rollback: true }),
];

const args = process.argv.slice(2);
const seeds = Number(args[args.indexOf("--seeds") + 1] || 20);
const only = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--seeds");
console.log(`acts (Part 2): 60 acts a day for 10 days on 30 items, ${seeds} seeds; judged by the winning act's id`);
for (const w of WORLDS.filter((x) => !only.length || only.includes(x.name))) {
  console.log(`\n${w.name}: ${w.about}`);
  for (const v of VARIANTS) {
    let wrong = 0;
    let dis = 0;
    let n = 0;
    let stuck = 0;
    for (let seed = 1; seed <= seeds; seed++) {
      const r = await run(seed * 31, v, w.devices.map((d) => ({ ...d, offline: [...d.offline] })), 30, 10, 60);
      wrong += r.wrong;
      dis += r.disagree;
      n += r.n;
      stuck += r.stuck;
    }
    console.log(`  ${v.name.padEnd(38)} final act isn't the person's last ${((100 * wrong) / n).toFixed(1)}%   devices disagree ${((100 * dis) / n).toFixed(1)}%   acts stuck ${stuck}`);
  }
}
