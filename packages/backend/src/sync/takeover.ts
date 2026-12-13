import { HOME_HOLD_MS, HOME_STALE_MS, type HomeView } from "@terno/cloud-protocol";
import { FORWARD_TAKEOVER_MS, type Address, type ForwardHomeState } from "@terno/core";
import type { ForwardFloor, MailStore, SyncRecord } from "@terno/store";
import { normalizeAddress } from "@terno/sync";
import { DEVICE_KIND, InvalidRecord, readDeviceRecord, type KindAdapter } from "./kinds";
import type { ForwardHomes, HomesEngine, KnownHome, TakeAnswer } from "./homes";
import type { ShareFailure } from "./transport";

/**
 * Plan 321 §5, taking an account's forward home over, and what the windows show of the homes (§8).
 *
 * - **Offered** on every other device holding the account (a synced forward approved for it there) once its home hasn't
 *   confirmed for a day by the server's clock, released it, or was removed from the account's devices (at once then).
 * - **The take** is the person's ("Send them from this Mac"): one `homes/set` the object accepts only then, answering the
 *   old home's last contact and sent-through time. By the mail server's receive time, mail up to the sent-through time
 *   was the old home's; from an hour after its last contact (its own release: from the release) this Mac forwards itself,
 *   from the marks of the last three days past plan 116's live-only gates, once it may send (`activeAfter`); the stretch
 *   between, and mail a forwarding category took in on another device while the home was away, is put to the person
 *   ("Forward them" / "Leave them"), never sent on its own. Each account's floor keeps ordinary planning off what came
 *   before; the backlog counts against plan 116's daily cap as any forward does.
 * - **A planned move** made by the old home: the new home's floor is the hand-over point the move reports.
 * - **Which devices hold an account** (the home's picker): each device's own `mailAt` record, its addresses, sealed.
 *
 * Kept across restarts (the device's own scope): floors, the question, a backlog waiting for `activeAfter`, and a take
 * under way (its provisional floor and what the question needs), so a take whose answer was lost is split as it should
 * be once its replay is answered (the code review's A5). Idle: one timer, only while another device's home will turn a
 * day old. The question's count reads the marks a page at a time, yielding between pages, and is kept until what it
 * reads changes (A15).
 */

/** each device's mail addresses, for the home's picker (account-free, ungated; key: the install id) */
export const MAIL_AT_KIND = "mailAt";

/** where this Mac keeps its take-overs (sync_state, the device's own scope) */
const STATE_SCOPE = "~device";
const STATE_KEY = "forwardTakeover";
/** setTimeout's longest delay; a later moment re-arms when it runs out */
const MAX_DELAY = 2 ** 31 - 1;
/** marks read per page of a take-over's backlog (one store transaction each, a turn yielded between) */
const BACKLOG_PAGE = 500;
/** a question's count is kept this long at most (a filing elsewhere may change it) */
const COUNT_TTL_MS = 30_000;

/** what the take-over needs of the records engine */
export interface TakeoverEngine extends HomesEngine {
  readonly acct: string;
  current(kind: string, key: string): Promise<SyncRecord | null>;
  writeLocal(kind: string, key: string, next: { value: unknown }): Promise<void>;
}

export interface ForwardTakeoverHost {
  store: Pick<MailStore, "accounts" | "forwards" | "syncRecords">;
  homes: Pick<ForwardHomes, "home" | "take" | "holding" | "mayForward">;
  /** a turn for the rest of the backend between pages of the marks */
  yieldTurn?(): Promise<void>;
  engine(): TakeoverEngine | null;
  /** the account's devices as Devices last listed them (null: not listed) */
  members(): ReadonlySet<string> | null;
  /** the account has a synced forward this Mac may send (approved for it here) */
  offered(accountId: number): Promise<boolean>;
  /** plan 426: what a take-over here carries on (the notice names it) */
  carried(accountId: number): Promise<readonly { name: string; to: Address[] }[]>;
  /** plan 426: the person takes the account over here: what the notice named is approved here */
  approveTaken(accountId: number): Promise<void>;
  /** rules a device holding the account hasn't approved for it as they are now */
  unapproved(): Promise<readonly { kind: "category" | "filter"; id: number; accountId: number }[]>;
  /** forwards were planned: the queue looks */
  planned(): void;
  /** what the windows show changed */
  changed(): void;
  now(): number;
  log(level: "info" | "warn", message: string, extra?: unknown): void;
}

/** the stretch a take-over couldn't be sure of, put to the person (receive times; `filedAfter` on this Mac's clock) */
interface Question {
  installId: string;
  device: string | null;
  from: number;
  to: number;
  filedAfter: number;
}

/** a take under way: the home it replaces as this Mac knew it, and the floor it had before the take's provisional one */
interface Taking {
  installId: string;
  device: string | null;
  released: boolean;
  had: number | null;
}

interface Stored {
  /** per address: marks received up to this aren't planned (the old home's, or the question's) */
  floors: Record<string, number>;
  /** per address: the take-over's own stretch, planned once this Mac may send (`activeAfter`) */
  backlog: Record<string, number>;
  questions: Record<string, Question>;
  taking: Record<string, Taking>;
}

/** the `mailAt` kind: nothing to apply (the picker reads the mirror) */
export const mailAtAdapter: KindAdapter = {
  kind: MAIL_AT_KIND,
  family: null,
  applyRemote: async (c) => {
    if (!c.deleted && !readMailAt(c.value)) throw new InvalidRecord();
  },
};

export type TakeResult = { ok: true } | { ok: false; failure: ShareFailure | { kind: "notSyncing" } | { kind: "notAway" } };

type Counted = { messages: number; first: number | null; last: number | null };

export class ForwardTakeover {
  private state: Stored = { floors: {}, backlog: {}, questions: {}, taking: {} };
  private loaded: Promise<void> | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private saving: Promise<unknown> = Promise.resolve();
  /** each address's question count, with what it was counted from (A15) */
  private counts = new Map<string, { key: string; at: number; n: Counted }>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(private readonly host: ForwardTakeoverHost) {}

  /** the record kind of each device's addresses */
  adapter(): KindAdapter {
    return mailAtAdapter;
  }

  // ───────────────────────────── what planning reads ─────────────────────────────

  /** each account's floor (marks up to it aren't planned here) */
  async floors(): Promise<ForwardFloor[]> {
    await this.load();
    const out: ForwardFloor[] = [];
    for (const a of await this.host.store.accounts.list()) {
      const after = this.state.floors[normalizeAddress(a.email)];
      if (after !== undefined) out.push({ accountId: a.id, after });
    }
    return out;
  }

  // ───────────────────────────── the windows ─────────────────────────────

  /** what the forward dialog and the notices show of each account's home (empty while this Mac doesn't sync) */
  async view(): Promise<Map<number, Omit<ForwardHomeState, "accountId" | "home">>> {
    await this.load();
    const out = new Map<number, Omit<ForwardHomeState, "accountId" | "home">>();
    const engine = this.host.engine();
    if (!engine) return out;
    const offset = engine.serverNow() - this.host.now();
    const unapproved = await this.host.unapproved();
    const holders = await this.holders(engine);
    for (const a of await this.host.store.accounts.list()) {
      const address = normalizeAddress(a.email);
      const k = this.host.homes.home(address);
      const offered = await this.host.offered(a.id);
      const away = offered && k && !k.self && k.installId && this.takeable(k, engine.serverNow()) ? { device: await this.deviceName(engine, k.installId), since: k.homeSeenAt === null ? null : k.homeSeenAt - offset, forwards: (await this.host.carried(a.id)).map((f) => ({ name: f.name, to: f.to })) } : null;
      // the question is the home's: a Mac that lost the home again asks nothing (G12)
      const q = k?.self && !k.released ? this.state.questions[address] : undefined;
      let unsure: ForwardHomeState["unsure"] = null;
      if (q) {
        const n = await this.count(a.id, address, q, unapproved);
        if (n.messages > 0) unsure = { device: q.device, count: n.messages, from: n.first!, to: n.last! };
      }
      const devices = (holders.get(address) ?? []).filter((d) => d.installId !== engine.installId);
      out.set(a.id, { holding: await this.host.homes.holding(a.id), away, unsure, devices, notHere: false });
    }
    return out;
  }

  // ───────────────────────────── the person's ─────────────────────────────

  /**
   * "Send them from this Mac": take the account's home over from the device that's away, and split its mail. The
   * provisional floor and what the split needs are kept before the request goes; the split itself is made from the
   * server's answer (`taken`), whenever it comes (a replay's after a lost answer: A5).
   */
  async take(accountId: number): Promise<TakeResult> {
    await this.load();
    const engine = this.host.engine();
    const account = await this.host.store.accounts.get(accountId);
    if (!engine || !account) return { ok: false, failure: { kind: "notSyncing" } };
    const address = normalizeAddress(account.email);
    const k = this.host.homes.home(address);
    if (!k || k.self || !k.installId || !this.takeable(k, engine.serverNow())) return { ok: false, failure: { kind: "notAway" } };
    const device = await this.deviceName(engine, k.installId);
    // plan 426: the person's take is their approval here, before anything this Mac plans for the account
    await this.host.approveTaken(accountId);
    // the floor goes first, as the take's answer will put it (the old home's last confirmation, as known): planning that
    // runs the moment this Mac may send never reaches the old home's mail
    const had = this.state.taking[address]?.had ?? this.state.floors[address] ?? null;
    this.state.taking[address] = { installId: k.installId, device, released: k.released, had };
    this.state.floors[address] = Math.max(had ?? 0, (k.homeSeenAt ?? engine.serverNow()) + (k.released ? 0 : HOME_HOLD_MS) - 1);
    await this.save();
    const res = await this.host.homes.take(accountId, k.installId);
    this.host.changed();
    // refused for sure: `takeRefused` put the floor back; not heard: the replay finishes it
    return res.ok ? { ok: true } : { ok: false, failure: res.failure };
  }

  /** A take of this Mac's was answered (the person's, a replay's, or a first home's): the split is kept before this Mac may send. */
  async taken(accountId: number, t: TakeAnswer): Promise<void> {
    await this.load();
    const account = await this.host.store.accounts.get(accountId);
    if (!account) return;
    const address = normalizeAddress(account.email);
    const ctx = this.state.taking[address];
    const p = t.previous;
    const engine = this.host.engine();
    if (p) {
      // the split is kept whether or not the engine still runs: this Mac may send once the take is answered (A5)
      const serverNow = engine?.serverNow() ?? this.host.now();
      const offset = serverNow - this.host.now();
      // receive times are the mail servers', near the server's clock: the split is on it
      const contact = p.lastContact ?? serverNow;
      // whether the old home had let go is the server's to say (the final review's G8: a release this Mac hadn't heard
      // of yet, or one it had that another take undid); not said (an older server): as this Mac saw it, else held
      const released = p.released ?? ctx?.released ?? false;
      const sure = contact + (released ? 0 : HOME_HOLD_MS);
      const oldest = serverNow - FORWARD_TAKEOVER_MS;
      const from = Math.max(oldest, (p.sentThrough ?? oldest - 1) + 1);
      this.state.floors[address] = Math.max(ctx?.had ?? 0, sure - 1);
      this.state.backlog[address] = sure;
      this.state.questions[address] = { installId: p.installId, device: ctx?.device ?? (engine ? await this.deviceName(engine, p.installId) : null), from, to: sure, filedAfter: contact - offset };
      this.counts.delete(address);
    }
    delete this.state.taking[address];
    await this.save();
    this.host.changed();
  }

  /** a take of this Mac's was refused for sure: its provisional floor goes back to what it was */
  async takeRefused(accountId: number): Promise<void> {
    await this.load();
    const account = await this.host.store.accounts.get(accountId);
    if (!account) return;
    const address = normalizeAddress(account.email);
    const ctx = this.state.taking[address];
    if (!ctx) return;
    if (ctx.had === null) delete this.state.floors[address];
    else this.state.floors[address] = ctx.had;
    delete this.state.taking[address];
    await this.save();
    this.host.changed();
  }

  /** marks received up to `at` aren't this Mac's to plan (forwarding turned on here for mail sync managed: from now on) */
  async floorAt(accountId: number, at: number): Promise<void> {
    await this.load();
    const account = await this.host.store.accounts.get(accountId);
    if (!account) return;
    const address = normalizeAddress(account.email);
    this.state.floors[address] = Math.max(this.state.floors[address] ?? 0, at);
    await this.save();
  }

  /** this Mac isn't the account's home any more: the stretch put to the person and its own backlog go with it (G12) */
  async lost(accountId: number): Promise<void> {
    await this.load();
    const account = await this.host.store.accounts.get(accountId);
    if (!account) return;
    const address = normalizeAddress(account.email);
    if (!this.state.questions[address] && this.state.backlog[address] === undefined) return;
    delete this.state.questions[address];
    delete this.state.backlog[address];
    this.counts.delete(address);
    await this.save();
    this.host.changed();
  }

  /** "Forward them" (true) or "Leave them": the stretch the take-over couldn't be sure of. */
  answer(accountId: number, forward: boolean): Promise<number> {
    return this.serial(async () => {
      await this.load();
      const account = await this.host.store.accounts.get(accountId);
      const address = account ? normalizeAddress(account.email) : null;
      const q = address ? this.state.questions[address] : undefined;
      if (!q || !address) return 0;
      let planned = 0;
      // only the home forwards them: one that lost the home meanwhile drops the question (G12)
      const k = this.host.homes.home(address);
      if (forward && k?.self && !k.released) {
        const now = this.host.now();
        const skipRules = await this.host.unapproved();
        const stretch = await this.scan({ accountId, from: q.from, to: q.to, now, skipRules }, true);
        const late = await this.scan({ accountId, from: 0, to: q.from, filedAfter: q.filedAfter, now, skipRules }, true);
        planned = stretch.made + late.made;
      }
      delete this.state.questions[address];
      this.counts.delete(address);
      await this.save();
      if (planned) this.host.planned();
      this.host.changed();
      return planned;
    });
  }

  // ───────────────────────────── what the homes say ─────────────────────────────

  /** This Mac became the account's home by the old home's move: its hand-over point is the floor, kept before anything plans (G2). */
  async became(accountId: number, view: HomeView): Promise<void> {
    await this.load();
    const account = await this.host.store.accounts.get(accountId);
    // a move keeps the old home's sent-through time (its hand-over point)
    if (!account || view.sentThrough === null) return;
    const address = normalizeAddress(account.email);
    this.state.floors[address] = Math.max(this.state.floors[address] ?? 0, view.sentThrough);
    await this.save();
    this.host.changed();
  }

  /** This Mac may send the account's forwards now: a take-over's own stretch waiting for `activeAfter` is planned. */
  resumed(accountId: number): Promise<void> {
    return this.serial(async () => {
      await this.load();
      const account = await this.host.store.accounts.get(accountId);
      if (account) await this.runBacklog(accountId, normalizeAddress(account.email));
    }).catch((error: unknown) => this.host.log("warn", "forward take-over: the backlog couldn't be planned", error instanceof Error ? error.name : error));
  }

  /**
   * A pull, Devices listing, a home's change: this Mac's own `mailAt` record follows its accounts; the windows read the
   * homes again; the timer is the moment the next home away turns a day old.
   */
  refresh(): void {
    void this.serial(async () => {
      await this.load();
      await this.ownRecord();
      await this.forgetOld();
      this.arm();
      this.host.changed();
    }).catch((error: unknown) => this.host.log("warn", "forward take-over couldn't look", error instanceof Error ? error.name : error));
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  // ───────────────────────────── inside ─────────────────────────────

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.chain.then(work, work);
    this.chain = run.catch(() => {});
    return run;
  }

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      const raw = (await this.host.store.syncRecords.state.all(STATE_SCOPE)).get(STATE_KEY);
      this.state = parse(raw);
    })().catch(() => {
      // the store wasn't open yet (a start): read again next time, never taken as nothing kept
      this.loaded = null;
    });
    return this.loaded;
  }

  /** what's kept, as it is when the write runs (writes queue: the last one wins) */
  private save(): Promise<void> {
    const run = this.saving.then(async () => {
      const s = this.state;
      const empty = !Object.keys(s.floors).length && !Object.keys(s.backlog).length && !Object.keys(s.questions).length && !Object.keys(s.taking).length;
      await this.host.store.syncRecords.state.set(STATE_SCOPE, [{ k: STATE_KEY, v: empty ? null : JSON.stringify(s) }]);
    });
    this.saving = run.catch(() => {});
    return run;
  }

  /** a take-over's backlog a page of marks at a time (one store transaction each), a turn yielded between pages */
  private async scan(p: Omit<Parameters<MailStore["forwards"]["backlog"]>[0], "plan" | "after" | "limit">, plan: boolean): Promise<Counted & { made: number }> {
    const out = { messages: 0, first: null as number | null, last: null as number | null, made: 0 };
    for (let after: number | undefined = undefined; ; ) {
      const page = await this.host.store.forwards.backlog({ ...p, plan, after, limit: BACKLOG_PAGE });
      out.messages += page.messages;
      out.made += page.made.length;
      if (page.first !== null) out.first = out.first === null ? page.first : Math.min(out.first, page.first);
      if (page.last !== null) out.last = out.last === null ? page.last : Math.max(out.last, page.last);
      if (page.next === null) return out;
      after = page.next;
      await this.host.yieldTurn?.();
    }
  }

  /** a home another device holds may be taken over: released, removed from the account's devices, or a day without confirming */
  private takeable(k: KnownHome, serverNow: number): boolean {
    if (k.released || k.homeSeenAt === null) return true;
    const members = this.host.members();
    if (members && members.size && k.installId && !members.has(k.installId)) return true;
    return serverNow - k.homeSeenAt >= HOME_STALE_MS;
  }

  /** the take-over's own stretch (from an hour after the old home's last contact), once this Mac may send */
  private async runBacklog(accountId: number, address: string): Promise<void> {
    const from = this.state.backlog[address];
    if (from === undefined || !(await this.host.homes.mayForward(accountId))) return;
    const engine = this.host.engine();
    const now = this.host.now();
    const made = await this.scan({ accountId, from, to: (engine?.serverNow() ?? now) + FORWARD_TAKEOVER_MS, now, skipRules: await this.host.unapproved() }, true);
    delete this.state.backlog[address];
    await this.save();
    if (made.made) {
      this.host.log("info", "forward take-over: planned what came after the old home's hour", { count: made.made });
      this.host.planned();
    }
  }

  /** the question's count, kept until what it reads changes: the question, the rules' approvals, a new mark (A15) */
  private async count(accountId: number, address: string, q: Question, skipRules: Awaited<ReturnType<ForwardTakeoverHost["unapproved"]>>): Promise<Counted> {
    const key = JSON.stringify([q, skipRules, await this.host.store.forwards.lastMark()]);
    const had = this.counts.get(address);
    const now = this.host.now();
    if (had && had.key === key && now - had.at < COUNT_TTL_MS) return had.n;
    const stretch = await this.scan({ accountId, from: q.from, to: q.to, now, skipRules }, false);
    const late = await this.scan({ accountId, from: 0, to: q.from, filedAfter: q.filedAfter, now, skipRules }, false);
    const firsts = [stretch.first, late.first].filter((x): x is number => x !== null);
    const lasts = [stretch.last, late.last].filter((x): x is number => x !== null);
    const n = { messages: stretch.messages + late.messages, first: firsts.length ? Math.min(...firsts) : null, last: lasts.length ? Math.max(...lasts) : null };
    this.counts.set(address, { key, at: now, n });
    return n;
  }

  /** floors and questions whose mail is past every mark (three days) go (a backlog reaches to now: it goes once planned, or with the home) */
  private async forgetOld(): Promise<void> {
    const engine = this.host.engine();
    const oldest = (engine?.serverNow() ?? this.host.now()) - FORWARD_TAKEOVER_MS;
    let changed = false;
    for (const [address, after] of Object.entries(this.state.floors)) if (after < oldest) changed = delete this.state.floors[address];
    for (const [address, q] of Object.entries(this.state.questions)) if (q.to < oldest) changed = delete this.state.questions[address];
    if (changed) await this.save();
  }

  /** this Mac's `mailAt` record says the addresses it holds (written only when they changed) */
  private async ownRecord(): Promise<void> {
    const engine = this.host.engine();
    if (!engine) return;
    const addresses = [...new Set((await this.host.store.accounts.list()).map((a) => normalizeAddress(a.email)))].sort();
    const mine = await engine.current(MAIL_AT_KIND, engine.installId);
    const had = mine && !mine.deleted ? readMailAt(mine.value) : null;
    if (had && had.addresses.join("\n") === addresses.join("\n")) return;
    await engine.writeLocal(MAIL_AT_KIND, engine.installId, { value: { addresses } });
  }

  /** each address's devices (by their `mailAt` records), named, among the account's devices when they're listed */
  private async holders(engine: TakeoverEngine): Promise<Map<string, { installId: string; name: string }[]>> {
    const out = new Map<string, { installId: string; name: string }[]>();
    const members = this.host.members();
    for (let after: string | null = null; ; ) {
      const page = await this.host.store.syncRecords.listByKind(engine.acct, MAIL_AT_KIND, after, 200);
      for (const r of page) {
        const v = r.deleted ? null : readMailAt(r.value);
        if (!v || (members && members.size && !members.has(r.key))) continue;
        const name = await this.deviceName(engine, r.key);
        if (!name) continue;
        for (const address of v.addresses) out.set(address, [...(out.get(address) ?? []), { installId: r.key, name }]);
      }
      if (page.length < 200) break;
      after = page.at(-1)!.key;
    }
    return out;
  }

  private async deviceName(engine: TakeoverEngine, installId: string): Promise<string | null> {
    const r = await engine.current(DEVICE_KIND, installId);
    return r && !r.deleted ? (readDeviceRecord(r.value)?.name ?? null) : null;
  }

  /** one timer: the moment the soonest home another device holds turns a day old (none while there's none) */
  private arm(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const engine = this.host.engine();
    if (this.stopped || !engine) return;
    void (async () => {
      const serverNow = engine.serverNow();
      let next = Infinity;
      for (const a of await this.host.store.accounts.list()) {
        const k = this.host.homes.home(a.email);
        if (!k || k.self || !k.installId || this.takeable(k, serverNow) || !(await this.host.offered(a.id))) continue;
        next = Math.min(next, k.homeSeenAt! + HOME_STALE_MS);
      }
      if (next === Infinity || this.stopped) return;
      const delay = Math.min(MAX_DELAY, Math.max(0, next - serverNow));
      this.timer = setTimeout(() => {
        this.timer = null;
        this.refresh();
      }, delay);
      (this.timer as { unref?: () => void }).unref?.();
    })().catch(() => {});
  }
}

/** a `mailAt` record's value: the device's normalized mail addresses */
export function readMailAt(value: string): { addresses: string[] } | null {
  try {
    const v = JSON.parse(value) as { addresses?: unknown } | null;
    if (!v || !Array.isArray(v.addresses) || v.addresses.length > 200 || !v.addresses.every((a) => typeof a === "string" && a.length <= 320)) return null;
    return { addresses: v.addresses as string[] };
  } catch {
    return null;
  }
}

function parse(raw: string | undefined): Stored {
  const out: Stored = { floors: {}, backlog: {}, questions: {}, taking: {} };
  if (!raw) return out;
  try {
    const v = JSON.parse(raw) as Partial<Stored>;
    const n = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
    for (const [k, x] of Object.entries(v.floors ?? {})) if (n(x)) out.floors[k] = x;
    for (const [k, x] of Object.entries(v.backlog ?? {})) if (n(x)) out.backlog[k] = x;
    for (const [k, q] of Object.entries(v.questions ?? {})) {
      if (q && typeof q.installId === "string" && n(q.from) && n(q.to) && n(q.filedAfter)) out.questions[k] = { installId: q.installId, device: typeof q.device === "string" ? q.device : null, from: q.from, to: q.to, filedAfter: q.filedAfter };
    }
    for (const [k, t] of Object.entries(v.taking ?? {})) {
      if (t && typeof t.installId === "string") out.taking[k] = { installId: t.installId, device: typeof t.device === "string" ? t.device : null, released: t.released === true, had: n(t.had) ? t.had : null };
    }
  } catch {
    // unreadable: nothing kept (floors are a guard for three days at most)
  }
  return out;
}
