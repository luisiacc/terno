// A world: mail, devices, the account's object, and the events a scenario throws at them. Runs once with sharing and
// once without (same seed), then reports what sharing saved, what it cost, and every invariant it broke.
import { DAY, HOUR, MIN, SEC, Sim, type Window, h } from "./core.ts";
import { Device, type DeviceConfig, Ledger, type Mail, type ModelConfig, type WorldKnobs } from "./device.ts";
import { AccountShare, type EvilConfig, Net, type NetConfig } from "./server.ts";

export interface MailConfig {
  days: number;
  perDay: number;
  /** share of mail that starts a new conversation; the rest answer one of the 40 most recent */
  newThreadRate: number;
  /** bursts: at, count, all with the same timestamp when `tied` (an import, a list blast) */
  bursts?: { at: number; count: number; tied?: boolean }[];
}

export interface WorldConfig {
  name: string;
  about: string;
  mail: MailConfig;
  devices: DeviceConfig[];
  model?: Partial<ModelConfig>;
  net?: Partial<NetConfig>;
  knobs?: Partial<WorldKnobs>;
  evil?: EvilConfig;
  /** Pro windows; default always */
  pro?: Window[];
  clears?: { at: number; by: string }[];
  /** Remove another device: a member with a fresh code removes one; the rest pair again after `repairAfter` */
  removals?: { at: number; by: string; removed: string; repairAfter: number }[];
  /** run this long past the last mail so queues drain */
  tailMs?: number;
  /** extra days of quiet after everything (expiry checks) */
  idleDays?: number;
}

export const DEFAULT_MODEL: ModelConfig = { medianMs: 4 * SEC, sigma: 0.6, tailRate: 0.02, tailMs: 70 * SEC, failRate: 0.01, invalidRate: 0.05, repairFailRate: 0.1, downgradeRate: 0.002, itemRate: 0.15, settleRate: 0.3 };
export const DEFAULT_NET: NetConfig = { latencyMs: 60, jitter: 0.5, dropRate: 0.002 };
export const DEFAULT_KNOBS: WorldKnobs = { stableTies: false, contentOrder: false, backfillOrder: "newestFirst", onHeld: "wait" };

export interface RunResult {
  tasks: number;
  hits: number;
  modelCalls: number;
  dupCalls: number;
  failed: Record<string, number>;
  skipped: number;
  shareP95: number;
  totalP50: number;
  totalP95: number;
  /** (job, mail) handled by 2+ devices: share where both built the same request */
  identity: number;
  /** (job, mail) handled by 2+ devices: share where they applied different answers */
  divergence: number;
  server: AccountShare["stats"];
  serverRows: number;
  violations: string[];
  liveness: string[];
  simDays: number;
  perJob: Record<string, { tasks: number; hits: number; model: number; identity: number }>;
  backfill?: { tasks: number; hits: number };
}

export function buildMail(cfg: MailConfig, sim: Sim): Mail[] {
  const mail: Mail[] = [];
  let n = 0;
  const times: number[] = [];
  for (let d = 0; d < cfg.days; d++) for (let i = 0; i < cfg.perDay; i++) times.push(d * DAY + 7 * HOUR + sim.rng.int(14 * HOUR));
  const tied = new Set<number>();
  for (const b of cfg.bursts ?? []) for (let i = 0; i < b.count; i++) times.push(b.tied ? (tied.add(b.at), b.at) : b.at + sim.rng.int(60 * SEC));
  times.sort((a, b) => a - b);
  const recent: string[] = [];
  let threads = 0;
  for (const at of times) {
    let thread: string;
    if (!recent.length || sim.rng.chance(cfg.newThreadRate)) {
      thread = `t${++threads}`;
      recent.push(thread);
      if (recent.length > 40) recent.shift();
    } else thread = sim.rng.pick(recent);
    mail.push({ id: `m${String(++n).padStart(6, "0")}`, thread, at, body: h("body", n) });
  }
  return mail.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

export async function runWorld(cfg: WorldConfig, seed: number, sharing: boolean, variant: Partial<WorldKnobs> = {}): Promise<RunResult> {
  const sim = new Sim(seed);
  const server = new AccountShare(sim);
  if (cfg.pro) server.pro = cfg.pro;
  if (cfg.evil) server.evil = cfg.evil;
  const net = new Net(sim, { ...DEFAULT_NET, ...cfg.net }, server);
  const model = { ...DEFAULT_MODEL, ...cfg.model };
  const knobs = { ...DEFAULT_KNOBS, ...variant, ...cfg.knobs };
  const ledger = new Ledger();
  const mail = buildMail(cfg.mail, sim);
  const devices = cfg.devices.map((d) => new Device(d, sim, net, server, model, knobs, ledger));
  const byName = new Map(devices.map((d) => [d.name, d]));
  let rKey = 0;
  const currentKey = () => ({ id: `R${rKey}`, epoch: server.epoch });

  // pairing: a device joins the current epoch when it's added (§4.3)
  for (const d of devices) {
    sim.at(Math.max(d.cfg.joinAt, d.cfg.pairedAt ?? 0), () => {
      if (!sharing || d.removed) return;
      d.epochKey = currentKey();
      server.addMember(d.name);
    });
  }

  // mail delivery: live when online, else when the device comes back
  const pending = new Map<string, Mail[]>(devices.map((d) => [d.name, []]));
  for (const m of mail) {
    for (const d of devices) {
      const late = knobs.reorderMs && sim.rng.chance(0.2) ? sim.rng.int(knobs.reorderMs) : 0;
      const delay = Math.max(200, sim.rng.lognormal(3 * SEC, 0.8)) + late;
      sim.at(m.at + delay, () => {
        if (sim.now < d.cfg.joinAt) return; // its account check will find it
        if (d.online()) d.ingest(m, true);
        else pending.get(d.name)!.push(m);
      });
    }
  }
  const flush = (d: Device) => {
    const list = pending.get(d.name)!;
    if (!d.online() || !list.length) return;
    pending.set(d.name, []);
    for (const m of list) d.ingest(m, true);
  };
  for (const d of devices) {
    for (const w of d.cfg.sleeps ?? []) sim.at(w.to + 1, () => flush(d));
    for (const t of d.cfg.crashes ?? []) sim.at(t + MIN + 1, () => flush(d));
  }

  // a device added later: its history arrives (in its own order), then its account checks run
  for (const d of devices) {
    if (d.cfg.joinAt <= 0) continue;
    sim.at(d.cfg.joinAt, () => {
      const history = sim.rng.shuffle(mail.filter((m) => m.at < d.cfg.joinAt));
      for (const m of history) d.ingest(m, false);
      const window = history.filter((m) => m.at >= d.cfg.joinAt - 14 * DAY);
      const summaryWindow = history.filter((m) => m.at >= d.cfg.joinAt - 3 * DAY);
      d.accountCheck(window, 300, summaryWindow);
    });
  }

  for (const c of cfg.clears ?? []) sim.at(c.at, () => sharing && server.clear(c.by));
  for (const r of cfg.removals ?? []) {
    sim.at(r.at, () => {
      const removed = byName.get(r.removed)!;
      removed.removed = true;
      if (!sharing) return;
      rKey++;
      server.newEpoch(r.by);
      byName.get(r.by)!.epochKey = currentKey();
      sim.after(r.repairAfter, () => {
        for (const d of devices) {
          if (d.removed || d.name === r.by || sim.now < d.cfg.joinAt) continue;
          d.epochKey = currentKey();
          server.addMember(d.name);
        }
      });
    });
  }

  const lastMail = mail.length ? mail[mail.length - 1]!.at : 0;
  const lastJoin = Math.max(0, ...devices.map((d) => d.cfg.joinAt));
  const end = Math.max(lastMail, lastJoin) + (cfg.tailMs ?? 6 * HOUR) + (cfg.idleDays ?? 0) * DAY;
  await sim.run(end);
  server.audit();

  // ---------------------------------------------------------------- report
  const tasks = ledger.tasks;
  const pct = (xs: number[], p: number) => {
    if (!xs.length) return 0;
    const s = [...xs].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
  };
  const failed: Record<string, number> = {};
  for (const t of tasks) if (t.result === "failed") failed[t.cause ?? "?"] = (failed[t.cause ?? "?"] ?? 0) + 1;
  let dup = 0;
  let calls = 0;
  for (const n of ledger.modelCallsByReq.values()) {
    calls += n;
    dup += Math.max(0, n - 1);
  }
  // identity and divergence over (job, mail) pairs two or more devices finished
  const byPair = new Map<string, { req: Set<string>; devices: Set<string> }>();
  for (const t of tasks) {
    if (t.result !== "hit" && t.result !== "model") continue;
    const k = `${t.job}|${t.mail}`;
    const e = byPair.get(k) ?? { req: new Set(), devices: new Set() };
    e.req.add(t.req);
    e.devices.add(t.device);
    byPair.set(k, e);
  }
  let multi = 0;
  let same = 0;
  let diverged = 0;
  const perJob: RunResult["perJob"] = {};
  for (const [k, e] of byPair) {
    if (e.devices.size < 2) continue;
    multi++;
    const job = k.split("|")[0]!;
    perJob[job] ??= { tasks: 0, hits: 0, model: 0, identity: 0 };
    if (e.req.size === 1) {
      same++;
      perJob[job]!.identity++;
    }
    const answers = new Set([...e.devices].map((d) => ledger.applied.get(d)!.get(k)));
    if (answers.size > 1) diverged++;
  }
  for (const t of tasks) {
    const j = (perJob[t.job] ??= { tasks: 0, hits: 0, model: 0, identity: 0 });
    j.tasks++;
    if (t.result === "hit") j.hits++;
    if (t.result === "model") j.model++;
  }
  for (const j of Object.values(perJob)) j.identity = j.identity; // count of identical multi-device pairs

  // liveness: every device that was up at the end drained its queues
  const liveness: string[] = [];
  for (const d of devices) if (d.online() && d.queued() > 0) liveness.push(`${d.name} ended with ${d.queued()} tasks queued`);

  let backfill: RunResult["backfill"];
  const late = devices.filter((d) => d.cfg.joinAt > 0);
  if (late.length) {
    const joinAt = Math.min(...late.map((d) => d.cfg.joinAt));
    const at = new Map(mail.map((m) => [m.id, m.at]));
    const bf = tasks.filter((t) => late.some((d) => d.name === t.device) && t.job === "dated" && (at.get(t.mail) ?? Infinity) < joinAt);
    backfill = { tasks: bf.length, hits: bf.filter((t) => t.result === "hit").length };
  }

  return {
    tasks: tasks.length,
    hits: tasks.filter((t) => t.result === "hit").length,
    modelCalls: calls,
    dupCalls: dup,
    failed,
    skipped: tasks.filter((t) => t.result === "skipped").length,
    shareP95: pct(tasks.map((t) => t.shareMs), 0.95),
    totalP50: pct(tasks.map((t) => t.totalMs), 0.5),
    totalP95: pct(tasks.map((t) => t.totalMs), 0.95),
    identity: multi ? same / multi : 0,
    divergence: multi ? diverged / multi : 0,
    server: server.stats,
    serverRows: server.size,
    violations: [...server.violations, ...ledger.violations],
    liveness,
    simDays: end / DAY,
    perJob,
    ...(backfill ? { backfill } : {}),
  };
}
