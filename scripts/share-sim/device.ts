// A device: its mail, its per-device state, its serial AI workers, and plan 320's share client (§1.3, §2.2, §2.3).
import { DAY, Latch, MIN, race, SEC, type Sim, type Window, within, h } from "./core.ts";
import type { AccountShare, ClaimRes, LookupRes, Net, PutRes, Sealed, WaitRes } from "./server.ts";

export const SHARE_BUDGET_MS = 30 * SEC;
export const REQUEST_MS = 2 * SEC;
export const LOOKUP_MS = 1 * SEC;
export const RENEW_EVERY_MS = 10 * SEC;
export const TASK_DEADLINE_MS = 100 * SEC;
export const PER_MINUTE = 20;
export const ATTEMPTS = 3;

export interface Mail {
  id: string; // stable (Gmail id / rfc id)
  thread: string;
  at: number;
  /** what the model would read */
  body: string;
  /** the mail account it's in */
  account: string;
  /** sent from another of the person's own accounts (to themselves, a cc), else null */
  fromOwn: string | null;
}

export interface ModelConfig {
  medianMs: number;
  sigma: number;
  tailRate: number;
  tailMs: number;
  failRate: number;
  /** the first answer fails the task's check and needs a repair */
  invalidRate: number;
  /** a repair fails too */
  repairFailRate: number;
  /** the model says the output mode isn't supported: a downgrade */
  downgradeRate: number;
  /** how often a dated read adds an item, and settles one */
  itemRate: number;
  settleRate: number;
}

export type Job = "dated" | "summary";

export interface DeviceConfig {
  name: string;
  joinAt: number;
  zoneHours: number;
  /** wall-clock skew: moves "today" in prompts, never a mail's own date */
  skewMs?: number;
  /** offline and paused (lid closed) */
  sleeps?: Window[];
  crashes?: number[];
  /** prompt version over time: [from, version] */
  versions?: [number, number][];
  /** travel: zone changes [from, to, zone] */
  travel?: [number, number, number][];
  /** share of summary tasks a person is waiting on (plan 300 promotion) */
  promoteRate?: number;
  /** share of hits the last-moment check refuses (Spam, the account switched off meanwhile) */
  mayApplyFail?: number;
  /** sharing switched off on this device */
  shareOff?: boolean;
  /** this device isn't paired into the current epoch until then */
  pairedAt?: number;
  /** the mail accounts it holds, and when (default: every account, always) */
  accounts?: { id: string; from?: number; to?: number }[];
}

export interface WorldKnobs {
  /** §6: ties at a cutoff broken by the stable id, not the local id */
  stableTies: boolean;
  /** §6: lists in prompts ordered by content, not local id */
  contentOrder: boolean;
  /** the order an account check reads its window in */
  backfillOrder: "newestFirst" | "oldestFirst";
  /** what a held claim does: wait (the plan), defer the task to the back of the queue, or defer only while other
   *  conversations' mail is due (and wait otherwise), at most 3 times a task */
  onHeld: "wait" | "defer" | "deferIfBusy";
  /** which accounts a device claims and publishes for: all ("none" gate), only those another member device also
   *  holds ("overlap"), or those plus a put-only publish for the rest ("overlapSolo") */
  accountGate?: "none" | "overlap" | "overlapSolo";
  /** the person's own addresses in prompts: this device's accounts (today) or every account across their devices */
  syncedIdentity?: boolean;
  /** draft 3: give up after SHARE_BUDGET_MS. Proposed: keep waiting while the holder's lease is alive, up to this cap */
  waitWhileAliveMs?: number;
  /** a circuit breaker: after this many fruitless waits in a row, stop waiting (10 min, doubling to 4 h) */
  breakAfter?: number;
  /** retry a lost put this many times */
  putRetries?: number;
  /** retry a claim whose answer was lost this many times before running unshared */
  claimRetries?: number;
  /** wait for a live holder only about as long as this job's calls usually take: its recent p90, within [10 s, cap] */
  adaptiveWait?: boolean;
  /** look up first; claim only once the limiter lets the call go, so "held" means a call is under way, not queued */
  claimAfterLimiter?: boolean;
  /** a claim carries an attempt id, so a resend whose first answer was lost gets its own grant back */
  claimAttemptIds?: boolean;
  /** the breaker's longest pause */
  breakerMaxMs?: number;
  /** how late, at most, this world's delivery can be (out-of-order arrival) */
  reorderMs?: number;
  /** "global": oldest mail first across the queue; "thread": arrival order, but never a conversation's later mail before its earlier */
  canonicalOrder?: boolean | "thread";
  /** wait this long after a thread's last arrival before summarizing it */
  summarySettleMs?: number;
  /** draft 9: "claim" is draft 8's look up, claim, wait; "lookupPut" looks up and, on a miss, calls and puts write-once
   *  (no lease, no wait) */
  protocol?: "claim" | "lookupPut";
  /** draft 9, with lookupPut: live mail on an account other devices hold is due later by its rank among them, a
   *  deterministic order per (mail, job), so the first device's answer is usually stored before the next looks */
  staggerMs?: number;
  /** draft 9: one fixed lease of this length, taken when the limiter lets the call go, never renewed */
  fixedLeaseMs?: number;
  /** delivery by each device's own poll of this period (Gmail's 40 s), not by push */
  pollMs?: number;
}

export interface TaskRecord {
  device: string;
  job: Job;
  mail: string;
  req: string;
  result: "hit" | "model" | "skipped" | "failed";
  shareMs: number;
  totalMs: number;
  modelCalls: number;
  waited: boolean;
  promoted: boolean;
  backfill: boolean;
  cause?: string;
}

/** shared god-view bookkeeping across devices */
export class Ledger {
  tasks: TaskRecord[] = [];
  modelCallsByReq = new Map<string, number>();
  violations: string[] = [];
  /** per device, per (job, mail): the answer it applied */
  applied = new Map<string, Map<string, string>>();
}

interface Mark {
  job: Job;
  mail: Mail;
  attempts: number;
  due: number;
  queuedAt: number;
  backfill: boolean;
  /** a person opened the conversation (plan 300 promotion) at this time; resolves `promote` */
  promotedAt?: number;
  promote: Latch<"promoted">;
  defers: number;
}

export class Device {
  alive = true;
  private lifetime = 0;
  epochKey: { id: string; epoch: number } | null = null;
  private localSeq = 0;
  localIds = new Map<string, number>();
  private mailById = new Map<string, Mail>();
  private threads = new Map<string, string[]>();
  private open = new Map<string, { text: string; lid: number }[]>();
  private floor = new Map<string, string>();
  private queues: Record<Job, Mark[]> = { dated: [], summary: [] };
  private running: Record<Job, boolean> = { dated: false, summary: false };
  private current: Record<Job, Mark | null> = { dated: null, summary: null };
  private minute: number[] = [];
  private fruitless = 0;
  /** recent model latencies per job, for the adaptive wait */
  private recent: Record<Job, number[]> = { dated: [], summary: [] };
  /** a limiter slot taken before claiming, for the first model call to use */
  private slotTaken = false;
  private breakerMs = 10 * MIN;
  private breakerUntil = 0;
  removed = false;

  readonly cfg: DeviceConfig;
  private sim: Sim;
  private net: Net;
  private server: AccountShare;
  private model: ModelConfig;
  private knobs: WorldKnobs;
  private ledger: Ledger;

  constructor(cfg: DeviceConfig, sim: Sim, net: Net, server: AccountShare, model: ModelConfig, knobs: WorldKnobs, ledger: Ledger) {
    this.cfg = cfg;
    this.sim = sim;
    this.net = net;
    this.server = server;
    this.model = model;
    this.knobs = knobs;
    this.ledger = ledger;
    ledger.applied.set(cfg.name, new Map());
    for (const t of cfg.crashes ?? []) sim.at(t, () => this.crash());
    for (const w of cfg.sleeps ?? []) sim.at(w.to, () => this.kick());
  }

  get name(): string {
    return this.cfg.name;
  }
  online(): boolean {
    return this.alive && this.sim.now >= this.cfg.joinAt && !within(this.cfg.sleeps, this.sim.now);
  }
  private zone(): number {
    for (const [from, to, zone] of this.cfg.travel ?? []) if (this.sim.now >= from && this.sim.now < to) return zone;
    return this.cfg.zoneHours;
  }
  private version(): number {
    let v = 1;
    for (const [from, ver] of this.cfg.versions ?? []) if (this.sim.now >= from) v = ver;
    return v;
  }
  /** a mail's own day in the reader's zone */
  private mailDay(t: number): number {
    return Math.floor((t + this.zone() * 3600_000) / DAY);
  }
  /** today, by this device's clock */
  private today(): number {
    return Math.floor((this.sim.now + (this.cfg.skewMs ?? 0) + this.zone() * 3600_000) / DAY);
  }
  /** does this device hold the account at time t */
  has(account: string, t = this.sim.now): boolean {
    const list = this.cfg.accounts;
    if (!list) return true;
    return list.some((a) => a.id === account && t >= (a.from ?? 0) && t < (a.to ?? Infinity));
  }
  /** set by the world: does another member device hold this account now (the account inventory, §4.6) */
  peersHave: (account: string) => boolean = () => true;
  /** set by the world: the member devices holding this account now, this one included (the inventory) */
  holders: (account: string) => string[] = () => [this.name];
  /** set by the world: every account across the person's devices (the synced identity, §4.6) */
  allAccounts: () => readonly string[] = () => [];

  sharing(): boolean {
    return !!this.epochKey && !this.removed && !this.cfg.shareOff && this.epochKey.epoch === this.server.epoch && this.sim.now >= (this.cfg.pairedAt ?? 0);
  }

  /** mail reaches this device */
  ingest(mail: Mail, live: boolean): void {
    if (this.localIds.has(mail.id)) return;
    this.localIds.set(mail.id, ++this.localSeq);
    this.mailById.set(mail.id, mail);
    const list = this.threads.get(mail.thread) ?? [];
    list.push(mail.id);
    this.threads.set(mail.thread, list);
    if (live) {
      this.enqueue("dated", mail);
      this.enqueue("summary", mail);
    }
  }

  /** an account check on a newly added device: the window, the cutoff, the order */
  accountCheck(window: Mail[], limit: number, summaryWindow: Mail[]): void {
    const tie = (a: Mail, b: Mail) => (this.knobs.stableTies ? (a.id < b.id ? 1 : -1) : this.localIds.get(b.id)! - this.localIds.get(a.id)!);
    const picked = [...window].sort((a, b) => b.at - a.at || tie(a, b)).slice(0, limit);
    const order = this.knobs.backfillOrder === "newestFirst" ? picked : picked.reverse();
    for (const m of order) this.enqueue("dated", m, true);
    for (const m of [...summaryWindow].sort((a, b) => a.at - b.at)) this.enqueue("summary", m, true);
  }

  /** draft 9's stagger: this device's rank among the holders, by a hash of (mail, job, device), times the step */
  private stagger(job: Job, mail: Mail, backfill: boolean): number {
    if (this.knobs.protocol !== "lookupPut" || !this.knobs.staggerMs || backfill || !this.sharing()) return 0;
    const rank = this.holders(mail.account).sort((a, b) => (h(mail.id, job, a) < h(mail.id, job, b) ? -1 : 1)).indexOf(this.name);
    return Math.max(0, rank) * this.knobs.staggerMs;
  }

  enqueue(job: Job, mail: Mail, backfill = false): void {
    const settle = (job === "summary" ? (this.knobs.summarySettleMs ?? 0) : 0) + this.stagger(job, mail, backfill);
    if (job === "summary") {
      // one pending summary per thread (ai_summaries holds one row per thread); a newer mail moves it
      const q = this.queues.summary;
      const i = q.findIndex((m) => m.mail.thread === mail.thread && m !== this.current.summary);
      if (i >= 0) {
        const m = q[i]!;
        if (mail.at >= m.mail.at) m.mail = mail;
        m.due = this.sim.now + settle;
        this.schedule(job, m.due);
        return;
      }
    }
    const mark: Mark = { job, mail, attempts: 0, due: this.sim.now + settle, queuedAt: this.sim.now, backfill, promote: new Latch(), defers: 0 };
    // a person opens the conversation at some moment while it's queued or running (audit, finding 4)
    const pr = this.sim.stream("promote", this.name, mail.id);
    if (job === "summary" && pr.chance(this.cfg.promoteRate ?? 0)) {
      this.sim.after(pr.int(90 * SEC), () => {
        mark.promotedAt = this.sim.now;
        mark.promote.resolve("promoted");
        if (mark.due > this.sim.now) {
          mark.due = this.sim.now; // a person is waiting: no stagger
          this.kick();
        }
      });
    }
    this.queues[job].push(mark);
    this.schedule(job, mark.due);
  }

  private schedule(job: Job, due: number): void {
    if (due <= this.sim.now) this.kick();
    else this.sim.at(due, () => this.kick());
    void job;
  }

  kick(): void {
    for (const job of ["dated", "summary"] as const) if (!this.running[job]) void this.work(job);
  }

  private crash(): void {
    this.alive = false;
    this.lifetime++;
    this.running = { dated: false, summary: false };
    this.sim.after(MIN, () => {
      this.alive = true;
      this.kick();
    });
  }

  /** another conversation's mail is due on this worker */
  private otherDue(mark: Mark): boolean {
    return this.queues[mark.job].some((m) => m !== mark && m.due <= this.sim.now && m.mail.thread !== mark.mail.thread);
  }

  /** the next mark to run: arrival order (today), or oldest mail first (canonical), among those due */
  private next(job: Job): number {
    const q = this.queues[job];
    if (this.knobs.canonicalOrder === "thread") {
      // the first due mark in arrival order, then the earliest due mail of its conversation
      const first = q.findIndex((m) => m.due <= this.sim.now);
      if (first < 0) return -1;
      const thread = q[first]!.mail.thread;
      let best = first;
      for (let i = first + 1; i < q.length; i++) {
        const m = q[i]!;
        if (m.due > this.sim.now || m.mail.thread !== thread) continue;
        const b = q[best]!;
        if (m.mail.at < b.mail.at || (m.mail.at === b.mail.at && m.mail.id < b.mail.id)) best = i;
      }
      return best;
    }
    let best = -1;
    for (let i = 0; i < q.length; i++) {
      const m = q[i]!;
      if (m.due > this.sim.now) continue;
      if (best < 0) {
        best = i;
        if (!this.knobs.canonicalOrder) break;
        continue;
      }
      const b = q[best]!;
      if (m.mail.at < b.mail.at || (m.mail.at === b.mail.at && m.mail.id < b.mail.id)) best = i;
    }
    return best;
  }

  private async work(job: Job): Promise<void> {
    if (this.running[job]) return;
    this.running[job] = true;
    const life = this.lifetime;
    for (;;) {
      if (!this.online() || this.lifetime !== life) break;
      const i = this.next(job);
      if (i < 0) break;
      const mark = this.queues[job][i]!;
      this.current[job] = mark;
      const outcome = await this.task(mark);
      this.current[job] = null;
      if (this.lifetime !== life) return; // crashed mid-task: the mark stays queued (durable), nothing released
      const at = this.queues[job].indexOf(mark);
      if (at >= 0) this.queues[job].splice(at, 1);
      if (outcome === "retry" && ++mark.attempts < ATTEMPTS) {
        mark.due = this.sim.now + 30 * SEC;
        this.queues[job].push(mark);
        this.schedule(job, mark.due);
      } else if (outcome === "defer") {
        this.queues[job].push(mark);
      }
    }
    if (this.lifetime === life) this.running[job] = false;
  }

  // ---------------------------------------------------------------- requests

  private request(job: Job, mail: Mail): string {
    const v = this.version();
    if (job === "dated") {
      const items = [...(this.open.get(mail.thread) ?? [])];
      if (this.knobs.contentOrder) items.sort((a, b) => (a.text < b.text ? -1 : 1));
      else items.sort((a, b) => a.lid - b.lid);
      // positional labels o1, o2… over the items in this order; the mail's own day in the reader's zone
      return h("dated", v, this.mailDay(mail.at), this.zone(), mail.body, `fromYou:${this.fromYou(mail)}`, ...items.map((it, i) => `o${i + 1}:${it.text}`));
    }
    // the thread as this device has it now, oldest first, through the newest mail; the previous summary's floor; today
    const ids = (this.threads.get(mail.thread) ?? []).map((id) => this.mailById.get(id)!).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
    const floor = this.floor.get(mail.thread) ?? "";
    return h("summary", v, this.today(), mail.thread, ...ids.map((m) => `${m.id}:${this.fromYou(m)}`), `since:${floor}`);
  }

  /** the one key a (job, mail) is recorded under, for the answer and the task record alike (audit, finding 1) */
  private recKey(job: Job, mail: Mail): string {
    return job === "summary" ? `${mail.thread}@${mail.id}` : mail.id;
  }

  /** the prompt's "from you": the mail's sender is one of the person's own addresses, as this device knows them */
  private fromYou(m: Mail): boolean {
    if (!m.fromOwn) return false;
    return this.knobs.syncedIdentity ? this.allAccounts().includes(m.fromOwn) : this.has(m.fromOwn);
  }

  private apply(job: Job, mail: Mail, answer: string): void {
    this.ledger.applied.get(this.name)!.set(`${job}|${this.recKey(job, mail)}`, answer);
    if (job === "dated") {
      const items = this.open.get(mail.thread) ?? [];
      const r = parseInt(answer.slice(0, 7), 36) / 36 ** 7;
      const r2 = parseInt(answer.slice(-6), 36) / 36 ** 6;
      if (items.length && r < this.model.settleRate) items.shift();
      if (r2 < this.model.itemRate) items.push({ text: h(answer, "item").slice(0, 8), lid: ++this.localSeq });
      this.open.set(mail.thread, items);
    } else {
      const ids = this.threads.get(mail.thread) ?? [];
      this.floor.set(mail.thread, ids[ids.length - 1] ?? mail.id);
    }
  }

  // ---------------------------------------------------------------- one task

  private async task(mark: Mark): Promise<"done" | "retry" | "defer"> {
    const { job } = mark;
    const promoted = mark.promotedAt !== undefined;
    // a summary is of the thread's newest mail by the time it runs
    const mail = mark.mail;
    const t0 = this.sim.now;
    const req = this.request(job, mail);
    const rec: TaskRecord = { device: this.name, job, mail: this.recKey(job, mail), req, result: "model", shareMs: 0, totalMs: 0, modelCalls: 0, waited: false, promoted, backfill: mark.backfill };
    const life = this.lifetime;

    let granted: { key: string; lease: string; gen: number; at: number } | null = null;
    // the account gate (§4.6): share in full only an account another device also holds
    const gate = this.knobs.accountGate ?? "none";
    const peer = gate === "none" || this.peersHave(mail.account);
    const solo = this.sharing() && !peer && gate === "overlapSolo" && this.knobs.protocol !== "lookupPut";
    let soloGen: number | null = null;
    if (this.sharing() && this.knobs.protocol === "lookupPut") {
      // draft 9: look up; a miss calls the model and puts write-once. Nothing is held, nobody waits.
      const key = h("call", this.epochKey!.id, req);
      // an account no other device holds: no lookup, only the put (a device that adds it later finds the answers)
      const look = !peer ? ("solo" as const) : (await race(this.sim, this.net.call(() => this.online(), () => this.server.lookup(this.name, key), LOOKUP_MS), LOOKUP_MS, "timeout" as const)) as LookupRes | "timeout" | "error";
      rec.shareMs = this.sim.now - t0;
      if (this.lifetime !== life) return "retry";
      if (typeof look === "object" || look === "solo") soloGen = this.server.gen; // every response carries the cache generation
      if (typeof look === "object" && look.kind === "hit") {
        const opened = this.openSealed(look.ct, key);
        if (opened) {
          if (opened.req !== req) this.ledger.violations.push(`S1 ${this.name} used an answer made for another request`);
          if (this.sim.stream("mayApply", this.name, req).chance(this.cfg.mayApplyFail ?? 0)) rec.result = "skipped";
          else {
            this.apply(job, mail, opened.text);
            rec.result = "hit";
          }
          return this.finish(rec, t0);
        }
      }
    } else if (this.sharing() && peer) {
      const key = h("call", this.epochKey!.id, req); // HMAC(K_index, request)
      let got: Awaited<ReturnType<Device["obtain"]>>;
      let shareFrom = t0;
      if (this.knobs.claimAfterLimiter && mark.promotedAt === undefined) {
        // a lookup first: a hit takes no limiter slot
        const look = await race(this.sim, this.net.call(() => this.online(), () => this.server.lookup(this.name, key), LOOKUP_MS), LOOKUP_MS, "timeout" as const);
        if (typeof look === "object" && look.kind === "hit") got = look;
        else {
          await this.limiter(false);
          this.slotTaken = true;
          shareFrom = this.sim.now; // the limiter's queue isn't sharing: the cap runs from the claim
          got = await this.obtain(key, mark, rec);
        }
      } else got = await this.obtain(key, mark, rec);
      rec.shareMs = this.sim.now - shareFrom;
      const cap = this.knobs.waitWhileAliveMs ?? SHARE_BUDGET_MS;
      if (rec.shareMs > cap + 100) this.ledger.violations.push(`S7 sharing took ${rec.shareMs} ms on ${this.name}`);
      if (this.lifetime !== life) return "retry";
      // a watched task stops sharing within a second of being watched (lookup budget), whenever that happened
      if (mark.promotedAt !== undefined && this.sim.now - Math.max(mark.promotedAt, t0) > LOOKUP_MS + 100) this.ledger.violations.push(`S9 a promoted task kept waiting on ${this.name}`);
      if (got.kind === "hit") {
        const opened = this.openSealed(got.ct, key);
        if (opened && this.slotTaken) {
          this.slotTaken = false;
          this.minute.pop(); // the slot goes back: no call was made
        }
        if (opened) {
          // the breaker resets only on an answer that opens (audit, finding 4)
          this.fruitless = 0;
          this.breakerMs = 10 * MIN;
          if (opened.req !== req) this.ledger.violations.push(`S1 ${this.name} used an answer made for another request`);
          if (this.sim.stream("mayApply", this.name, req).chance(this.cfg.mayApplyFail ?? 0)) {
            rec.result = "skipped";
          } else {
            this.apply(job, mail, opened.text);
            rec.result = "hit";
          }
          return this.finish(rec, t0);
        }
      } else if (got.kind === "granted") {
        granted = { key, lease: got.lease, gen: got.gen, at: got.at };
      } else if (got.kind === "defer") {
        return "defer";
      }
    }

    // runStructured under its own 100 s deadline, which starts now (§1.3)
    let stopRenew = false;
    if (granted && !this.knobs.fixedLeaseMs) {
      const g = granted;
      const renew = () => {
        if (stopRenew || this.lifetime !== life) return;
        void this.net.call(() => this.online(), () => this.server.renew(this.name, g.key, g.lease), REQUEST_MS);
        this.sim.after(RENEW_EVERY_MS, renew);
      };
      this.sim.after(RENEW_EVERY_MS, renew);
    }
    const ran = await race(this.sim, this.runStructured(req, rec), TASK_DEADLINE_MS, { ok: false as const, cause: "timeout" });
    stopRenew = true;
    if (this.lifetime !== life) return "retry";
    if (!ran.ok) {
      if (granted) this.release(granted);
      rec.result = "failed";
      rec.cause = ran.cause;
      this.finish(rec, t0);
      return "retry";
    }
    this.apply(job, mail, ran.text);
    if (soloGen !== null && !ran.downgraded && this.sharing()) {
      const key = h("call", this.epochKey!.id, req);
      const ct: Sealed = { aad: { key, epoch: this.epochKey!.epoch, kind: "call" }, keyId: this.epochKey!.id, plain: { req, text: ran.text, accepted: true, claimGen: soloGen, claimAt: t0, by: this.name }, size: 1024 + this.sim.stream("size", req).int(3) * 512 };
      const gen = soloGen;
      void (async () => {
        for (let i = 0; i < 1 + (this.knobs.putRetries ?? 0) && this.lifetime === life; i++) {
          const r = await this.net.call<PutRes>(() => this.online(), () => this.server.putSolo(this.name, key, gen, ct), REQUEST_MS);
          if (typeof r === "object") return;
          await this.sim.sleep(2 * SEC);
        }
      })();
    }
    if (solo && !ran.downgraded) {
      // put-only, so a device that adds this account later finds the last 35 days (§4.6)
      const key = h("call", this.epochKey!.id, req);
      const ct: Sealed = { aad: { key, epoch: this.epochKey!.epoch, kind: "call" }, keyId: this.epochKey!.id, plain: { req, text: ran.text, accepted: true, claimGen: this.server.gen, claimAt: this.sim.now, by: this.name }, size: 1024 + this.sim.stream("size", req).int(3) * 512 };
      const gen = this.server.gen;
      void this.net.call(() => this.online(), () => this.server.putSolo(this.name, key, gen, ct), REQUEST_MS);
    }
    if (granted) {
      if (ran.downgraded) this.release(granted);
      else {
        const g = granted;
        const ct: Sealed = { aad: { key: g.key, epoch: this.epochKey!.epoch, kind: "call" }, keyId: this.epochKey!.id, plain: { req, text: ran.text, accepted: true, claimGen: g.gen, claimAt: g.at, by: this.name }, size: 1024 + this.sim.rng.int(3) * 512 };
        void this.publish(g, ct, life);
      }
    }
    return this.finish(rec, t0);
  }

  /** published in the background, after the job has its value; a lost put is retried (it's idempotent) */
  private async publish(g: { key: string; lease: string; gen: number }, ct: Sealed, life: number): Promise<void> {
    const tries = 1 + (this.knobs.putRetries ?? 0);
    for (let i = 0; i < tries && this.lifetime === life; i++) {
      const r = await this.net.call<PutRes>(() => this.online(), () => this.server.put(this.name, g.key, g.lease, g.gen, ct), REQUEST_MS);
      if (typeof r === "object") return;
      await this.sim.sleep(2 * SEC);
    }
  }

  private release(g: { key: string; lease: string }): void {
    void this.net.call(() => this.online(), () => this.server.release(this.name, g.key, g.lease), REQUEST_MS);
  }

  private finish(rec: TaskRecord, t0: number): "done" {
    void t0;
    // from when the work was queued (settle and queue included: audit, finding 9)
    rec.totalMs = this.sim.now - (this.current[rec.job]?.queuedAt ?? t0);
    this.ledger.tasks.push(rec);
    return "done";
  }

  /** opening a sealed answer: AES-GCM fails on a wrong key, epoch, kind or a tampered blob */
  private openSealed(ct: Sealed, key: string): { req: string; text: string } | null {
    if (ct.garbage) return null;
    if (ct.keyId !== this.epochKey!.id) return null;
    if (ct.aad.key !== key || ct.aad.epoch !== this.epochKey!.epoch || ct.aad.kind !== "call") return null;
    if (!ct.plain.accepted) return null;
    return { req: ct.plain.req, text: ct.plain.text };
  }

  // ---------------------------------------------------------------- the share client

  private async obtain(key: string, mark: Mark, rec: TaskRecord): Promise<{ kind: "hit"; ct: Sealed } | { kind: "granted"; lease: string; gen: number; at: number } | { kind: "unshared" } | { kind: "defer" }> {
    const start = this.sim.now;
    let cap = this.knobs.waitWhileAliveMs ?? SHARE_BUDGET_MS;
    if (this.knobs.adaptiveWait) {
      const xs = [...this.recent[mark.job]].sort((a, b) => a - b);
      const p90 = xs.length >= 20 ? xs[Math.floor(0.9 * xs.length)]! : cap;
      cap = Math.max(10 * SEC, Math.min(cap, p90));
    }
    const left = () => cap - (this.sim.now - start);
    // every request also ends the moment a person starts watching the task
    const call = <T>(fn: () => T | Promise<T>, ms: number) =>
      race(this.sim, Promise.race([this.net.call(() => this.online(), fn, ms), mark.promote.promise]), Math.max(0, Math.min(ms, left())), "timeout" as const);
    if (mark.promotedAt !== undefined) {
      // already watched: a lookup alone, not cut short by the promotion that already happened
      const r = (await race(this.sim, this.net.call(() => this.online(), () => this.server.lookup(this.name, key), LOOKUP_MS), LOOKUP_MS, "timeout" as const)) as LookupRes | "timeout" | "error";
      return typeof r === "object" && r.kind === "hit" ? r : { kind: "unshared" };
    }
    const mayWait = this.sim.now >= this.breakerUntil;
    let waitedAny = false;
    let claimTries = 1 + (this.knobs.claimRetries ?? 0);
    const attempt = `${this.name}:${key}:${this.sim.now}:${this.sim.stream("attempt", this.name, key, this.sim.now).int(1e9)}`;
    while (left() > 0) {
      const r = (await call<ClaimRes>(() => this.server.claim(this.name, key, this.knobs.claimAttemptIds ? attempt : undefined), REQUEST_MS)) as ClaimRes | "timeout" | "error" | "promoted";
      if (r === "promoted") return { kind: "unshared" };
      if (r === "timeout" && --claimTries > 0) continue;
      if (typeof r !== "object" || r.kind === "refused") return { kind: "unshared" };
      if (r.kind === "hit") return r;
      if (r.kind === "granted") return r;
      // held
      if (!mayWait) return { kind: "unshared" };
      if (this.knobs.onHeld === "defer" && !waitedAny) return { kind: "defer" };
      if (this.knobs.onHeld === "deferIfBusy" && !waitedAny && mark.defers < 3 && this.otherDue(mark)) {
        mark.defers++;
        return { kind: "defer" };
      }
      let w: WaitRes | "timeout" | "error" | "promoted" = { kind: "held" };
      while (left() > 0 && typeof w === "object" && w.kind === "held") {
        rec.waited = waitedAny = true;
        w = (await call<WaitRes>(() => this.server.wait(this.name, key), 12 * SEC)) as WaitRes | "timeout" | "error" | "promoted";
      }
      if (w === "promoted") return { kind: "unshared" };
      if (typeof w === "object" && w.kind === "hit") return w;
      if (typeof w === "object" && w.kind === "refused" && w.why !== "error") return { kind: "unshared" };
      // free, a dropped wait (eviction), or a timeout: claim again while the budget lasts
    }
    if (waitedAny && this.knobs.breakAfter && ++this.fruitless >= this.knobs.breakAfter) {
      this.breakerUntil = this.sim.now + this.breakerMs;
      this.breakerMs = Math.min(this.breakerMs * 2, this.knobs.breakerMaxMs ?? 4 * 60 * MIN);
      this.fruitless = 0;
    }
    return { kind: "unshared" };
  }

  // ---------------------------------------------------------------- the model (behind the limiter)

  private async limiter(promoted: boolean): Promise<void> {
    if (promoted) return;
    for (;;) {
      const now = this.sim.now;
      while (this.minute.length && now - this.minute[0]! >= MIN) this.minute.shift();
      if (this.minute.length < PER_MINUTE) {
        this.minute.push(now);
        return;
      }
      await this.sim.sleep(MIN - (now - this.minute[0]!) + 1);
    }
  }

  private async callModel(req: string, rec: TaskRecord): Promise<{ ok: true; text: string; valid: boolean } | { ok: false; cause: string }> {
    // the first call may already hold the slot it took before claiming
    if (this.slotTaken) this.slotTaken = false;
    else await this.limiter(this.current[rec.job]?.promotedAt !== undefined);
    if (!this.online()) return { ok: false, cause: "offline" };
    rec.modelCalls++;
    this.ledger.modelCallsByReq.set(req, (this.ledger.modelCallsByReq.get(req) ?? 0) + 1);
    const m = this.model;
    // its own stream: the same device, mail, attempt and call draw the same latency, failure and answer with sharing on or off
    const rng = this.sim.stream("model", this.name, req, this.current[rec.job]?.attempts ?? 0, rec.modelCalls);
    const ms = rng.chance(m.tailRate) ? m.tailMs * (0.8 + 0.4 * rng.next()) : rng.lognormal(m.medianMs, m.sigma);
    await this.sim.sleep(ms);
    const r = this.recent[rec.job];
    r.push(ms);
    if (r.length > 200) r.shift();
    if (!this.online()) return { ok: false, cause: "offline" };
    if (rng.chance(m.failRate)) return { ok: false, cause: "provider" };
    return { ok: true, text: h(req, this.name, rng.next()), valid: !rng.chance(m.invalidRate) };
  }

  private async runStructured(req: string, rec: TaskRecord): Promise<{ ok: true; text: string; downgraded: boolean } | { ok: false; cause: string }> {
    const pick = this.sim.stream("ladder", this.name, req, this.current[rec.job]?.attempts ?? 0);
    const downgraded = pick.chance(this.model.downgradeRate);
    const first = await this.callModel(req, rec);
    if (!first.ok) return first;
    if (first.valid) return { ok: true, text: first.text, downgraded };
    // a repair: a new request with the error; the accepted text is the repair's
    const repair = await this.callModel(h(req, "repair"), rec);
    if (!repair.ok) return repair;
    if (pick.chance(this.model.repairFailRate)) return { ok: false, cause: "invalid_output" };
    return { ok: true, text: repair.text, downgraded };
  }

  queued(): number {
    return this.queues.dated.length + this.queues.summary.length;
  }
}
