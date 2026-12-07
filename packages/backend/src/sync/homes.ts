import { HOME_HOLD_MS, type HomesSetResponse, type HomeView } from "@terno/cloud-protocol";
import type { MailStore } from "@terno/store";
import { normalizeAddress } from "@terno/sync";
import type { HomesSetBody } from "./engine";
import type { ShareFailure, ShareResult } from "./transport";

/**
 * Plan 321 §5: the forward home of each mail account, on this Mac. Only an account's home sends its synced forwards,
 * and only within an hour of confirming it's still the home (on the server's corrected clock, never this Mac's, which
 * pauses while it sleeps), and once its `activeAfter` has passed. Everything else keeps plan 116's behaviour: an
 * account with no synced forward (sync off, never paired, or simply none) forwards exactly as today.
 *
 * - **What it knows** comes from every pull (`engine.homes()`) and every `homes/set` answer, kept by address (Gmail on
 *   one Mac and IMAP on another are one home) and across restarts, so a home whose sharing was deleted (`410
 *   share_gone`) goes on forwarding locally.
 * - **Confirming:** before new mail is ingested when the last confirmation is older than 15 minutes (at most 1 s of the
 *   pass's time), after a pass with new mail once its forwards have had their 10 s and their sends settled, and twice a
 *   day while idle; one timer for the soonest, none unless this Mac is some account's home. The sent-through time it
 *   reports is the receive time just before the earliest marked message not finished (store's `unfinishedSince`), never
 *   past the start of the last pass whose forwards settled.
 * - **Losing the home** (another device took it, or this Mac released or moved it): its forwards waiting or held are
 *   cancelled and its undispatched sends taken back (`ops.cancelForwardOp`). **Gaining it**, or its hour coming back:
 *   the sends parked for it go (`ops.resumeHome`) and the marks it skipped are planned.
 * - **Take, move, release** are the person's (the take-over and the forward dialog: sync/takeover.ts) and leaving
 *   sync's: signed `homes/set` requests through the records engine. An account with a synced forward and no home yet
 *   gets its first from a device that approved the forward for it (the server keeps the first take).
 */

/** before new mail, a confirmation older than this is made again (well inside the hour, so a busy home never holds) */
export const HOME_CONFIRM_FRESH_MS = 15 * 60_000;
/** a home with no mail confirms this long after its last confirmation: twice a day, so Terno knows it's there */
export const HOME_IDLE_CONFIRM_MS = 12 * 3_600_000;
/** after a pass with new mail, its forwards' 10 s and their sends settle before the sent-through time is reported */
export const HOME_SETTLE_MS = 30_000;
/** a pass's start, less this, is a receive time its listing took in whole (a server's clock and indexing lag) */
export const RECEIVE_SLACK_MS = 10 * 60_000;
/** Forwarding's first look waits this long at most for the pull that says who the home is */
export const HOME_FIRST_LOOK_MS = 2_000;
/** ingest waits this long at most for a confirmation */
const CONFIRM_BUDGET_MS = 1_000;
/** a planned move waits this long at most for the account's queue to finish */
const MOVE_DRAIN_MS = 60_000;
/** leaving sync waits this long at most for each release */
const RELEASE_BUDGET_MS = 3_000;
/** where this Mac keeps what it knows of its homes (sync_state, the device's own scope) */
const STATE_SCOPE = "~device";
const STATE_KEY = "forwardHomes";
/** why its queue dropped: another device forwards this account's mail now */
export const OTHER_DEVICE_REASON = "forward.reason.otherDevice";
/** setTimeout's longest delay; a later moment re-arms when it runs out */
const MAX_DELAY = 2 ** 31 - 1;

/** what the homes need of the records engine (RecordsEngine) */
export interface HomesEngine {
  readonly installId: string;
  homes(): readonly HomeView[];
  addressToken(address: string): string;
  setHome(req: HomesSetBody): Promise<ShareResult<HomesSetResponse> | null>;
  serverNow(): number;
  /** the pull running now, if any */
  settled(): Promise<void>;
}

export interface ForwardHomesHost {
  store: Pick<MailStore, "accounts" | "forwards" | "ops" | "syncRecords">;
  /** the records engine while this Mac syncs (paired, its switch on); null otherwise */
  engine(): HomesEngine | null;
  /** the account's sharing was deleted for good (`410 share_gone`): the home goes on forwarding locally */
  gone(): boolean;
  /** a filter that forwards reads bodies: the sent-through time waits for bodies too */
  bodiesRead(): Promise<boolean>;
  /** what forward planning has started is written (the sent-through time is read after it) */
  forwardsPlanned(): Promise<void>;
  /** the account's forwards waiting, being queued or sending have finished, or `ms` has passed */
  drained(accountId: number, ms: number): Promise<void>;
  /** this Mac may send the account's forwards again: its parked sends go, the marks it skipped are planned */
  resumed(accountId: number): void;
  /** another device is the account's home: its forward sends were taken back (what they touched) */
  dropped(accountId: number, touched: number[]): void;
  /**
   * This Mac became the account's home (`view`: as the server has it). `taken`: by its own take (the take's caller splits
   * the mail); otherwise the old home moved it here, and `view.sentThrough` is its hand-over point.
   */
  became?(accountId: number, view: HomeView, taken: boolean): void;
  /**
   * The account has no home yet and this Mac may be its first (a synced forward approved for it here): it takes it. The
   * server keeps the first take; another device's is refused, and the next pull says whose it is.
   */
  mayClaim?(accountId: number): Promise<boolean>;
  /** what this Mac knows of a home changed (the windows' forward state reads it again) */
  changed?(): void;
  now(): number;
  log(level: "info" | "warn", message: string, extra?: unknown): void;
}

/** a home as this Mac knows it */
export interface KnownHome {
  /** this Mac is the home */
  self: boolean;
  installId: string | null;
  released: boolean;
  /** the server's time of the home's last confirmation */
  homeSeenAt: number | null;
  sentThrough: number | null;
  /** the server's time from which the home may send */
  activeAfter: number;
}

/** what a take answers: when this Mac may send, and the home it replaced (its last contact and sent-through time) */
export type HomeTake =
  | { ok: true; activeAfter: number; previous: { installId: string; lastContact: number | null; sentThrough: number | null } | null }
  | { ok: false; failure: ShareFailure | { kind: "notSyncing" } };

interface Stored {
  homes: Record<string, KnownHome>;
  /** per address: the start (server time, less the slack) of the last pass whose forwards settled */
  through: Record<string, number>;
}

const isHome = (k: KnownHome | undefined): k is KnownHome => !!k && k.self && !k.released;

export class ForwardHomes {
  private known = new Map<string, KnownHome>();
  private through = new Map<string, number>();
  /** a settled pass's start not yet reported (adopted at the next confirmation) */
  private pending = new Map<string, number>();
  /** this Mac's own clock at each address's last good confirmation */
  private confirmedAt = new Map<string, number>();
  /** a confirmation that couldn't go: the next pass tries again whatever its age */
  private failed = new Set<string>();
  /** this Mac's clock when a pass's forwards will have settled, per address */
  private settleAt = new Map<string, number>();
  /** what each account was last allowed (a change to allowed resumes it) */
  private allowed = new Map<number, boolean>();
  /** accounts whose home is being moved: nothing new is planned for them */
  private moving = new Set<number>();
  /** addresses this Mac is taking now (its own take: `became` says so) */
  private taking = new Set<string>();
  /** addresses whose first take this Mac tried this run (refused: the next pull says whose it is) */
  private claimed = new Set<string>();
  /** a pull has said what the server has of this Mac's addresses' homes (none listed: none there) */
  private heard = false;
  private synced: (accountId: number) => boolean | Promise<boolean> = () => false;
  private loaded: Promise<void> | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private armedAt: number | null = null;
  private stopped = false;

  constructor(private readonly host: ForwardHomesHost) {}

  /** plan 321's records feed this: whether an account has a synced forward (none until they do) */
  useSyncedForwards(fn: (accountId: number) => boolean | Promise<boolean>): void {
    this.synced = fn;
    this.kick();
  }

  /** a forward rule changed: whether each account is gated (and may get its first home) is looked at again */
  rulesChanged(): void {
    this.kick();
  }

  /** when the timer runs next (null: none armed); for tests */
  get nextAt(): number | null {
    return this.armedAt;
  }

  /** what this Mac knows of an address's home */
  home(address: string): KnownHome | null {
    return this.known.get(normalizeAddress(address)) ?? null;
  }

  // ───────────────────────────── what sending asks ─────────────────────────────

  /** whether the account's forwards may go from this Mac now (true for one with no synced forward: plan 116) */
  async mayForward(accountId: number): Promise<boolean> {
    if (!(await this.synced(accountId))) return true;
    const may = await this.allows(accountId);
    // held now: the next confirmation that allows it again resumes what waited
    if (!may) this.allowed.set(accountId, false);
    return may;
  }

  /** Plan 321 §8: this Mac is the account's home and holds its queue ("Waiting for Terno before forwarding") */
  async holding(accountId: number): Promise<boolean> {
    if (!(await this.synced(accountId)) || this.host.gone()) return false;
    const address = await this.addressOf(accountId);
    return address !== null && isHome(this.known.get(address)) && !(await this.allows(accountId));
  }

  private async allows(accountId: number): Promise<boolean> {
    const address = await this.addressOf(accountId);
    // a gone account's send fails on its own
    if (address === null) return true;
    await this.load();
    const k = this.known.get(address);
    // sharing deleted: the home it was goes on locally, as plan 116 does; any other device stays off
    if (this.host.gone()) return isHome(k);
    const engine = this.host.engine();
    if (!engine || !isHome(k) || k.homeSeenAt === null) return false;
    const now = engine.serverNow();
    return now - k.homeSeenAt < HOME_HOLD_MS && now >= k.activeAfter;
  }

  /** the accounts whose forwards this Mac may not plan or send now */
  async heldAccounts(): Promise<number[]> {
    const out: number[] = [];
    for (const a of await this.host.store.accounts.list()) if (!(await this.mayForward(a.id))) out.push(a.id);
    return out;
  }

  /** …and those it plans nothing new for: an account whose home it's moving too (what it queued still goes) */
  async planningHeld(): Promise<number[]> {
    return [...new Set([...(await this.heldAccounts()), ...this.moving])];
  }

  /** accounts with a synced forward: their eligibility marks are kept for a take-over, and written while one exists */
  async keepAccounts(): Promise<number[]> {
    const out: number[] = [];
    for (const a of await this.host.store.accounts.list()) if (await this.synced(a.id)) out.push(a.id);
    return out;
  }

  /** live mail of this account is marked (a synced forward exists for it, whether or not this Mac is its home) */
  async marks(accountId: number): Promise<boolean> {
    return this.synced(accountId);
  }

  /** The ops worker parked a forward's send: it goes at once if this Mac may send it now; another home's is taken back. */
  async parked(accountId: number): Promise<void> {
    if (await this.mayForward(accountId)) return this.host.resumed(accountId);
    const address = await this.addressOf(accountId);
    const k = address === null ? undefined : this.known.get(address);
    if (k && !isHome(k) && !this.host.gone()) await this.drop(accountId);
  }

  // ───────────────────────────── pulls and passes ─────────────────────────────

  /** what a pull (or a `homes/set` answer) said of this Mac's addresses' homes */
  pulled(views: readonly HomeView[]): void {
    this.heard = true;
    void this.serial(() => this.update(views)).catch((error: unknown) => this.host.log("warn", "forward homes couldn't be read", error instanceof Error ? error.name : error));
  }

  /** Forwarding's first look: the pull that says who the home is (and a stale home's confirmation), 2 s at most. */
  async ready(): Promise<void> {
    await this.load();
    if (!(await this.keepAccounts()).length || !this.host.engine()) return;
    await within(HOME_FIRST_LOOK_MS, (async () => {
      await this.host.engine()?.settled();
      await this.refresh();
      await this.confirmStale();
    })());
  }

  /** what the engine's last pull said, taken in now (a pull that just finished) */
  refresh(): Promise<void> {
    return this.serial(() => this.update(this.host.engine()?.homes() ?? []));
  }

  /** a wake, the network back: a home whose confirmation is stale confirms */
  wake(): void {
    void this.confirmStale().catch(() => {});
  }

  /** Before a pass ingests new mail: a home confirms when its last confirmation is over 15 minutes old (≤ 1 s). */
  async beforeIngest(accountId: number): Promise<void> {
    if (this.stopped || !(await this.synced(accountId))) return;
    const address = await this.addressOf(accountId);
    if (address === null || !(await this.stale(address))) return;
    await within(CONFIRM_BUDGET_MS, this.confirm(accountId, address));
  }

  /**
   * A pass finished (`startedAt`: this Mac's clock when it began). What its server took in before then is in, so once
   * its forwards have settled the sent-through time may reach it; with new mail, the home confirms that a little later.
   */
  async passDone(accountId: number, startedAt: number, newMail: boolean): Promise<void> {
    if (this.stopped || !(await this.synced(accountId))) return;
    const engine = this.host.engine();
    const address = await this.addressOf(accountId);
    if (!engine || address === null || !isHome(this.known.get(address))) return;
    const start = startedAt + (engine.serverNow() - this.host.now()) - RECEIVE_SLACK_MS;
    this.pending.set(address, Math.max(this.pending.get(address) ?? 0, start));
    if (newMail && !this.settleAt.has(address)) this.settleAt.set(address, this.host.now() + HOME_SETTLE_MS);
    this.arm();
  }

  // ───────────────────────────── the person's and leaving's ─────────────────────────────

  /** Take the account's home, replacing `replaces` (null: there's none). */
  async take(accountId: number, replaces: string | null): Promise<HomeTake> {
    const engine = this.host.engine();
    const address = await this.addressOf(accountId);
    if (!engine || address === null) return { ok: false, failure: { kind: "notSyncing" } };
    this.taking.add(address);
    let res: ShareResult<HomesSetResponse> | null;
    try {
      res = await engine.setHome({ op: "take", token: engine.addressToken(address), replaces });
      if (!res) return { ok: false, failure: { kind: "notSyncing" } };
      if (!res.ok) return { ok: false, failure: res.failure };
      await this.serial(() => this.update(engine.homes()));
    } finally {
      this.taking.delete(address);
    }
    this.confirmedAt.set(address, this.host.now());
    const p = res.value.previous;
    return { ok: true, activeAfter: res.value.activeAfter, previous: p && { installId: p.installId, lastContact: p.homeSeenAt, sentThrough: p.sentThrough } };
  }

  /** The home hands itself to another device: nothing new is planned, its queue finishes, then the move (the new home sends at once). */
  async move(accountId: number, to: string): Promise<boolean> {
    const engine = this.host.engine();
    const address = await this.addressOf(accountId);
    if (!engine || address === null || !isHome(this.known.get(address))) return false;
    this.moving.add(accountId);
    try {
      await this.host.drained(accountId, MOVE_DRAIN_MS);
      // the hand-over point: everything this Mac marked (what it didn't finish is cancelled as it leaves)
      await this.confirm(accountId, address, { handOver: true });
      const res = await engine.setHome({ op: "move", token: engine.addressToken(address), to });
      if (!res?.ok) return false;
      await this.serial(() => this.update(engine.homes()));
      return !isHome(this.known.get(address));
    } finally {
      this.moving.delete(accountId);
      this.kick();
    }
  }

  /** The home lets go (removing the mail account, leaving sync): signed, no Pro needed; its queue drops. */
  async release(accountId: number): Promise<void> {
    const engine = this.host.engine();
    const address = await this.addressOf(accountId);
    if (!engine || address === null || !isHome(this.known.get(address))) return;
    const res = await within(RELEASE_BUDGET_MS, engine.setHome({ op: "release", token: engine.addressToken(address) }));
    if (res?.ok) await this.serial(() => this.update(engine.homes()));
    // let go whether or not the release was heard: this Mac stops sending the account's synced forwards
    else await this.serial(async () => this.forget(address, accountId));
  }

  /** This Mac leaves sync (the switch off, signing out): each home it holds is released and its queue drops. */
  async leaveSync(): Promise<void> {
    await this.load();
    for (const a of await this.host.store.accounts.list()) await this.release(a.id).catch(() => {});
    await this.serial(async () => {
      for (const a of await this.host.store.accounts.list()) {
        const address = normalizeAddress(a.email);
        if (isHome(this.known.get(address))) await this.forget(address, a.id);
      }
      this.known.clear();
      this.through.clear();
      this.pending.clear();
      this.settleAt.clear();
      // syncing again starts from what its first pull says (never a first take on what this Mac forgot)
      this.heard = false;
      this.claimed.clear();
      await this.save();
    });
    this.arm();
    this.host.changed?.();
  }

  /** the backend is stopping: no timer outlives it */
  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.armedAt = null;
  }

  // ───────────────────────────── inside ─────────────────────────────

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.chain.then(work, work);
    this.chain = run.catch(() => {});
    return run;
  }

  private async addressOf(accountId: number): Promise<string | null> {
    const a = await this.host.store.accounts.get(accountId);
    return a ? normalizeAddress(a.email) : null;
  }

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      const raw = (await this.host.store.syncRecords.state.all(STATE_SCOPE)).get(STATE_KEY);
      const v = parse(raw);
      for (const [address, k] of Object.entries(v.homes)) this.known.set(address, k);
      for (const [address, t] of Object.entries(v.through)) this.through.set(address, t);
    })().catch(() => {});
    return this.loaded;
  }

  private async save(): Promise<void> {
    const v: Stored = { homes: Object.fromEntries(this.known), through: Object.fromEntries(this.through) };
    await this.host.store.syncRecords.state.set(STATE_SCOPE, [{ k: STATE_KEY, v: this.known.size || this.through.size ? JSON.stringify(v) : null }]);
  }

  /** what the engine says of each held account's address now; a home lost drops its queue; what may send now goes */
  private async update(views: readonly HomeView[]): Promise<void> {
    await this.load();
    const engine = this.host.engine();
    if (!engine || this.stopped) return;
    const byToken = new Map(views.map((v) => [v.token, v]));
    let changed = false;
    for (const a of await this.host.store.accounts.list()) {
      const address = normalizeAddress(a.email);
      const view = byToken.get(engine.addressToken(address));
      const before = this.known.get(address);
      const next: KnownHome | undefined = view && { self: view.installId === engine.installId, installId: view.installId, released: view.released, homeSeenAt: view.homeSeenAt, sentThrough: view.sentThrough, activeAfter: view.activeAfter };
      if (JSON.stringify(before) === JSON.stringify(next)) continue;
      changed = true;
      if (next) this.known.set(address, next);
      else this.known.delete(address);
      // another device is the home now (or this Mac released it), or one became it while this Mac held sends parked
      // for no home: what this Mac queued for it goes. A home row gone (an epoch change that couldn't map it) holds.
      const another = !!next && next.installId !== null && !next.released && !next.self;
      if (next && (isHome(before) ? !isHome(next) : another && (!before || (before as KnownHome).installId !== next.installId || (before as KnownHome).released))) await this.forget(address, a.id);
      if (view && isHome(next) && !isHome(before)) this.host.became?.(a.id, view, this.taking.has(address));
      if (next) this.claimed.delete(address);
    }
    if (changed) {
      await this.save();
      this.host.changed?.();
    }
    await this.reconcile();
    await this.claimFirst();
  }

  /** the account's queue drops, and what this Mac kept for reporting it as the home */
  private async forget(address: string, accountId: number): Promise<void> {
    this.pending.delete(address);
    this.settleAt.delete(address);
    this.confirmedAt.delete(address);
    this.failed.delete(address);
    const k = this.known.get(address);
    if (k && isHome(k)) this.known.set(address, { ...k, self: false });
    if (await this.synced(accountId)) await this.drop(accountId);
  }

  private async drop(accountId: number): Promise<void> {
    const now = this.host.now();
    const { opIds } = await this.host.store.forwards.leaveHome(accountId, OTHER_DEVICE_REASON, now);
    const touched: number[] = [];
    for (const id of opIds) touched.push(...(await this.host.store.ops.cancelForwardOp(id, OTHER_DEVICE_REASON, now)).touched);
    this.allowed.set(accountId, false);
    this.host.log("info", "forwards: another device is an account's home");
    this.host.dropped(accountId, touched);
  }

  /** each account that may send now and couldn't before goes again */
  private async reconcile(): Promise<void> {
    for (const a of await this.host.store.accounts.list()) {
      if (!(await this.synced(a.id))) {
        this.allowed.delete(a.id);
        continue;
      }
      const was = this.allowed.get(a.id);
      const may = await this.allows(a.id);
      this.allowed.set(a.id, may);
      if (may && was !== true) this.host.resumed(a.id);
    }
    this.arm();
  }

  /**
   * Plan 321 §5: an account with a synced forward and no home (none listed by a pull this run) gets its first: this Mac
   * takes it when it may (its forward approved for the account here). Outside the chain: a take updates through it.
   */
  private async claimFirst(): Promise<void> {
    const engine = this.host.engine();
    if (!this.heard || !engine || this.stopped || this.host.gone() || !this.host.mayClaim) return;
    for (const a of await this.host.store.accounts.list()) {
      const address = normalizeAddress(a.email);
      if (this.known.has(address) || this.claimed.has(address) || this.taking.has(address) || !(await this.synced(a.id)) || !(await this.host.mayClaim(a.id))) continue;
      this.claimed.add(address);
      void this.take(a.id, null).then(
        (r) => !r.ok && this.host.log("info", "forwards: another device became an account's first home", r.failure.kind),
        () => {},
      );
    }
  }

  /** a confirmation is due before new mail: over 15 minutes old, or the last one couldn't go */
  private async stale(address: string): Promise<boolean> {
    await this.load();
    if (!isHome(this.known.get(address)) || !this.host.engine()) return false;
    const at = this.confirmedAt.get(address);
    return this.failed.has(address) || at === undefined || this.host.now() - at >= HOME_CONFIRM_FRESH_MS;
  }

  private async confirmStale(): Promise<void> {
    for (const a of await this.host.store.accounts.list()) {
      const address = normalizeAddress(a.email);
      if ((await this.synced(a.id)) && (await this.stale(address))) await this.confirm(a.id, address);
    }
  }

  /** The home's confirmation, with its sent-through time (`handOver`: a planned move's, everything marked); true while it's still the home. */
  private async confirm(accountId: number, address: string, o: { handOver?: boolean } = {}): Promise<boolean> {
    const engine = this.host.engine();
    if (!engine || this.stopped || !isHome(this.known.get(address))) return false;
    const sentThrough = await this.sentThrough(accountId, address, o.handOver === true);
    const res = await engine.setHome({ op: "confirm", token: engine.addressToken(address), sentThrough });
    if (!res?.ok) {
      this.failed.add(address);
      return false;
    }
    this.failed.delete(address);
    this.confirmedAt.set(address, this.host.now());
    // it reported the settled pass's start already: no settle confirmation left for it
    if (!this.pending.has(address)) this.settleAt.delete(address);
    await this.serial(() => this.update(engine.homes()));
    return isHome(this.known.get(address));
  }

  /**
   * The receive time up to which the home has sent or cancelled everything: just before its earliest marked message not
   * finished, never past the start of the last pass whose forwards settled (adopted now: planning done).
   */
  private async sentThrough(accountId: number, address: string, handOver = false): Promise<number> {
    await this.host.forwardsPlanned();
    if (handOver) {
      // planning stopped and the queue drained: what this Mac marked is its own, up to what it didn't finish
      const marked = (await this.host.store.forwards.markedThrough(accountId)) ?? 0;
      const open = await this.host.store.forwards.unfinishedSince(accountId, { bodies: await this.host.bodiesRead() });
      return Math.max(0, open === null ? marked : Math.min(marked, open - 1), this.known.get(address)?.sentThrough ?? 0);
    }
    const pending = this.pending.get(address);
    if (pending !== undefined) {
      this.through.set(address, Math.max(this.through.get(address) ?? 0, pending));
      this.pending.delete(address);
      await this.save();
    }
    const settled = this.through.get(address) ?? this.known.get(address)?.sentThrough ?? 0;
    const unfinished = await this.host.store.forwards.unfinishedSince(accountId, { bodies: await this.host.bodiesRead() });
    return Math.max(0, unfinished === null ? settled : Math.min(settled, unfinished - 1));
  }

  /** look again soon (a predicate plugged in, a move over): the transitions and the timer */
  private kick(): void {
    if (this.stopped) return;
    void this.serial(() => this.reconcile()).catch(() => {});
  }

  /**
   * One timer for the soonest of: a pass's settle confirmation, a home's twice-a-day confirmation, and a new home's
   * `activeAfter` (its forwards may go then). None unless this Mac is some account's home and syncing.
   */
  private arm(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.armedAt = null;
    const engine = this.host.engine();
    if (this.stopped || !engine) return;
    const now = this.host.now();
    const offset = engine.serverNow() - now;
    let next = Infinity;
    for (const [address, k] of this.known) {
      if (!isHome(k)) continue;
      next = Math.min(next, (this.confirmedAt.get(address) ?? now) + HOME_IDLE_CONFIRM_MS);
      const at = this.settleAt.get(address);
      if (at !== undefined) next = Math.min(next, at);
      if (k.activeAfter - offset > now) next = Math.min(next, k.activeAfter - offset);
    }
    if (next === Infinity) return;
    const delay = Math.min(MAX_DELAY, Math.max(0, next - now));
    this.armedAt = now + delay;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.armedAt = null;
      void this.due().catch((error: unknown) => this.host.log("warn", "a forward home couldn't confirm", error instanceof Error ? error.name : error));
    }, delay);
    // never keeps a quitting process alive
    (this.timer as { unref?: () => void }).unref?.();
  }

  /** the timer: settle and idle confirmations due now, then what may send */
  private async due(): Promise<void> {
    const now = this.host.now();
    for (const a of await this.host.store.accounts.list()) {
      if (this.stopped) return;
      const address = normalizeAddress(a.email);
      if (!isHome(this.known.get(address))) continue;
      const settle = this.settleAt.get(address);
      const idle = (this.confirmedAt.get(address) ?? now) + HOME_IDLE_CONFIRM_MS;
      if ((settle !== undefined && settle <= now) || idle <= now) {
        this.settleAt.delete(address);
        if (await this.synced(a.id)) await this.confirm(a.id, address);
      }
    }
    await this.serial(() => this.reconcile());
  }
}

function parse(raw: string | undefined): Stored {
  const out: Stored = { homes: {}, through: {} };
  if (!raw) return out;
  try {
    const v = JSON.parse(raw) as Partial<Stored>;
    const n = (x: unknown) => (typeof x === "number" && Number.isSafeInteger(x) ? x : null);
    for (const [address, k] of Object.entries(v.homes ?? {})) {
      if (!k || typeof k !== "object" || typeof k.self !== "boolean") continue;
      out.homes[address] = { self: k.self, installId: typeof k.installId === "string" ? k.installId : null, released: k.released === true, homeSeenAt: n(k.homeSeenAt), sentThrough: n(k.sentThrough), activeAfter: n(k.activeAfter) ?? 0 };
    }
    for (const [address, t] of Object.entries(v.through ?? {})) if (n(t) !== null) out.through[address] = t;
  } catch {
    // unreadable: known again from the next pull
  }
  return out;
}

/** a promise, waited for at most `ms` (its result, or undefined) */
function within<T>(ms: number, work: Promise<T>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return Promise.race([work, new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), ms)))]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}
