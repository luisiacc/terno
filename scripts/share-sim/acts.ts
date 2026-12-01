// node scripts/share-sim/acts.ts [--seeds N]
// Part 2's rules (plan 320 §5) for the person's acts (Done, Later, Reopen) on the event loop: pushes and pulls travel
// with their own delays, devices act while offline (several at once, on the same items), a device can act before it
// has ever heard the server's time, and the object keeps the act with the newest hybrid logical clock. Measures, by the
// winning act's id: items whose final act isn't the person's last one, and items the devices disagree on at the end.
import { DAY, HOUR, MIN, Rng, SEC, Sim } from "./core.ts";

type State = "open" | "done" | "later";
interface Hlc {
  l: number;
  c: number;
  by: string;
}
const newer = (a: Hlc, b: Hlc) => a.l > b.l || (a.l === b.l && (a.c > b.c || (a.c === b.c && a.by > b.by)));
interface Act {
  /** stamped before the device knew the server's offset: its raw device time, corrected at push (serverOffsetLate) */
  uncalibrated?: number;
  id: number;
  item: number;
  state: State;
  hlc: Hlc;
  realAt: number;
}

interface Variant {
  name: string;
  wall: "device" | "serverOffset" | "serverOffsetLate";
  clamp: boolean;
  rollback: boolean;
}
interface DeviceSpec {
  name: string;
  skewMs: number;
  /** offline windows */
  offline: { from: number; to: number }[];
  joinAt: number;
}

function run(seed: number, v: Variant, specs: DeviceSpec[], items: number, days: number, actsPerDay: number) {
  const sim = new Sim(seed);
  const rng = new Rng(seed * 7 + 1);
  const server = new Map<number, Act>();
  const history = new Map<number, Act[]>();
  const last = new Map<number, Act>(); // the person's last decision per item, by real time
  let actId = 0;
  const devs = specs.map((spec) => ({ spec, clock: { l: 0, c: 0 }, items: new Map<number, Act>(), outbox: [] as Act[], offset: null as number | null }));
  type D = (typeof devs)[number];
  const online = (d: D) => sim.now >= d.spec.joinAt && !d.spec.offline.some((w) => sim.now >= w.from && sim.now < w.to);
  const wall = (d: D) => sim.now + d.spec.skewMs - (v.wall !== "device" && d.offset !== null ? d.offset : 0);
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
  /** a response reaching the device: it learns the server's time (with up to ±300 ms of noise) */
  const learn = (d: D) => {
    d.offset = d.spec.skewMs + (rng.next() - 0.5) * 600;
  };
  const push = (d: D) => {
    if (!online(d) || !d.outbox.length) return;
    if (v.wall === "serverOffsetLate" && d.offset === null) {
      // learn the offset first (any response carries it), then push
      sim.after(2 * lat(), () => {
        if (!online(d)) return;
        learn(d);
        push(d);
      });
      return;
    }
    const batch = d.outbox;
    d.outbox = [];
    sim.after(lat(), () => {
      for (const a0 of batch) {
        let a = a0;
        // an act stamped before calibration is corrected with the offset learned since (the skew hasn't moved)
        if (v.wall === "serverOffsetLate" && a.uncalibrated !== undefined && d.offset !== null) a = { ...a, hlc: { ...a.hlc, l: a.uncalibrated - d.offset } };
        if (v.clamp && a.hlc.l > sim.now + 5 * MIN) a = { ...a, hlc: { ...a.hlc, l: sim.now + 5 * MIN } };
        const cur = server.get(a.item);
        if (!cur || newer(a.hlc, cur.hlc)) {
          server.set(a.item, a);
          (history.get(a.item) ?? history.set(a.item, []).get(a.item)!).push(a);
        }
      }
      sim.after(lat(), () => online(d) && learn(d));
    });
  };
  const pull = (d: D) => {
    if (!online(d)) return;
    sim.after(lat(), () => {
      const snapshot = [...server.values()].map((a) => (v.rollback && rng.chance(0.05) ? rng.pick(history.get(a.item)!) : a));
      sim.after(lat(), () => {
        if (!online(d)) return;
        learn(d);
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

  // the person: at each moment they use one device that's up (several devices can be offline at once); the device
  // pulls on focus, the person acts a few seconds later (before the pull may have come back), and the act is pushed
  for (let i = 0; i < days * actsPerDay; i++) {
    const t = rng.int(days * DAY);
    sim.at(t, () => {
      const usable = devs.filter((d) => sim.now >= d.spec.joinAt);
      if (!usable.length) return;
      const d = rng.pick(usable);
      pull(d);
      sim.after(rng.int(4 * SEC), () => {
        const item = rng.int(items);
        const uncal = v.wall !== "device" && d.offset === null ? wall(d) : undefined;
        const act: Act = { id: ++actId, item, state: rng.pick(["done", "later", "open"] as const), hlc: tick(d), realAt: sim.now, ...(uncal !== undefined ? { uncalibrated: uncal } : {}) };
        d.items.set(item, act);
        d.outbox.push(act);
        const prev = last.get(item);
        if (!prev || act.realAt >= prev.realAt) last.set(item, act);
        sim.after(2 * SEC, () => push(d));
      });
    });
  }
  // devices back online push what they did offline
  for (const d of devs) for (const w of d.spec.offline) sim.at(w.to + 1, () => (push(d), pull(d)));
  return sim.run(days * DAY + HOUR).then(async () => {
    // at the end: everyone up, pushes, then pulls twice
    for (const d of devs) d.spec.offline = [];
    for (const d of devs) push(d);
    await sim.run(sim.now + MIN);
    for (const d of devs) pull(d);
    await sim.run(sim.now + MIN);
    for (const d of devs) pull(d);
    await sim.run(sim.now + MIN);
    let wrong = 0;
    let disagree = 0;
    for (const [item, a] of last) {
      if (server.get(item)?.id !== a.id) wrong++;
      if (new Set(devs.map((d) => d.items.get(item)?.id)).size > 1) disagree++;
    }
    return { wrong, disagree, n: last.size };
  });
}

const offlineDays = (...days: number[]) => days.map((d) => ({ from: d * DAY + 8 * HOUR, to: d * DAY + 20 * HOUR }));
const DEVICES: DeviceSpec[] = [
  { name: "desktop", skewMs: 0, offline: offlineDays(4), joinAt: 0 },
  { name: "laptop", skewMs: DAY, offline: offlineDays(2, 3, 4, 7), joinAt: 0 }, // a day ahead, offline together with the desktop on day 4
  { name: "phone", skewMs: -3 * MIN, offline: offlineDays(4, 7), joinAt: 0 },
  // a day behind, offline from the moment it's set up until evening: it acts before it has ever heard the server's time
  { name: "late-mac", skewMs: -DAY, offline: [{ from: 9 * DAY, to: 9 * DAY + 22 * HOUR }], joinAt: 9 * DAY + 3 * HOUR },
];
const VARIANTS: Variant[] = [
  { name: "device clock", wall: "device", clamp: false, rollback: false },
  { name: "device clock + server clamp", wall: "device", clamp: true, rollback: false },
  { name: "server-offset clock", wall: "serverOffset", clamp: false, rollback: false },
  { name: "server-offset, offline acts corrected", wall: "serverOffsetLate", clamp: false, rollback: false },
  { name: "the same + rollback server", wall: "serverOffsetLate", clamp: false, rollback: true },
];

const args = process.argv.slice(2);
const seeds = Number(args[args.indexOf("--seeds") + 1] || 20);
console.log(`acts (Part 2): 60 acts a day for 10 days on 30 items, 4 devices (one a day ahead, one a day behind and acting before it ever reaches the server, three offline together on day 4), ${seeds} seeds`);
for (const v of VARIANTS) {
  let wrong = 0;
  let dis = 0;
  let n = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const r = await run(seed * 31, v, DEVICES.map((d) => ({ ...d, offline: [...d.offline] })), 30, 10, 60);
    wrong += r.wrong;
    dis += r.disagree;
    n += r.n;
  }
  console.log(`  ${v.name.padEnd(32)} final act isn't the person's last ${((100 * wrong) / n).toFixed(1)}%   devices disagree at the end ${((100 * dis) / n).toFixed(1)}%`);
}
