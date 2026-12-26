import { HOME_HOLD_MS, PRO_RETENTION_MS, type HomesSetResponse, type HomeView } from "@terno/cloud-protocol";
import type { DevicesStatus } from "@terno/core";
import { captureError } from "@terno/core/diag";
import type { MailStore } from "@terno/store";
import { normalizeAddress } from "@terno/sync";
import type { HomesSetBody } from "./engine";
import type { ShareFailure, ShareResult } from "./transport";

/**
 * Plan 321 §5: the forward home of each mail account, on this Mac. Only an account's home sends its synced forwards,
 * and only within an hour of confirming it's still the home (on the server's corrected clock, never this Mac's, which
 * pauses while it sleeps), and once its `activeAfter` has passed. An account sync never managed forwards exactly as
 * plan 116 does.
 *
 * One durable rule (the code review's A1, G1): which accounts sync manages (`managed`) and which of them this Mac is
 * the home of are kept across restarts and whatever happens to syncing here. While the records engine runs, the managed
 * set follows the synced forward rules; while it doesn't (Pro lapsed, sharing gone, syncing off, removed, signed out)
 * it stands as it was. So:
 * - **Pro lapsed:** the home keeps confirming through a light link (`homes/set` confirm needs no Pro) and sending;
 *   every other device stays off.
 * - **Sharing gone (`410`):** only a home that can show it was the last goes on, locally (plan 116): a view newer than any
 *   it heard said it was the home within GONE_PROOF_MS, and no take or move of its own waits for an answer. A take or a
 *   move needs Pro, and the object goes only 180 days after the last use under Pro, so nothing changed hands after that
 *   view (the final review's A1). Any doubt (two Macs that each last saw themselves the home): neither sends until the
 *   person picks "Forward from this Mac too".
 * - **Syncing off, signing out, removed:** this Mac isn't the home any more (its release, or the removal) and stops.
 * - **Any other device** sends a formerly synced forward only once the person turns forwarding on here for the account
 *   (`forwardHere`, with the dialog's warning that other devices may forward it too).
 *
 * - **What it knows** comes from every pull (`engine.homes()`) and every `homes/set` answer, kept by address (Gmail on
 *   one Mac and IMAP on another are one home), and only ever moves forward: each view's revision is the object's, and
 *   one older than the newest heard is never taken (a pull begun before a move, a release or a confirmation: G1).
 * - **Which accounts sync manages** is read conservatively: a state kept by an older build (no `managed`) counts every
 *   address it knew a home for; one that can't be read counts every account, until the records engine says (A3).
 * - **Becoming the home** (a move here, a take): its floor is kept before this Mac knows itself the home, so nothing
 *   plans the old home's mail in between (A5).
 * - **Confirming:** before new mail is ingested when the last confirmation is older than 15 minutes (at most 1 s of the
 *   pass's time), after a pass with new mail once its forwards have had their 10 s and their sends settled, and twice a
 *   day while idle, counted from the last confirmation the server has (`homeSeenAt`, kept across restarts: G4). A
 *   confirmation that can't go tries again on a backoff up to half an hour, or when the network comes back (A14). One
 *   timer for the soonest, none unless this Mac is some account's home or has a request to finish.
 * - **The sent-through time** it reports is the receive time just before the earliest marked message not finished, never
 *   past the start of the last pass whose forwards settled, and never past a stretch whose planning was held until a
 *   sweep has planned it (G3).
 * - **Takes and moves** are kept before their request goes and replayed until their answer is heard (A5, A4): planning
 *   holds meanwhile, and a take's split (the old home's mail, the person's question) is kept before this Mac may send.
 * - **Losing the home:** its forwards waiting or held are cancelled and its undispatched sends taken back; the take-over's
 *   questions go with it. **Gaining it**, or its hour coming back: the parked sends go and the marks it skipped are planned.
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
/** a request that couldn't go is tried again after this, doubling up to HOME_RETRY_MAX_MS (never a tight loop: A14) */
export const HOME_RETRY_MS = 30_000;
export const HOME_RETRY_MAX_MS = 30 * 60_000;
/** ingest waits this long at most for a confirmation */
const CONFIRM_BUDGET_MS = 1_000;
/** a planned move waits this long at most for the account's queue to finish */
const MOVE_DRAIN_MS = 60_000;
/** leaving sync waits this long at most for each release */
const RELEASE_BUDGET_MS = 3_000;
/**
 * After `share_gone`, a home goes on alone only if the server said it was the home this recently (this Mac's clock). The
 * object goes PRO_RETENTION_MS after the last use under Pro (counted daily), and only Pro takes or moves a home, so a
 * view this recent came after the last change of hands; half of it leaves room for any clock (the final review's A1).
 */
export const GONE_PROOF_MS = PRO_RETENTION_MS / 2;
/** "the server said this Mac is the home" is kept again once it's this much newer (no write on every pull) */
const HEARD_STEP_MS = 3_600_000;
/** where this Mac keeps what it knows of its homes (sync_state, the device's own scope) */
const STATE_SCOPE = "~device";
const STATE_KEY = "forwardHomes";
/** why its queue dropped: another device forwards this account's mail now */
export const OTHER_DEVICE_REASON = "forward.reason.otherDevice";
/** setTimeout's longest delay; a later moment re-arms when it runs out */
const MAX_DELAY = 2 ** 31 - 1;

/** what the homes need of the records engine (RecordsEngine), or of the light link that only confirms (HomesLink) */
export interface HomesEngine {
  readonly installId: string;
  homes(): readonly HomeView[];
  addressToken(address: string): string;
  setHome(req: HomesSetBody): Promise<ShareResult<HomesSetResponse> | null>;
  serverNow(): number;
  /** the pull running now, if any */
  settled(): Promise<void>;
}

/** a take this Mac made, as the server answered it (`released`: the home it replaced had let go; null: an older server) */
export interface TakeAnswer {
  activeAfter: number;
  previous: { installId: string; lastContact: number | null; sentThrough: number | null; released: boolean | null } | null;
}

/** a planned move: done, not done (Terno, the device), or not now (its forwards aren't finished in order: A2) */
export type MoveResult = { ok: true } | { ok: false; unfinished?: true };

export interface ForwardHomesHost {
  store: Pick<MailStore, "accounts" | "forwards" | "ops" | "syncRecords">;
  /** the records engine while this Mac syncs (paired, its switch on); null otherwise */
  engine(): HomesEngine | null;
  /** what confirms a home while no records engine runs (Pro lapsed, syncing on here); null otherwise */
  link?(): Promise<HomesEngine | null>;
  /** where this Mac stands with its devices (after `410 share_gone` the home goes on forwarding locally) */
  standing(): DevicesStatus;
  /** a filter that forwards reads bodies: the sent-through time waits for bodies too */
  bodiesRead(): Promise<boolean>;
  /** what forward planning has started is written (the sent-through time is read after it) */
  forwardsPlanned(): Promise<void>;
  /** a planned move's hand-off: the account's marks up to `through` (message ids) planned, though its planning holds */
  planThrough?(accountId: number, through: number): Promise<void>;
  /** the account's forwards waiting, being queued or sending have finished, or `ms` has passed */
  drained(accountId: number, ms: number): Promise<void>;
  /** this Mac may send the account's forwards again: its parked sends go, and the marks it skipped are planned (awaited) */
  resumed(accountId: number): Promise<void>;
  /** another device is the account's home: its forward sends were taken back (what they touched) */
  dropped(accountId: number, touched: number[]): void;
  /** this Mac became the account's home by the old home's move (`view.sentThrough`: its hand-over point); kept before anything plans */
  became?(accountId: number, view: HomeView): Promise<void>;
  /** a take of this Mac's was answered: its split is kept (durably) before this Mac may send */
  taken?(accountId: number, take: TakeAnswer): Promise<void>;
  /** a take of this Mac's was refused for sure (another device's home, or it isn't away) */
  takeRefused?(accountId: number): Promise<void>;
  /** this Mac isn't the account's home any more: what a take-over left to the person goes */
  lost?(accountId: number): Promise<void>;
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
  /** the object's revision of this view (null: an older server's) */
  rev: number | null;
}

/** what a take answers: when this Mac may send, and the home it replaced (its last contact and sent-through time) */
export type HomeTake = ({ ok: true } & TakeAnswer) | { ok: false; failure: ShareFailure | { kind: "notSyncing" } };

interface Stored {
  homes: Record<string, KnownHome>;
  /** per address: the start (server time, less the slack) of the last pass whose forwards settled */
  through: Record<string, number>;
  /** addresses whose forwards sync manages (frozen while no engine runs); null: unknown, every account counts (A3) */
  managed: string[] | null;
  /** per address: the newest revision heard of its home (an older view is never taken, even once its row went: G1) */
  revs: Record<string, number>;
  /** per address: this Mac's clock when the server last said this Mac is the home (A1) */
  heard: Record<string, number>;
  /** per address, once sharing is gone: whether this Mac showed it was the last home (decided once: A1) */
  gone: Record<string, boolean>;
  /** per address: a settled pass's start not yet reported */
  pending: Record<string, number>;
  /** addresses whose planning was held since the last sweep that planned them: the sent-through time stays (G3) */
  unswept: string[];
  /** takes asked and not surely answered: replayed until they are (A5) */
  takes: Record<string, { replaces: string | null }>;
  /** moves handed over and not surely answered (`point`: the hand-over point): sending holds until they are (A4) */
  moves: Record<string, { to: string; point: number }>;
}

const isHome = (k: KnownHome | undefined): k is KnownHome => !!k && k.self && !k.released;
/** a failure after which the request may have gone or may go later: it's tried again, never taken as a no */
const uncertain = (f: ShareFailure | { kind: "notSyncing" }) => f.kind === "unreachable" || f.kind === "busy" || f.kind === "notSyncing";

export class ForwardHomes {
  private known = new Map<string, KnownHome>();
  private through = new Map<string, number>();
  private managed = new Set<string>();
  /** which accounts sync manages isn't known (a state that couldn't be read): every account counts until the engine says */
  private managedUnknown = false;
  /** the kept state couldn't be read yet (a start): every account counts as managed meanwhile, never free to send */
  private unread = false;
  private revs = new Map<string, number>();
  private heardAt = new Map<string, number>();
  private goneVerdicts = new Map<string, boolean>();
  private pending = new Map<string, number>();
  private unswept = new Set<string>();
  private takes = new Map<string, { replaces: string | null }>();
  private moves = new Map<string, { to: string; point: number }>();
  /** each address's last held planning (a counter): a sweep begun after it clears `unswept` */
  private heldSeq = new Map<string, number>();
  private seq = 0;
  /** requests that couldn't go (a confirmation, a take, a move): how many in a row, and when the next try is (this Mac's clock) */
  private failures = new Map<string, { count: number; at: number }>();
  /** this Mac's clock when a pass's forwards will have settled, per address */
  private settleAt = new Map<string, number>();
  /** what each account was last allowed (a change to allowed resumes it) */
  private allowed = new Map<number, boolean>();
  /** accounts whose home is being moved: nothing new is planned for them while the queue drains */
  private moving = new Set<number>();
  /** addresses this Mac is taking now (a pull naming it the home isn't a move here) */
  private taking = new Set<string>();
  /** addresses whose first take the server refused: tried again after the next pull (A13) */
  private claimed = new Set<string>();
  /** a pull has said what the server has of this Mac's addresses' homes (none listed: none there) */
  private heard = false;
  private synced: (accountId: number) => boolean | Promise<boolean> = () => false;
  /** the last link looked up (the timer reads the server's clock from it; null: nothing confirms now) */
  private lastLink: HomesEngine | null = null;
  private loaded: Promise<void> | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private saving: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private armedAt: number | null = null;
  private stopped = false;

  constructor(private readonly host: ForwardHomesHost) {}

  /** plan 321's records feed this: whether an account has a synced forward, read while the records engine runs */
  useSyncedForwards(fn: (accountId: number) => boolean | Promise<boolean>): void {
    this.synced = fn;
    this.kick();
  }

  /** a forward rule changed (or was approved here): whether each account is managed, and a first home, looked at again */
  rulesChanged(): void {
    this.kick();
  }

  /** where this Mac stands changed (lapsed, removed, syncing off): a home removed stops; the timer follows */
  standingChanged(): void {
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

  /** `home`, once what was kept is read (plan 426: at the backend's start, before anything else read it) */
  async homeKept(address: string): Promise<KnownHome | null> {
    await this.load();
    return this.home(address);
  }

  // ───────────────────────────── what sending asks ─────────────────────────────

  /** whether the account's forwards may go from this Mac now (true for one sync doesn't manage: plan 116) */
  async mayForward(accountId: number): Promise<boolean> {
    const address = await this.addressOf(accountId);
    // a gone account's send fails on its own
    if (address === null || !(await this.isManaged(accountId, address))) return true;
    const may = await this.allows(address);
    if (!may) {
      // held now: the next confirmation that allows it again resumes what waited, and plans what was skipped
      this.allowed.set(accountId, false);
      this.held(address);
    }
    return may;
  }

  /** Plan 321 §8: this Mac is the account's home and holds its queue ("Waiting for Terno before forwarding") */
  async holding(accountId: number): Promise<boolean> {
    const address = await this.addressOf(accountId);
    if (address === null || !(await this.isManaged(accountId, address)) || this.host.standing() === "gone") return false;
    return isHome(this.known.get(address)) && !(await this.allows(address));
  }

  /**
   * Plan 321 §5 (A1): the accounts sync manages whose forwards this Mac doesn't sync now and won't send as their home
   * (syncing off, removed, signed out, a lapse here with no link or where it isn't the home, sharing gone where it can't
   * show it was the last home): the dialog offers to forward them from here too (the final review's G9).
   */
  async notHere(): Promise<number[]> {
    await this.load();
    if (this.host.engine()) return [];
    const gone = this.host.standing() === "gone";
    const link = gone ? null : await this.link();
    const out: number[] = [];
    for (const a of await this.host.store.accounts.list()) {
      const address = normalizeAddress(a.email);
      if (!(await this.isManaged(a.id, address))) continue;
      // the home goes on: confirming over its link (held meanwhile, never offered), or the last home after share_gone
      const sends = isHome(this.known.get(address)) && (gone ? await this.lastHome(address) : link !== null);
      if (!sends) out.push(a.id);
    }
    return out;
  }

  /**
   * "Forward from this Mac too": the person turns forwarding on here for an account sync managed, while this Mac doesn't
   * sync (the dialog warns their other devices may forward it too). Plan 116's from now on, until syncing starts again.
   */
  async forwardHere(accountId: number): Promise<boolean> {
    const address = await this.addressOf(accountId);
    if (address === null || !(await this.notHere()).includes(accountId)) return false;
    // what was this Mac's as a home (a send parked under it) never goes now: from now on only
    if (isHome(this.known.get(address))) await this.serial(() => this.forget(address, accountId));
    if (this.managedUnknown) {
      // an unknown set becomes every account but this one, so the others stay off
      for (const a of await this.host.store.accounts.list()) this.managed.add(normalizeAddress(a.email));
      this.managedUnknown = false;
    }
    this.managed.delete(address);
    await this.save();
    this.allowed.delete(accountId);
    await this.serial(() => this.reconcile());
    return true;
  }

  private async allows(address: string): Promise<boolean> {
    await this.load();
    // a take or a move not surely answered: nothing goes until it is
    if (this.takes.has(address) || this.moves.has(address)) return false;
    const k = this.known.get(address);
    if (!isHome(k)) return false;
    const standing = this.host.standing();
    // sharing deleted: the home it was goes on locally, as plan 116 does, if it can show it was the last (A1)
    if (standing === "gone") return this.lastHome(address);
    if (standing === "removed" || standing === "setUpElsewhere") return false;
    const link = await this.link();
    if (!link || k.homeSeenAt === null) return false;
    const now = link.serverNow();
    return now - k.homeSeenAt < HOME_HOLD_MS && now >= k.activeAfter;
  }

  /**
   * After `share_gone` (A1): whether this Mac was surely the address's last home, decided once and kept: a view of the
   * newest revision it heard named it the home within GONE_PROOF_MS (a take or a move needs Pro, the object goes 180 days
   * after the last use of it), and no take or move of its own waits for an answer. Otherwise nobody can say who the last
   * home was (two Macs may each have seen themselves it): it holds until the person turns forwarding on here.
   */
  private async lastHome(address: string): Promise<boolean> {
    await this.load();
    const had = this.goneVerdicts.get(address);
    if (had !== undefined) return had;
    const heard = this.heardAt.get(address);
    const sure = isHome(this.known.get(address)) && !this.takes.has(address) && !this.moves.has(address) && heard !== undefined && this.host.now() - heard < GONE_PROOF_MS;
    this.goneVerdicts.set(address, sure);
    await this.save();
    return sure;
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

  /** accounts sync manages: their eligibility marks are kept for a take-over, and written whether or not this Mac is the home */
  async keepAccounts(): Promise<number[]> {
    const out: number[] = [];
    for (const a of await this.host.store.accounts.list()) if (await this.isManaged(a.id, normalizeAddress(a.email))) out.push(a.id);
    return out;
  }

  /** live mail of this account is marked (sync manages its forwards, whether or not this Mac is its home) */
  async marks(accountId: number): Promise<boolean> {
    const address = await this.addressOf(accountId);
    return address !== null && this.isManaged(accountId, address);
  }

  /** The ops worker parked a forward's send: it goes at once if this Mac may send it now; another home's is taken back. */
  async parked(accountId: number): Promise<void> {
    if (await this.mayForward(accountId)) return this.host.resumed(accountId);
    const address = await this.addressOf(accountId);
    const k = address === null ? undefined : this.known.get(address);
    if (k && !isHome(k) && this.host.standing() !== "gone") await this.drop(accountId);
  }

  // ───────────────────────────── pulls and passes ─────────────────────────────

  /** what a pull (or a `homes/set` answer) said of this Mac's addresses' homes (taken in when the promise settles) */
  pulled(views: readonly HomeView[]): Promise<void> {
    this.heard = true;
    // a first take the server refused is asked again once a pull has said whose home it is (A13)
    this.claimed.clear();
    return this.serial(() => this.update(views, this.host.engine())).catch((error: unknown) => this.host.log("warn", "forward homes couldn't be read", error instanceof Error ? error.name : error));
  }

  /** Forwarding's first look: the pull that says who the home is (and a stale home's confirmation), 2 s at most. */
  async ready(): Promise<void> {
    await this.load();
    if (!(await this.keepAccounts()).length && !this.takes.size && !this.moves.size) return;
    await within(HOME_FIRST_LOOK_MS, (async () => {
      await this.host.engine()?.settled();
      await this.refresh();
      await this.replay();
      await this.confirmStale();
    })());
    // a restart: the timer from what's kept (an idle confirmation counted from the server's last, a request to finish)
    this.arm();
  }

  /** what the engine's last pull said, taken in now (a pull that just finished) */
  refresh(): Promise<void> {
    const engine = this.host.engine();
    return this.serial(() => this.update(engine?.homes() ?? [], engine));
  }

  /** a wake, the network back: a home whose confirmation is stale confirms; requests waiting to be finished go now */
  wake(): void {
    void (async () => {
      for (const f of this.failures.values()) f.at = 0;
      await this.replay();
      await this.confirmStale();
    })().catch(() => {});
  }

  /** Before a pass ingests new mail: a home confirms when its last confirmation is over 15 minutes old (≤ 1 s). */
  async beforeIngest(accountId: number): Promise<void> {
    const address = await this.addressOf(accountId);
    if (this.stopped || address === null || !(await this.isManaged(accountId, address)) || !(await this.stale(address))) return;
    await within(CONFIRM_BUDGET_MS, this.confirm(address));
  }

  /**
   * A pass finished (`startedAt`: this Mac's clock when it began). What its server took in before then is in, so once
   * its forwards have settled the sent-through time may reach it; with new mail, the home confirms that a little later.
   */
  async passDone(accountId: number, startedAt: number, newMail: boolean): Promise<void> {
    if (this.stopped) return;
    // plan 566: load once (cached) before short-circuiting so a lapsed-Pro restart still sees a persisted home
    await this.load();
    if (this.stopped || !this.hasHome()) return;
    const address = await this.addressOf(accountId);
    if (this.stopped || address === null || !(await this.isManaged(accountId, address)) || !isHome(this.known.get(address))) return;
    const link = await this.link();
    if (!link || this.stopped || !isHome(this.known.get(address))) return;
    // whole milliseconds: it's kept, and goes to the server as `sentThrough`, an integer there (a fraction is refused, and
    // the home's confirmations with it: plan 574)
    const start = Math.floor(startedAt + (link.serverNow() - this.host.now())) - RECEIVE_SLACK_MS;
    this.pending.set(address, Math.max(this.pending.get(address) ?? 0, start));
    void this.save();
    if (newMail && !this.settleAt.has(address)) this.settleAt.set(address, this.host.now() + HOME_SETTLE_MS);
    this.arm();
  }

  // ───────────────────────────── the person's and leaving's ─────────────────────────────

  /**
   * Take the account's home, replacing `replaces` (null: there's none). Kept before the request goes and replayed until
   * its answer is heard; this Mac sends nothing for the account meanwhile, and its split is kept (`taken`) before it may.
   */
  async take(accountId: number, replaces: string | null): Promise<HomeTake> {
    const engine = this.host.engine();
    const address = await this.addressOf(accountId);
    if (!engine || address === null) return { ok: false, failure: { kind: "notSyncing" } };
    await this.load();
    this.takes.set(address, { replaces });
    await this.save();
    return this.sendTake(accountId, address);
  }

  private async sendTake(accountId: number, address: string): Promise<HomeTake> {
    const pend = this.takes.get(address);
    const engine = this.host.engine();
    if (!pend) return { ok: false, failure: { kind: "notSyncing" } };
    if (!engine || this.stopped) {
      this.failed(address);
      return { ok: false, failure: { kind: "notSyncing" } };
    }
    this.taking.add(address);
    try {
      const res = await engine.setHome({ op: "take", token: engine.addressToken(address), replaces: pend.replaces });
      if (!res || (!res.ok && uncertain(res.failure))) {
        this.failed(address);
        this.arm();
        return { ok: false, failure: res && !res.ok ? res.failure : { kind: "notSyncing" } };
      }
      if (!res.ok) {
        // refused for sure: nothing changed there
        this.takes.delete(address);
        this.failures.delete(address);
        if (pend.replaces === null) this.claimed.add(address);
        await this.save();
        await this.host.takeRefused?.(accountId);
        this.kick();
        return { ok: false, failure: res.failure };
      }
      this.failures.delete(address);
      const p = res.value.previous;
      const take: TakeAnswer = { activeAfter: res.value.activeAfter, previous: p && { installId: p.installId, lastContact: p.homeSeenAt, sentThrough: p.sentThrough, released: p.released ?? null } };
      // the split first (the old home's mail, the person's question, this Mac's own stretch), kept; then it may send
      await this.host.taken?.(accountId, take);
      this.takes.delete(address);
      await this.save();
      await this.serial(() => this.update(engine.homes(), engine));
      return { ok: true, ...take };
    } finally {
      this.taking.delete(address);
    }
  }

  /**
   * The home hands itself to another device (A4): nothing new is planned from the hand-off boundary (the newest mark
   * now) on, what was marked up to it is planned and its queue finishes, the hand-over point is confirmed, then the move.
   * Sending holds from the hand-over until the server's answer is heard; a move that wasn't heard is asked again. The
   * point must be whole (A2): the new home forwards everything received after it, so a forward finished here past
   * something unfinished (an invoice sent while an earlier message waits for its body) would go twice; such a move
   * doesn't happen now (`unfinished`), and this Mac stays the home.
   */
  async move(accountId: number, to: string): Promise<MoveResult> {
    const engine = this.host.engine();
    const address = await this.addressOf(accountId);
    if (!engine || address === null || !isHome(this.known.get(address)) || this.moves.has(address) || this.moving.has(accountId)) return { ok: false };
    this.moving.add(accountId);
    this.held(address);
    let handed = false;
    try {
      await this.host.forwardsPlanned();
      const boundary = await this.host.store.forwards.lastMark();
      await this.host.planThrough?.(accountId, boundary);
      await this.host.drained(accountId, MOVE_DRAIN_MS);
      await this.host.forwardsPlanned();
      const point = await this.handOverPoint(accountId, address, boundary);
      if (point === null) return { ok: false, unfinished: true };
      this.moves.set(address, { to, point });
      await this.save();
      handed = true;
      // the server's sent-through time is the hand-over point before the move names it (else the new home's floor is older)
      if ((await this.confirm(address, { sentThrough: point })) !== true) return this.endMove(accountId, address);
      const res = await engine.setHome({ op: "move", token: engine.addressToken(address), to });
      if (!res || (!res.ok && uncertain(res.failure))) {
        // maybe moved: sending holds until a confirmation says whose it is
        this.failed(address);
        this.arm();
        return { ok: false };
      }
      if (!res.ok) return this.endMove(accountId, address);
      this.moves.delete(address);
      this.failures.delete(address);
      await this.save();
      await this.serial(() => this.update(engine.homes(), engine));
      return { ok: !isHome(this.known.get(address)) };
    } finally {
      this.moving.delete(accountId);
      // a move that didn't happen: what its hold skipped is planned (the next look resumes the account)
      if (!handed || !this.moves.has(address)) this.allowed.delete(accountId);
      this.kick();
    }
  }

  /** a move that surely didn't happen: this Mac goes on as the home */
  private async endMove(accountId: number, address: string): Promise<{ ok: false }> {
    this.moves.delete(address);
    this.failures.delete(address);
    this.allowed.delete(accountId);
    await this.save();
    return { ok: false };
  }

  /** The home lets go (removing the mail account, leaving sync): signed, no Pro needed; its queue drops. */
  async release(accountId: number): Promise<void> {
    const link = await this.link();
    const address = await this.addressOf(accountId);
    if (!link || address === null || !(isHome(this.known.get(address)) || this.takes.has(address) || this.moves.has(address))) return;
    const res = await within(RELEASE_BUDGET_MS, link.setHome({ op: "release", token: link.addressToken(address) }));
    this.takes.delete(address);
    this.moves.delete(address);
    if (res?.ok) await this.serial(() => this.update(link.homes(), link));
    // let go whether or not the release was heard: this Mac stops sending the account's synced forwards
    else await this.serial(async () => this.forget(address, accountId));
  }

  /**
   * This Mac leaves sync (the switch off, signing out): each home it holds is released and its queue drops. Which
   * accounts sync managed is kept (A1): their forwards don't go from here until the person turns them on here.
   */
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
      this.takes.clear();
      this.moves.clear();
      this.failures.clear();
      this.heardAt.clear();
      this.goneVerdicts.clear();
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

  private hasHome(): boolean {
    for (const k of this.known.values()) if (isHome(k)) return true;
    return false;
  }

  private async addressOf(accountId: number): Promise<string | null> {
    const a = await this.host.store.accounts.get(accountId);
    return a ? normalizeAddress(a.email) : null;
  }

  /** what confirms: the records engine, else the lapse's light link */
  private async link(): Promise<HomesEngine | null> {
    const link = this.host.engine() ?? (await this.host.link?.()) ?? null;
    this.lastLink = link;
    return link;
  }

  /**
   * sync manages the account's forwards: the synced rules while the engine runs, else what was kept (A1); while what was
   * kept can't be read or isn't known, every account (A3: never free to send on a guess)
   */
  private async isManaged(accountId: number, address: string): Promise<boolean> {
    if (this.host.engine()) return this.synced(accountId);
    await this.load();
    return this.unread || this.managedUnknown || this.managed.has(address);
  }

  /** what's kept says sync manages the address (the timer's reading; unknown counts) */
  private managedHere(address: string): boolean {
    return this.managedUnknown || this.managed.has(address);
  }

  /** planning for a home was held: its sent-through time stays until a sweep plans what was skipped (G3) */
  private held(address: string): void {
    if (!isHome(this.known.get(address))) return;
    this.heldSeq.set(address, ++this.seq);
    if (this.unswept.has(address)) return;
    this.unswept.add(address);
    void this.save();
  }

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      const raw = (await this.host.store.syncRecords.state.all(STATE_SCOPE)).get(STATE_KEY);
      const v = parse(raw);
      for (const [address, k] of Object.entries(v.homes)) this.known.set(address, k);
      for (const [address, t] of Object.entries(v.through)) this.through.set(address, t);
      for (const [address, t] of Object.entries(v.pending)) this.pending.set(address, t);
      for (const [address, t] of Object.entries(v.takes)) this.takes.set(address, t);
      for (const [address, m] of Object.entries(v.moves)) this.moves.set(address, m);
      for (const [address, r] of Object.entries(v.revs)) this.revs.set(address, r);
      for (const [address, t] of Object.entries(v.heard)) this.heardAt.set(address, t);
      for (const [address, b] of Object.entries(v.gone)) this.goneVerdicts.set(address, b);
      if (v.managed === null) this.managedUnknown = true;
      else for (const address of v.managed) this.managed.add(address);
      for (const address of v.unswept) this.unswept.add(address);
      this.unread = false;
    })().catch(() => {
      // the store wasn't open yet (a start): read again next time, never taken as nothing kept (meanwhile every account
      // counts as managed: A3)
      this.unread = true;
      this.loaded = null;
    });
    return this.loaded;
  }

  /** what's kept, as it is when the write runs (writes queue: the last one wins) */
  private save(): Promise<void> {
    const run = this.saving.then(async () => {
      await this.load();
      // never over a kept state this Mac couldn't read
      if (this.unread) return;
      const v: Stored = {
        homes: Object.fromEntries(this.known),
        through: Object.fromEntries(this.through),
        managed: this.managedUnknown ? null : [...this.managed],
        pending: Object.fromEntries(this.pending),
        unswept: [...this.unswept],
        takes: Object.fromEntries(this.takes),
        moves: Object.fromEntries(this.moves),
        revs: Object.fromEntries(this.revs),
        heard: Object.fromEntries(this.heardAt),
        gone: Object.fromEntries(this.goneVerdicts),
      };
      const empty =
        !this.managedUnknown && !this.known.size && !this.through.size && !this.managed.size && !this.pending.size && !this.unswept.size && !this.takes.size && !this.moves.size && !this.revs.size && !this.goneVerdicts.size;
      await this.host.store.syncRecords.state.set(STATE_SCOPE, [{ k: STATE_KEY, v: empty ? null : JSON.stringify(v) }]);
    });
    this.saving = run.catch(() => {});
    return run;
  }

  /**
   * What a link says of each held account's address now; a home lost drops its queue; what may send now goes. A view
   * older than the newest heard for the address is never taken (G1: a pull begun before a move, a release or a
   * confirmation came back after it); one of the same revision says nothing new (a release made here stands).
   */
  private async update(views: readonly HomeView[], link: HomesEngine | null): Promise<void> {
    await this.load();
    if (!link || this.stopped) return void (await this.reconcile());
    const byToken = new Map(views.map((v) => [v.token, v]));
    let changed = false;
    for (const a of await this.host.store.accounts.list()) {
      const address = normalizeAddress(a.email);
      const view = byToken.get(link.addressToken(address));
      // a confirmation's answer names only its own address: the others stand as they were
      if (!view && link !== this.host.engine()) continue;
      const before = this.known.get(address);
      const newest = this.revs.get(address);
      if (view?.rev !== undefined && newest !== undefined && (view.rev < newest || (view.rev === newest && before))) {
        if (view.rev === newest) this.heardHome(address, view, link);
        continue;
      }
      if (view?.rev !== undefined && newest !== view.rev) {
        this.revs.set(address, view.rev);
        changed = true;
      }
      const next: KnownHome | undefined = view && { self: view.installId === link.installId, installId: view.installId, released: view.released, homeSeenAt: view.homeSeenAt, sentThrough: view.sentThrough, activeAfter: view.activeAfter, rev: view.rev ?? null };
      if (JSON.stringify(before) === JSON.stringify(next)) {
        if (view) this.heardHome(address, view, link);
        continue;
      }
      changed = true;
      // moved here by the old home: its hand-over point is kept before this Mac knows itself the home, so nothing plans
      // the old home's mail meanwhile (G2, A5); a take of this Mac's keeps its own split before it's answered
      if (view && isHome(next) && !isHome(before) && !this.taking.has(address) && !this.takes.has(address)) await this.host.became?.(a.id, view);
      if (next) this.known.set(address, next);
      else this.known.delete(address);
      if (view) this.heardHome(address, view, link);
      // another device is the home now (or this Mac released it), or one became it while this Mac held sends parked
      // for no home: what this Mac queued for it goes. A home row gone (an epoch change that couldn't map it) holds.
      const another = !!next && next.installId !== null && !next.released && !next.self;
      if (next && (isHome(before) ? !isHome(next) : another && (!before || (before as KnownHome).installId !== next.installId || (before as KnownHome).released))) await this.forget(address, a.id);
      // a move's answer, or one that wasn't heard: another device's home now, it moved (one that names this Mac still is
      // settled only by a confirmation sent after the move: `confirm`)
      if (next && this.moves.has(address) && !isHome(next)) {
        this.moves.delete(address);
        this.failures.delete(address);
      }
    }
    if (changed) {
      await this.save();
      this.host.changed?.();
    }
    await this.reconcile();
    if (link === this.host.engine()) await this.claimFirst();
  }

  /** the account's queue drops, and what this Mac kept for reporting it as the home */
  private async forget(address: string, accountId: number): Promise<void> {
    this.pending.delete(address);
    this.settleAt.delete(address);
    this.unswept.delete(address);
    const k = this.known.get(address);
    if (k && isHome(k)) this.known.set(address, { ...k, self: false });
    await this.host.lost?.(accountId);
    if (await this.isManaged(accountId, address)) await this.drop(accountId);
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

  /** which accounts sync manages (kept while the engine runs); a removed home stops; each that may send now and couldn't before goes again */
  private async reconcile(): Promise<void> {
    await this.load();
    const engine = this.host.engine();
    const standing = this.host.standing();
    let managedChanged = false;
    if (engine && this.managedUnknown) {
      // the records engine says which accounts sync manages: from now on that's known
      this.managedUnknown = false;
      managedChanged = true;
    }
    // sharing back (set up again): a verdict made while it was gone is made again if it goes again
    if (standing !== "gone" && this.goneVerdicts.size) {
      this.goneVerdicts.clear();
      managedChanged = true;
    }
    for (const a of await this.host.store.accounts.list()) {
      const address = normalizeAddress(a.email);
      if (engine) {
        const live = await this.synced(a.id);
        if (live !== this.managed.has(address)) {
          managedChanged = true;
          if (live) this.managed.add(address);
          else this.managed.delete(address);
        }
      }
      // removed (or another device started over): this Mac isn't the home any more, whatever it knew; sharing gone where
      // it can't show it was the last home: what it queued as the home never goes (A1)
      const home = isHome(this.known.get(address));
      if (home && (standing === "removed" || standing === "setUpElsewhere" || (standing === "gone" && !(await this.lastHome(address))))) {
        await this.forget(address, a.id);
        // what it knew is this Mac's own word, not a newer view: added again, the object's next view is taken whatever its
        // revision (one naming this Mac, unchanged since, would otherwise leave it the home that thinks it isn't)
        if (this.revs.delete(address)) managedChanged = true;
      }
      if (!(await this.isManaged(a.id, address))) {
        this.allowed.delete(a.id);
        continue;
      }
      const was = this.allowed.get(a.id);
      const seq = this.seq;
      const may = await this.allows(address);
      this.allowed.set(a.id, may);
      if (!may) {
        this.held(address);
        continue;
      }
      if (was === true) continue;
      await this.host.resumed(a.id);
      // the sweep planned what its hold skipped: the sent-through time may move again (G3)
      if ((this.heldSeq.get(address) ?? 0) <= seq && this.unswept.delete(address)) managedChanged = true;
    }
    if (managedChanged) await this.save();
    this.arm();
  }

  /**
   * Plan 321 §5: an account with a synced forward and no home (none listed by a pull this run) gets its first: this Mac
   * takes it when it may (its forward approved for the account here). Outside the chain: a take updates through it.
   */
  private async claimFirst(): Promise<void> {
    const engine = this.host.engine();
    if (!this.heard || !engine || this.stopped || this.host.standing() === "gone" || !this.host.mayClaim) return;
    for (const a of await this.host.store.accounts.list()) {
      const address = normalizeAddress(a.email);
      if (this.known.has(address) || this.claimed.has(address) || this.takes.has(address) || !(await this.synced(a.id)) || !(await this.host.mayClaim(a.id))) continue;
      void this.take(a.id, null).then(
        (r) => !r.ok && this.host.log("info", "forwards: an account's first home wasn't taken here", r.failure.kind),
        () => {},
      );
    }
  }

  /** takes and moves kept but not surely answered (a restart, a lost answer) are asked again when their time comes */
  private async replay(): Promise<void> {
    await this.load();
    const now = this.host.now();
    for (const a of await this.host.store.accounts.list()) {
      const address = normalizeAddress(a.email);
      if (this.stopped || (this.failures.get(address)?.at ?? 0) > now) continue;
      // a take is resent (the server answers a resend with the deadline and the home it replaced, as it first did)
      if (this.takes.has(address) && !this.taking.has(address)) await this.sendTake(a.id, address);
      // a move: a confirmation says whose the home is (another device's: it moved; still this Mac's: it didn't)
      else if (this.moves.has(address) && !this.moving.has(a.id)) await this.confirm(address, { sentThrough: this.moves.get(address)!.point });
    }
  }

  /** a confirmation is due before new mail: over 15 minutes old, or the last one couldn't go */
  private async stale(address: string): Promise<boolean> {
    await this.load();
    const k = this.known.get(address);
    if (!isHome(k)) return false;
    const link = await this.link();
    if (!link) return false;
    return this.failures.has(address) || k.homeSeenAt === null || link.serverNow() - k.homeSeenAt >= HOME_CONFIRM_FRESH_MS;
  }

  private async confirmStale(): Promise<void> {
    for (const a of await this.host.store.accounts.list()) {
      const address = normalizeAddress(a.email);
      if (this.stopped) return;
      if ((await this.isManaged(a.id, address)) && (await this.stale(address))) await this.confirm(address);
    }
  }

  /**
   * The home's confirmation, with its sent-through time (`sentThrough`: a move's hand-over point). True while it's still
   * the home, false once it isn't, null when it couldn't go (tried again on the backoff).
   */
  private async confirm(address: string, o: { sentThrough?: number } = {}): Promise<boolean | null> {
    const link = await this.link();
    if (!link || this.stopped || !isHome(this.known.get(address)) || (this.moves.has(address) && o.sentThrough === undefined)) return false;
    const accountId = (await this.host.store.accounts.list()).find((a) => normalizeAddress(a.email) === address)?.id;
    if (accountId === undefined) return false;
    const sentThrough = o.sentThrough ?? (await this.sentThrough(accountId, address));
    const res = await link.setHome({ op: "confirm", token: link.addressToken(address), sentThrough });
    if (!res?.ok) {
      // refused as it is (never a lost answer): its forwards hold until it's taken, so it's never without a word (plan 575)
      if (res?.failure.kind === "refused") {
        captureError(new Error(`homes/set confirm refused: ${res.failure.code}`), { code: "forward.failed" });
        this.host.log("warn", "a forward home's confirmation was refused", res.failure.code);
      }
      this.failed(address);
      this.arm();
      return null;
    }
    this.failures.delete(address);
    // it reported the settled pass's start already: no settle confirmation left for it
    if (!this.pending.has(address)) this.settleAt.delete(address);
    await this.serial(() => this.update(link.homes(), link));
    const home = isHome(this.known.get(address));
    // a move not surely answered, and this confirmation, sent after it, says this Mac is still the home: it didn't happen
    // (only an answer to a request made after the move says so, never a pull that may have begun before it: G1)
    if (home && o.sentThrough !== undefined && this.moves.has(address) && !this.moving.has(accountId)) {
      this.moves.delete(address);
      this.failures.delete(address);
      this.allowed.delete(accountId);
      await this.save();
      await this.serial(() => this.reconcile());
    }
    return home;
  }

  /** the server said this Mac is the address's home (kept now and then: the proof after `share_gone`, A1) */
  private heardHome(address: string, view: HomeView, link: HomesEngine): void {
    if (view.installId !== link.installId || view.released || !isHome(this.known.get(address))) return;
    const now = this.host.now();
    if (now - (this.heardAt.get(address) ?? -Infinity) < HEARD_STEP_MS) return;
    this.heardAt.set(address, now);
    void this.save();
  }

  /** a request that couldn't go: tried again after the backoff (never at once: A14) */
  private failed(address: string): void {
    const count = (this.failures.get(address)?.count ?? 0) + 1;
    this.failures.set(address, { count, at: this.host.now() + Math.min(HOME_RETRY_MAX_MS, HOME_RETRY_MS * 2 ** (count - 1)) });
  }

  /**
   * The receive time up to which the home has sent or cancelled everything: just before its earliest marked message not
   * finished, never past the start of the last pass whose forwards settled (adopted now: planning done), and not moved at
   * all while a held stretch waits for its sweep (G3).
   */
  private async sentThrough(accountId: number, address: string): Promise<number> {
    await this.host.forwardsPlanned();
    const pending = this.pending.get(address);
    if (pending !== undefined && !this.unswept.has(address)) {
      this.through.set(address, Math.max(this.through.get(address) ?? 0, pending));
      this.pending.delete(address);
      await this.save();
    }
    const settled = this.through.get(address) ?? this.known.get(address)?.sentThrough ?? 0;
    const unfinished = await this.host.store.forwards.unfinishedSince(accountId, { bodies: await this.host.bodiesRead() });
    return Math.max(0, unfinished === null ? settled : Math.min(settled, unfinished - 1));
  }

  /**
   * A move's hand-over point: everything it marked, before anything unfinished or marked past the hand-off boundary;
   * null when it isn't whole (A2): a forward finished here received after it (sent, cancelled, failed), which the new
   * home, forwarding everything after the point, would send again.
   */
  private async handOverPoint(accountId: number, address: string, boundary: number): Promise<number | null> {
    const marked = (await this.host.store.forwards.markedThrough(accountId)) ?? 0;
    const open = await this.host.store.forwards.unfinishedSince(accountId, { bodies: await this.host.bodiesRead(), unplannedAfter: boundary });
    const point = Math.max(0, open === null ? marked : Math.min(marked, open - 1), this.known.get(address)?.sentThrough ?? 0);
    const settled = await this.host.store.forwards.settledThrough(accountId);
    return settled !== null && settled > point ? null : point;
  }

  /** look again soon (a predicate plugged in, a rule changed, a move over): the transitions, a first home and the timer */
  private kick(): void {
    if (this.stopped) return;
    void this.serial(async () => {
      await this.reconcile();
      await this.claimFirst();
    }).catch(() => {});
  }

  /**
   * One timer for the soonest of: a pass's settle confirmation, a home's twice-a-day confirmation (from the server's last,
   * G4), a request to try again (its backoff), and a new home's `activeAfter`. None unless one of them exists.
   */
  private arm(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.armedAt = null;
    const link = this.host.engine() ?? this.lastLink;
    if (this.stopped) return;
    const now = this.host.now();
    let next = Infinity;
    if (link) {
      const offset = link.serverNow() - now;
      for (const [address, k] of this.known) {
        if (!isHome(k) || this.moves.has(address) || !this.managedHere(address)) continue;
        const failure = this.failures.get(address);
        next = Math.min(next, failure ? failure.at : (k.homeSeenAt ?? now) - offset + HOME_IDLE_CONFIRM_MS);
        const at = this.settleAt.get(address);
        if (at !== undefined) next = Math.min(next, Math.max(at, failure?.at ?? 0));
        if (k.activeAfter - offset > now) next = Math.min(next, k.activeAfter - offset);
      }
    }
    for (const address of [...this.takes.keys(), ...this.moves.keys()]) next = Math.min(next, this.failures.get(address)?.at ?? now + HOME_RETRY_MS);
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

  /** the timer's work (tests run it): settle and idle confirmations due now, requests to try again, then what may send */
  async due(): Promise<void> {
    await this.load();
    const now = this.host.now();
    await this.replay();
    const link = await this.link();
    for (const a of await this.host.store.accounts.list()) {
      if (this.stopped || !link) break;
      const address = normalizeAddress(a.email);
      const k = this.known.get(address);
      if (!isHome(k) || this.moves.has(address) || !this.managedHere(address)) continue;
      const failure = this.failures.get(address);
      if (failure && failure.at > now) continue;
      const settle = this.settleAt.get(address);
      const idle = (k.homeSeenAt ?? link.serverNow()) - (link.serverNow() - now) + HOME_IDLE_CONFIRM_MS;
      if ((settle !== undefined && settle <= now) || idle <= now || failure) {
        this.settleAt.delete(address);
        await this.confirm(address);
      }
    }
    await this.serial(() => this.reconcile());
  }
}

/**
 * What's kept, read conservatively (A3): nothing kept is nothing managed (this Mac never had a synced forward); a state
 * from before `managed` was kept counts every address it knew a home, a take or a move for; one that can't be read
 * leaves `managed` unknown (every account counts until the records engine says).
 */
function parse(raw: string | undefined): Stored {
  const out: Stored = { homes: {}, through: {}, managed: [], pending: {}, unswept: [], takes: {}, moves: {}, revs: {}, heard: {}, gone: {} };
  if (!raw) return out;
  try {
    const v = JSON.parse(raw) as Partial<Stored>;
    const n = (x: unknown) => (typeof x === "number" && Number.isSafeInteger(x) ? x : null);
    const strings = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
    for (const [address, k] of Object.entries(v.homes ?? {})) {
      if (!k || typeof k !== "object" || typeof k.self !== "boolean") continue;
      out.homes[address] = { self: k.self, installId: typeof k.installId === "string" ? k.installId : null, released: k.released === true, homeSeenAt: n(k.homeSeenAt), sentThrough: n(k.sentThrough), activeAfter: n(k.activeAfter) ?? 0, rev: n(k.rev) };
    }
    for (const [address, t] of Object.entries(v.through ?? {})) if (n(t) !== null) out.through[address] = t;
    for (const [address, t] of Object.entries(v.pending ?? {})) if (n(t) !== null) out.pending[address] = t;
    out.unswept = strings(v.unswept);
    for (const [address, t] of Object.entries(v.takes ?? {})) if (t && (t.replaces === null || typeof t.replaces === "string")) out.takes[address] = { replaces: t.replaces };
    for (const [address, m] of Object.entries(v.moves ?? {})) if (m && typeof m.to === "string" && n(m.point) !== null) out.moves[address] = { to: m.to, point: m.point };
    for (const [address, r] of Object.entries(v.revs ?? {})) if (n(r) !== null) out.revs[address] = r;
    for (const [address, t] of Object.entries(v.heard ?? {})) if (n(t) !== null) out.heard[address] = t;
    for (const [address, b] of Object.entries(v.gone ?? {})) if (typeof b === "boolean") out.gone[address] = b;
    if (v.managed === null) out.managed = null;
    else if (Array.isArray(v.managed)) out.managed = strings(v.managed);
    // an older build's state: every address it knew anything of a home for is managed
    else out.managed = [...new Set([...Object.keys(out.homes), ...Object.keys(out.takes), ...Object.keys(out.moves), ...Object.keys(out.through), ...Object.keys(out.pending)])];
  } catch {
    // unreadable: which accounts sync manages isn't known; homes are known again from the next pull
    out.managed = null;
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
