// node scripts/share-sim/acts.ts
// Part 2's rules (plan 320 §5) for the user's acts (Done, Later, Reopen): hybrid logical clocks, the object keeping the
// newest act per item, devices pulling on wake and focus. Measures convergence and "inversions": items whose final
// state isn't the person's last decision, across clock skew, offline devices, a rolling-back server and a late joiner.
import { DAY, HOUR, MIN, Rng, SEC } from "./core.ts";

type State = "open" | "done" | "later";
interface Hlc {
  l: number;
  c: number;
  by: string;
}
const newer = (a: Hlc, b: Hlc) => a.l > b.l || (a.l === b.l && (a.c > b.c || (a.c === b.c && a.by > b.by)));

interface Rec {
  state: State;
  hlc: Hlc;
  realAt: number; // god view: when the person did it
}

interface Variant {
  name: string;
  /** what a device uses as wall time for its clock */
  wall: "device" | "serverOffset";
  /** the object clamps an act's time to at most its own clock + 5 min */
  clamp: boolean;
  /** the object sometimes serves an older record than it has (a rollback) */
  rollback: boolean;
}

interface DeviceSpec {
  name: string;
  skewMs: number;
  /** when the person uses this device: [from hour, to hour) each day */
  hours: [number, number];
  /** whole days offline */
  offlineDays?: number[];
  joinDay?: number;
}

function run(seed: number, v: Variant, devices: DeviceSpec[], items: number, days: number) {
  const rng = new Rng(seed);
  const server = new Map<number, Rec>();
  const history = new Map<number, Rec[]>(); // for rollbacks
  let lastAct = new Map<number, Rec>(); // god view: the person's last decision per item
  const dev = devices.map((d) => ({ spec: d, clock: { l: 0, c: 0 }, items: new Map<number, Rec>(), outbox: [] as { item: number; rec: Rec }[], offset: 0, knowsOffset: false }));
  const online = (d: (typeof dev)[number], t: number) => t >= (d.spec.joinDay ?? 0) * DAY && !(d.spec.offlineDays ?? []).includes(Math.floor(t / DAY));
  const wall = (d: (typeof dev)[number], t: number) => t + d.spec.skewMs - (v.wall === "serverOffset" && d.knowsOffset ? d.offset : 0);
  const tick = (d: (typeof dev)[number], t: number, seen?: Hlc): Hlc => {
    const w = wall(d, t);
    const prev = d.clock;
    const l = Math.max(prev.l, w, seen?.l ?? 0);
    const c = l === prev.l && l === (seen?.l ?? -1) ? Math.max(prev.c, seen!.c) + 1 : l === prev.l ? prev.c + 1 : l === (seen?.l ?? -1) ? seen!.c + 1 : 0;
    d.clock = { l, c };
    return { l, c, by: d.spec.name };
  };
  const contact = (d: (typeof dev)[number], t: number) => {
    // every response carries the server's time; the device learns its offset (with up to 300 ms of network noise)
    d.offset = d.spec.skewMs + (rng.next() - 0.5) * 600;
    d.knowsOffset = true;
    void t;
  };
  const push = (d: (typeof dev)[number], t: number) => {
    if (!online(d, t)) return;
    contact(d, t);
    for (const { item, rec } of d.outbox) {
      let hlc = rec.hlc;
      if (v.clamp && hlc.l > t + 5 * MIN) hlc = { ...hlc, l: t + 5 * MIN };
      const cur = server.get(item);
      if (!cur || newer(hlc, cur.hlc)) {
        server.set(item, { ...rec, hlc });
        const hs = history.get(item) ?? [];
        hs.push({ ...rec, hlc });
        history.set(item, hs);
      }
    }
    d.outbox = [];
  };
  const pull = (d: (typeof dev)[number], t: number) => {
    if (!online(d, t)) return;
    contact(d, t);
    for (const [item, rec0] of server) {
      let rec = rec0;
      if (v.rollback && rng.chance(0.05)) {
        const hs = history.get(item)!;
        rec = hs[rng.int(hs.length)]!;
      }
      const mine = d.items.get(item);
      if (!mine || newer(rec.hlc, mine.hlc)) {
        d.items.set(item, rec);
        tick(d, t, rec.hlc);
      }
    }
  };

  // the person's days: at each act, they're on whichever device their hours say (if it's online), which pulls on focus first
  const acts: { t: number }[] = [];
  for (let day = 0; day < days; day++) for (let i = 0; i < 30; i++) acts.push({ t: day * DAY + rng.int(DAY) });
  acts.sort((a, b) => a.t - b.t);
  let inversionsByDevice = 0;
  for (const { t } of acts) {
    const hour = Math.floor((t % DAY) / HOUR);
    const d = dev.find((x) => hour >= x.spec.hours[0] && hour < x.spec.hours[1] && t >= (x.spec.joinDay ?? 0) * DAY);
    if (!d) continue;
    pull(d, t); // focus (does nothing offline)
    const item = rng.int(items);
    const state = rng.pick(["done", "later", "open"] as const);
    const rec: Rec = { state, hlc: tick(d, t), realAt: t };
    d.items.set(item, rec);
    d.outbox.push({ item, rec });
    lastAct.set(item, rec);
    push(d, t + 2 * SEC);
  }
  // at the end everyone comes online, pushes, then pulls twice
  const end = days * DAY + HOUR;
  for (const d of dev) d.spec.offlineDays = [];
  for (const d of dev) push(d, end);
  for (const d of dev) pull(d, end + MIN);
  for (const d of dev) pull(d, end + 2 * MIN);

  let inversions = 0;
  let disagreements = 0;
  for (const [item, last] of lastAct) {
    const s = server.get(item);
    if (!s || s.state !== last.state) inversions++;
    const states = new Set(dev.map((d) => d.items.get(item)?.state));
    if (states.size > 1) disagreements++;
  }
  void inversionsByDevice;
  lastAct = new Map();
  return { inversions, disagreements, items: items };
}

const DEVICES: DeviceSpec[] = [
  { name: "desktop", skewMs: 0, hours: [9, 17] },
  { name: "laptop", skewMs: DAY, hours: [17, 23], offlineDays: [2, 3, 6] },
  { name: "phone", skewMs: -3 * MIN, hours: [7, 9] },
  { name: "late-mac", skewMs: -DAY, hours: [23, 24], joinDay: 5, offlineDays: [8] },
];
const VARIANTS: Variant[] = [
  { name: "device clock", wall: "device", clamp: false, rollback: false },
  { name: "device clock + server clamp", wall: "device", clamp: true, rollback: false },
  { name: "server-offset clock", wall: "serverOffset", clamp: false, rollback: false },
  { name: "server-offset + rollback server", wall: "serverOffset", clamp: false, rollback: true },
];

console.log("acts (Part 2): 30 acts a day for 10 days on 40 items, 4 devices (one a day ahead, one a day behind, two offline some days), 20 seeds");
for (const v of VARIANTS) {
  let inv = 0;
  let dis = 0;
  let n = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const r = run(seed * 31, v, DEVICES.map((d) => ({ ...d, offlineDays: [...(d.offlineDays ?? [])] })), 40, 10);
    inv += r.inversions;
    dis += r.disagreements;
    n += r.items;
  }
  console.log(`  ${v.name.padEnd(32)} items not on the person's last decision ${((100 * inv) / n).toFixed(1)}%   devices disagreeing at the end ${((100 * dis) / n).toFixed(1)}%`);
}
