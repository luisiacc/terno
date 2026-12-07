// The account's Durable Object (plan 320 §2–§3) as the plan specifies it, plus the network in front of it.
import { DAY, HOUR, Latch, SEC, type Sim, type Window, within } from "./core.ts";

export const LEASE_MS = 30 * SEC;
/** draft 9: a world may use one fixed lease (claimed when the call goes, never renewed) */
export let leaseMs = LEASE_MS;
export const setLease = (ms: number) => {
  leaseMs = ms;
};
export const WAIT_MS = 10 * SEC;
export const MAX_WAITERS = 200;
export const PUTS_PER_DAY = 20_000;
export const CLAIMS_PER_HOUR = 5_000;
export const BYTES_CAP = 64 * 1024 * 1024;
export const KEEP_MS = 35 * DAY;

/** What a device seals. `req` and `accepted` are the simulator's god view: a real device can't read provenance. */
export interface Sealed {
  aad: { key: string; epoch: number; kind: "call" };
  keyId: string; // which R sealed it
  plain: { req: string; text: string; accepted: boolean; claimGen: number; claimAt: number; by: string };
  size: number;
  garbage?: boolean;
}

interface Row {
  state: "held" | "stored";
  lease?: string;
  holder?: string;
  until?: number;
  at: number;
  epoch: number;
  claimGen: number;
  claimAt: number;
  ct?: Sealed;
  /** the claim attempt that holds it, so a resend gets its grant back */
  attempt?: string;
}

export type ClaimRes = { kind: "hit"; ct: Sealed } | { kind: "granted"; lease: string; gen: number; at: number } | { kind: "held"; until: number } | Refused;
/** a whole-day outage etc. is NetConfig.outages; this is the server's own clock for checks */
export type LookupRes = { kind: "hit"; ct: Sealed } | { kind: "miss" } | { kind: "held"; until: number } | Refused;
export type WaitRes = { kind: "hit"; ct: Sealed } | { kind: "held" } | { kind: "free" } | Refused;
export type PutRes = { kind: "stored" } | { kind: "exists" } | { kind: "stale" } | Refused;
export type Refused = { kind: "refused"; why: "not_member" | "not_pro" | "busy" | "error" };

export interface EvilConfig {
  /** answer a claim with another key's stored answer */
  swapRate?: number;
  /** answer a claim with garbage */
  garbageRate?: number;
  /** answer "held" forever to everything (a denial of service, or a bug) */
  holdForever?: boolean;
  /** serve answers from an earlier epoch */
  oldEpochRate?: number;
}

export interface ServerStats {
  requests: Record<string, number>;
  waitMs: number;
  rowsWritten: number;
  rowsRead: number;
  alarms: number;
  maxWaiters: number;
  maxBytes: number;
  busy: number;
  /** answers stored, and the keys ever served as a hit (the rest helped nobody) */
  stored: number;
  served: Set<string>;
}

export class AccountShare {
  epoch = 1;
  gen = 1;
  members = new Map<string, number>(); // install → epoch
  private rows = new Map<string, Row>();
  private waiters = new Map<string, Set<Latch<WaitRes>>>();
  private waiterCount = 0;
  bytes = 0;
  alarmAt: number | null = null;
  private putsDay = { day: -1, n: 0 };
  private claimsHour = { hour: -1, n: 0 };
  /** union of the object's busy intervals (overlapping waits bill once) */
  private active = 0;
  private activeSince = 0;
  pro: Window[] = [{ from: 0, to: Number.POSITIVE_INFINITY }];
  evil: EvilConfig = {};
  /** stored rows of earlier epochs, for the old-epoch replay attack */
  private oldStored: Sealed[] = [];
  stats: ServerStats = { requests: {}, waitMs: 0, rowsWritten: 0, rowsRead: 0, alarms: 0, maxWaiters: 0, maxBytes: 0, busy: 0, stored: 0, served: new Set() };
  violations: string[] = [];
  /** god view: when each Clear AI data happened */
  clears: number[] = [];
  private leaseSeq = 0;

  private sim: Sim;
  constructor(sim: Sim) {
    this.sim = sim;
  }

  private count(route: string): void {
    this.stats.requests[route] = (this.stats.requests[route] ?? 0) + 1;
  }
  private isPro(): boolean {
    return within(this.pro, this.sim.now);
  }
  private member(install: string): boolean {
    return this.members.get(install) === this.epoch;
  }
  /** §3.3: claims and lookups per account an hour */
  private throttled(_install: string): boolean {
    const hour = Math.floor(this.sim.now / HOUR);
    if (this.claimsHour.hour !== hour) this.claimsHour = { hour, n: 0 };
    if (++this.claimsHour.n > CLAIMS_PER_HOUR) {
      this.stats.busy++;
      return true;
    }
    return false;
  }

  lookup(install: string, key: string): LookupRes {
    this.count("lookup");
    if (!this.member(install)) return { kind: "refused", why: "not_member" };
    if (this.throttled(install)) return { kind: "refused", why: "busy" };
    this.stats.rowsRead++;
    if (this.evil.holdForever) return { kind: "held", until: this.sim.now + LEASE_MS };
    const evil = this.evilHit(key);
    if (evil) return { kind: "hit", ct: evil };
    const row = this.rows.get(key);
    if (row?.state === "stored") return this.served(key, { kind: "hit", ct: row.ct! });
    if (row?.state === "held" && row.until! > this.sim.now) return { kind: "held", until: row.until! };
    return { kind: "miss" };
  }

  claim(install: string, key: string, attempt?: string): ClaimRes {
    this.count("claim");
    if (!this.isPro()) return { kind: "refused", why: "not_pro" };
    if (!this.member(install)) return { kind: "refused", why: "not_member" };
    if (this.throttled(install)) return { kind: "refused", why: "busy" };
    this.stats.rowsRead++;
    if (this.evil.holdForever) return { kind: "held", until: this.sim.now + LEASE_MS };
    const evil = this.evilHit(key);
    if (evil) return { kind: "hit", ct: evil };
    const row = this.rows.get(key);
    if (row?.state === "stored") return this.served(key, { kind: "hit", ct: row.ct! });
    // a resent claim whose first answer was lost gets its own grant back, never "held" on itself (review 2026-12-01)
    if (row?.state === "held" && row.until! > this.sim.now && attempt && row.attempt === attempt) return { kind: "granted", lease: row.lease!, gen: row.claimGen, at: row.claimAt };
    if (row?.state === "held" && row.until! > this.sim.now) return { kind: "held", until: row.until! };
    // none, or a lapsed lease: take it (no timer frees held rows, §2.1)
    const lease = `L${++this.leaseSeq}`;
    this.rows.set(key, { state: "held", lease, holder: install, until: this.sim.now + leaseMs, at: this.sim.now, epoch: this.epoch, claimGen: this.gen, claimAt: this.sim.now, ...(attempt ? { attempt } : {}) });
    this.stats.rowsWritten++;
    // any row arms the sweep, so an account that only ever claims is emptied too (audit, finding 7)
    if (this.alarmAt === null) this.armAlarm(this.sim.now + DAY);
    return { kind: "granted", lease, gen: this.gen, at: this.sim.now };
  }

  renew(install: string, key: string, lease: string): boolean {
    this.count("renew");
    if (!this.member(install)) return false;
    const row = this.rows.get(key);
    if (!row || row.state !== "held" || row.lease !== lease || row.until! <= this.sim.now) return false;
    row.until = this.sim.now + LEASE_MS;
    this.stats.rowsWritten++;
    return true;
  }

  wait(install: string, key: string): WaitRes | Promise<WaitRes> {
    this.count("wait");
    if (!this.isPro()) return { kind: "refused", why: "not_pro" };
    if (!this.member(install)) return { kind: "refused", why: "not_member" };
    if (this.evil.holdForever) {
      const l = new Latch<WaitRes>();
      this.sim.after(WAIT_MS, () => l.resolve({ kind: "held" }));
      if (this.active++ === 0) this.activeSince = this.sim.now;
      l.promise.then(() => {
        if (--this.active === 0) this.stats.waitMs += this.sim.now - this.activeSince;
      });
      return l.promise;
    }
    const row = this.rows.get(key);
    if (row?.state === "stored") return this.served(key, { kind: "hit", ct: row.ct! });
    if (!row || row.until! <= this.sim.now) return { kind: "free" };
    if (this.waiterCount >= MAX_WAITERS) {
      this.stats.busy++;
      return { kind: "refused", why: "busy" };
    }
    const l = new Latch<WaitRes>();
    let set = this.waiters.get(key);
    if (!set) this.waiters.set(key, (set = new Set()));
    set.add(l);
    this.waiterCount++;
    this.stats.maxWaiters = Math.max(this.stats.maxWaiters, this.waiterCount);
    const started = this.sim.now;
    const ms = Math.min(WAIT_MS, row.until! - this.sim.now);
    this.sim.after(ms, () => {
      if (l.done) return;
      const r = this.rows.get(key);
      this.dropWaiter(key, l);
      if (r?.state === "stored") l.resolve({ kind: "hit", ct: r.ct! });
      else if (!r || r.until! <= this.sim.now) l.resolve({ kind: "free" });
      else l.resolve({ kind: "held" });
    });
    // the object's time is billed while any wait is held: the union of busy intervals, not their sum
    if (this.active++ === 0) this.activeSince = started;
    l.promise.then(() => {
      if (--this.active === 0) this.stats.waitMs += this.sim.now - this.activeSince;
    });
    return l.promise;
  }

  private dropWaiter(key: string, l: Latch<WaitRes>): void {
    const set = this.waiters.get(key);
    if (set?.delete(l)) this.waiterCount--;
    if (set && set.size === 0) this.waiters.delete(key);
  }

  private served<T>(key: string, res: T): T {
    this.stats.served.add(key);
    return res;
  }

  private wake(key: string, res: WaitRes): void {
    const set = this.waiters.get(key);
    if (!set) return;
    if (res.kind === "hit") this.stats.served.add(key);
    for (const l of set) {
      l.resolve(res);
      this.waiterCount--;
    }
    this.waiters.delete(key);
  }

  put(install: string, key: string, lease: string, gen: number, ct: Sealed): PutRes {
    this.count("put");
    if (!this.isPro()) return { kind: "refused", why: "not_pro" };
    if (!this.member(install)) return { kind: "refused", why: "not_member" };
    const day = Math.floor(this.sim.now / DAY);
    if (this.putsDay.day !== day) this.putsDay = { day, n: 0 };
    if (++this.putsDay.n > PUTS_PER_DAY) {
      this.stats.busy++;
      return { kind: "refused", why: "busy" };
    }
    if (ct.size > 128 * 1024) return { kind: "refused", why: "busy" };
    const row = this.rows.get(key);
    if (row?.state === "stored") return { kind: "exists" };
    if (gen !== this.gen) return { kind: "stale" };
    // only the current, unexpired lease writes (§2.1): a late holder can't, even if nobody took the key since
    if (!row || row.lease !== lease || row.until! <= this.sim.now) return { kind: "stale" };
    // invariants the plan promises (god view)
    if (!ct.plain.accepted) this.violations.push(`S2 stored an unaccepted answer for ${key} at ${this.sim.now}`);
    for (const c of this.clears) if (ct.plain.claimAt < c && this.sim.now >= c) this.violations.push(`S3 a claim from before Clear AI data (${c}) stored at ${this.sim.now}`);
    while (this.bytes + ct.size > BYTES_CAP) this.evictOldest();
    this.rows.set(key, { ...row, state: "stored", ct, at: this.sim.now, lease: undefined, holder: undefined, until: undefined });
    this.stats.stored++;
    this.bytes += ct.size;
    this.stats.maxBytes = Math.max(this.stats.maxBytes, this.bytes);
    this.stats.rowsWritten += 2; // the row and the bytes counter
    if (this.alarmAt === null) this.armAlarm(this.sim.now + DAY);
    this.wake(key, { kind: "hit", ct });
    return { kind: "stored" };
  }

  /** put-only for an account no other device holds yet (§4.6): stored if nobody has the key, no lease involved */
  putSolo(install: string, key: string, gen: number, ct: Sealed): PutRes {
    this.count("putSolo");
    if (!this.isPro()) return { kind: "refused", why: "not_pro" };
    if (!this.member(install)) return { kind: "refused", why: "not_member" };
    if (ct.size > 128 * 1024) return { kind: "refused", why: "busy" };
    if (this.rows.has(key)) return { kind: "exists" };
    if (gen !== this.gen) return { kind: "stale" };
    while (this.bytes + ct.size > BYTES_CAP) this.evictOldest();
    this.rows.set(key, { state: "stored", ct, at: this.sim.now, epoch: this.epoch, claimGen: gen, claimAt: this.sim.now });
    this.bytes += ct.size;
    this.stats.maxBytes = Math.max(this.stats.maxBytes, this.bytes);
    this.stats.rowsWritten += 2;
    this.stats.stored++;
    if (this.alarmAt === null) this.armAlarm(this.sim.now + DAY);
    return { kind: "stored" };
  }

  release(install: string, key: string, lease: string): void {
    this.count("release");
    if (!this.member(install)) return;
    const row = this.rows.get(key);
    if (!row || row.state !== "held" || row.lease !== lease) return;
    this.rows.delete(key);
    this.stats.rowsWritten++;
    this.wake(key, { kind: "free" });
  }

  /** Clear AI data: delete and advance the generation in one transaction (§3.5) */
  clear(install: string): boolean {
    this.count("clear");
    if (!this.member(install)) return false;
    this.clears.push(this.sim.now);
    for (const [key, row] of this.rows) {
      if (row.state === "stored") this.bytes -= row.ct!.size;
      this.wake(key, { kind: "free" });
    }
    this.stats.rowsWritten += this.rows.size + 1;
    this.rows.clear();
    this.gen++;
    return true;
  }

  /** a new epoch (Remove another device, Start over): members reset to the device doing it */
  newEpoch(install: string): void {
    for (const row of this.rows.values()) if (row.state === "stored") this.oldStored.push(row.ct!);
    this.epoch++;
    this.members.clear();
    this.members.set(install, this.epoch);
  }

  addMember(install: string): void {
    this.members.set(install, this.epoch);
  }

  /** a deploy or eviction: SQLite survives, in-memory waiters don't */
  evict(): void {
    for (const [key, set] of this.waiters) {
      for (const l of set) l.resolve({ kind: "refused", why: "error" });
      this.waiters.delete(key);
    }
    this.waiterCount = 0;
  }

  private evictOldest(): void {
    let oldest: [string, Row] | null = null;
    for (const e of this.rows) if (e[1].state === "stored" && (!oldest || e[1].at < oldest[1].at)) oldest = e;
    if (!oldest) return;
    this.bytes -= oldest[1].ct!.size;
    this.rows.delete(oldest[0]);
    this.stats.rowsWritten++;
  }

  private armAlarm(t: number): void {
    this.alarmAt = t;
    this.stats.rowsWritten++;
    this.sim.at(t, () => this.alarm(t));
  }

  /** the once-a-day sweep (§3.3) */
  private alarm(t: number): void {
    if (this.alarmAt !== t) return;
    this.stats.alarms++;
    this.alarmAt = null;
    const now = this.sim.now;
    this.stats.rowsRead += this.rows.size;
    for (const [key, row] of this.rows) {
      const expired = row.state === "stored" ? row.at + KEEP_MS <= now : row.until! + HOUR <= now;
      if (expired || row.epoch !== this.epoch) {
        if (row.state === "stored") this.bytes -= row.ct!.size;
        this.rows.delete(key);
        this.stats.rowsWritten++;
      }
    }
    this.oldStored = this.oldStored.filter((c) => c.plain.claimAt + KEEP_MS > now);
    if (this.rows.size > 0) this.armAlarm(now + DAY);
  }

  private evilHit(key: string): Sealed | null {
    const rng = this.sim.rng;
    if (this.evil.garbageRate && rng.chance(this.evil.garbageRate)) {
      return { aad: { key, epoch: this.epoch, kind: "call" }, keyId: "evil", plain: { req: "garbage", text: "garbage", accepted: false, claimGen: 0, claimAt: 0, by: "server" }, size: 512, garbage: true };
    }
    if (this.evil.swapRate && rng.chance(this.evil.swapRate)) {
      const stored = [...this.rows.values()].filter((r) => r.state === "stored");
      if (stored.length) return rng.pick(stored).ct!;
    }
    if (this.evil.oldEpochRate && this.oldStored.length && rng.chance(this.evil.oldEpochRate)) return rng.pick(this.oldStored);
    return null;
  }

  /** god view, at the end of a run */
  audit(): void {
    const now = this.sim.now;
    for (const row of this.rows.values()) {
      if (row.state === "stored" && row.at + KEEP_MS + DAY < now) this.violations.push(`S12 an answer stored at ${row.at} still there at ${now}`);
      if (row.state === "held" && row.until! + HOUR + DAY < now) this.violations.push(`S12 a held row from ${row.at} still there at ${now}`);
    }
    if (this.waiterCount < 0) this.violations.push("S11 waiter count went negative");
  }

  get size(): number {
    return this.rows.size;
  }
}

export interface NetConfig {
  latencyMs: number;
  jitter: number;
  dropRate: number;
  /** the server is down (5xx) */
  outages?: Window[];
  /** deploys: in-memory waiters lost */
  deploys?: number[];
}

/** The network between a device and the object. Requests can be lost either way; the client times out. */
export class Net {
  private sim: Sim;
  private cfg: NetConfig;
  constructor(sim: Sim, cfg: NetConfig, server: AccountShare) {
    this.sim = sim;
    this.cfg = cfg;
    for (const t of cfg.deploys ?? []) sim.at(t, () => server.evict());
  }
  private lat(): number {
    return Math.max(5, this.sim.rng.lognormal(this.cfg.latencyMs, this.cfg.jitter));
  }
  call<T>(online: () => boolean, handler: () => T | Promise<T>, timeoutMs: number): Promise<T | "timeout" | "error"> {
    const l = new Latch<T | "timeout" | "error">();
    const sim = this.sim;
    if (!online()) {
      sim.after(1, () => l.resolve("error"));
      return l.promise;
    }
    sim.after(timeoutMs, () => l.resolve("timeout"));
    if (sim.rng.chance(this.cfg.dropRate)) return l.promise;
    sim.after(this.lat(), () => {
      if (within(this.cfg.outages, sim.now)) {
        sim.after(this.lat(), () => l.resolve("error"));
        return;
      }
      const back = (v: T) => {
        if (!online() || sim.rng.chance(this.cfg.dropRate)) return;
        sim.after(this.lat(), () => l.resolve(v));
      };
      const res = handler();
      if (res instanceof Promise) res.then(back);
      else back(res);
    });
    return l.promise;
  }
}
