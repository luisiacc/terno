import {
  alertResponse,
  formatHlc,
  fromBase64Url,
  hlcTooFar,
  liveRecord,
  parseHlc,
  PULL_MAX_ADDRS,
  PULL_MAX_HOLDS,
  PUSH_MAX_BYTES,
  PUSH_MAX_RECORDS,
  recordsPullResponse,
  SEED_PUSH_MAX_BYTES,
  SEED_PUSH_MAX_RECORDS,
  recordsPushResponse,
  toBase64Url,
  homesSetResponse,
  type HomesSetRequest,
  type HomesSetResponse,
  type HomeView,
  type RecordsPullResponse,
  type WireRecord,
} from "@terno/cloud-protocol";
import { RpcError } from "@terno/core/rpc";
import { newerClock, type SyncChange, type SyncMirrorWrite, type SyncOutboxEntry, type SyncOutboxWrite, type SyncRecord, type SyncRecordsStore, type SyncStateWrite } from "@terno/store";
import { addressToken, holdsToken, noticeId, openRecord, recordId, sealNotice, sealRecord, SealTooLarge, type ShareKeys } from "@terno/sync";
import { BULK_SLICE, SliceSizer, type SliceBudget } from "../slicer";
import type { ShareAccess } from "../cloud/pro";
import { CLOCK_KEY, readClock, SyncClock } from "./clock";
import { accountKey, accountOfKey, DEVICE_KIND, InvalidRecord, SEED_KIND, type ApplyResult, type FirstJoinContext, type KindAdapter, type KindRegistry, type LocalValue, type MailAccountRef, type PastRecords, type RemoteChange } from "./kinds";
import { callSends, openOutcome, sealOutcome, type SendsLink, type SendsRoute } from "./sends-link";
import type { Schema, ShareFailure, ShareResult, ShareTransport, TimeSync } from "./transport";

/** a `homes/set` as the engine sends it (its epoch added) */
export type HomesSetBody = HomesSetRequest extends infer R ? (R extends unknown ? Omit<R, "epoch"> : never) : never;

/**
 * Plan 320 §4.5, §5: the records engine of one Terno account and epoch on this Mac. It runs only while this Mac is
 * paired with "Sync settings, categories and filters" on (Decision 7: one device creates and sends nothing).
 *
 * - **Push** from the outbox as soon as a change is made (a short debounce), signed, retried with backoff; a `409 clock`
 *   restamps the refused rows at the server's time, in order, and sends them again; a batch the server won't take is
 *   halved until the one record it can't take is alone.
 * - **Pull** on start, wake, a window to the front, Devices opening, any answer with a newer `seq`, and before new mail
 *   is ingested or body filters run when the last pull is over 30 s old (1 s budget). Idle means no request and no timer.
 * - **Apply**: every record opened (one that doesn't open, or names a mail account this Mac didn't ask for, is ignored
 *   and never moves the clock), anything not newer than the mirror ignored, clears and deletions before additions,
 *   through the kinds' adapters in remote mode in slices, each slice's mirror rows written with it; the page's cursors
 *   only after its last slice, so a stop or a storage failure midway pulls the page again. A family not joined yet is
 *   kept in the mirror only, until its first join.
 * - **Seeding and the first join** per family (§5.4), the first upload of thread records in slices, and re-uploading
 *   what the server lacks after a new epoch. Each step that spans requests is kept in `sync_state` before it starts, so a
 *   quit or a failure resumes it (plan 320's substrate review).
 *
 * Mail accounts are kept here by `accountKey` (provider kind and address, the same in every epoch); the epoch's `holds`
 * token is computed only at the wire.
 */

/** a pull before new mail or body filters, when the last one is older than this… */
export const PULL_FRESH_MS = 30_000;
/** …waits at most this long, then the pass goes on with what it has */
export const PULL_BEFORE_MS = 1_000;
/** a change pushes this long after it's made (a burst is one push) */
export const PUSH_DEBOUNCE_MS = 250;
/** Batch a quick group of What matters decisions without holding the first for a quarter second. */
const LIVE_PUSH_MS = 50;
/** a push that couldn't go is tried again after this, doubling up to the max */
export const PUSH_RETRY_MS = 2_000;
export const PUSH_RETRY_MAX_MS = 5 * 60_000;
/** "Use this Mac's settings instead" is offered this long after the first join */
export const SNAPSHOT_MS = 30 * 86_400_000;
/** restamps in a row before a push waits for the next trigger (a restamp is never refused again: one is enough) */
const RESTAMPS_MAX = 3;
/** room left in a push for its envelope */
const ENVELOPE_BYTES = 16 * 1024;
const PAGE = 500;
/** plan 420: past decisions a page (each a record made, read again and written: ~0.1 ms, a page within a slice's 15 ms) */
const PAST_PAGE = 100;

/** sync_state keys */
const K = {
  kinds: "kinds",
  cursor: (holds: string) => `cursor:${holds}`,
  learning: (holds: string) => `lcur:${holds}`,
  /** the device records' own cursor (Devices' "Added" while syncing is off here) */
  devices: "dcur:",
  joined: (family: string) => `joined:${family}`,
  /** a first join under way: this Mac's own values are in the snapshot already (a resumed join never takes them again) */
  joining: (family: string) => `joining:${family}`,
  /** after pairing into a new epoch: the family's records are kept, not applied, until its seeded mark says how to join */
  deferred: (family: string) => `deferred:${family}`,
  /** joined fresh in this epoch: its old records aren't re-uploaded */
  fresh: (family: string) => `fresh:${family}`,
  /** A10: this epoch's record behind an older epoch's mirror row, kept aside until the family's mark says how to join */
  stash: (kind: string, key: string) => `stash:${kind}\u0000${key}`,
  /** the family's seeded mark in this epoch: its clock and whether it was seeded fresh */
  seedMark: (family: string) => `seedmark:${family}`,
  uploaded: (kind: string) => `uploaded:${kind}`,
  /** an ungated kind's first upload under way: the last key it committed (a restart resumes after it, plan 321's G7) */
  uploadAfter: (kind: string) => `uploadAfter:${kind}`,
  /**
   * plan 420: a kind's past decisions' upload: when the last pass began (`done`), and the pass under way (`PastRun`), on the
   * server's time (Astra's re-check, 5)
   */
  past: (kind: string) => `past:${kind}`,
  /** plan 420 (Astra's review, 5): a kind's sweep of its waiting records under way (`LandRun`) */
  landAfter: (kind: string) => `landAfter:${kind}`,
  snapshot: "snapshot",
  /** after a new epoch: "all" (a device that paired into it) or "ungated" (the device that started it, which seeded its families) */
  reconcile: "reconcile",
  /**
   * A8, A11: what the person changed while no engine ran here (a pairing's seed under way, Pro lapsed), noted by Devices
   * (`UnrecordedEdit`s): sent when an engine runs, each at the time it was made
   */
  unrecorded: "unrecorded",
  /** when this Mac paired into the epoch (its mirror rows from then on are the epoch's) */
  rejoinAt: "rejoinAt",
  /** an epoch this Mac started: the families it still has to seed, and from where */
  epochStart: "epochStart",
} as const;

/** sync_state's key for the changes made while no engine ran (Devices notes them, the engine sends them) */
export const UNRECORDED_KEY = K.unrecorded;
/** at most this many are noted (the newest per record), and a value only while it's small (else it's read here when sent) */
export const UNRECORDED_MAX = 2_000;
const UNRECORDED_VALUE_MAX = 4_096;

/** A change made while no engine ran: its record, when (the server's time), and its value when it's small or a deletion. */
export interface UnrecordedEdit {
  kind: string;
  key: string;
  at: number;
  deleted?: true;
  value?: unknown;
}

export function readUnrecorded(raw: string | null | undefined): UnrecordedEdit[] {
  const v = parseJson(raw ?? "null");
  if (!Array.isArray(v)) return [];
  return v.filter((e): e is UnrecordedEdit => isObject(e) && typeof e.kind === "string" && typeof e.key === "string" && typeof e.at === "number");
}

/** edits noted onto what was (the newest per record last; the oldest go past the max) */
export function withUnrecorded(raw: string | null | undefined, edits: readonly ({ kind: string; key: string; value: unknown } | { kind: string; key: string; deleted: true })[], at: number): string {
  const byKey = new Map(readUnrecorded(raw).map((e) => [recKey(e.kind, e.key), e]));
  for (const e of edits) {
    const k = recKey(e.kind, e.key);
    byKey.delete(k);
    const text = "deleted" in e ? "" : JSON.stringify(e.value ?? null);
    byKey.set(k, { kind: e.kind, key: e.key, at, ...("deleted" in e ? { deleted: true as const } : text.length <= UNRECORDED_VALUE_MAX ? { value: e.value } : {}) });
  }
  return JSON.stringify([...byKey.values()].slice(-UNRECORDED_MAX));
}

/** the state cleared when this Mac moves to another epoch (cursors, marks and joins of the last) */
const EPOCH_STATE = /^(wake|cursor|lcur|seedmark|deferred|fresh|joining|stash):|^dcur:$/;

/** what the outbox keeps for a record (the engine seals it at push time, with the clock it then has) */
interface Payload {
  /** the raw value (JSON text), or null for a deletion */
  v: string | null;
  d: boolean;
  /** the mail account (`accountKey`), "" account-wide */
  h: string;
  a?: string[] | null;
  t?: 0 | 1 | 2;
  /** expiry: this long past the clock */
  x?: number;
}

/** what's sealed: the stable key (the id is an HMAC of it, checked on opening), the value, and a thread record's anchors */
interface Sealed {
  k: string;
  d: boolean;
  v: unknown;
  a?: string[];
}

type Opened = RemoteChange & { id: string };
type SnapValue = { kind: string; key: string; value: string; /** the mail account (`accountKey`) */ h?: string; /** the join that kept it (G11) */ j?: string };
type Snapshot = { until: number; values: SnapValue[]; notAdded?: Record<string, number> };
type EpochStart = { epoch: number; seeds: Record<string, "local" | "mirror"> };
/** plan 420: a kind's past decisions' upload: the last pass's start, and the one under way (from when, its start, its cursor) */
type PastRun = { done?: number; run?: { from: number; started: number; after: string | null } };
/** a sweep of waiting records under way: the last key handed over, and the key its walk ends at (none: the kind's last) */
type LandRun = { after: string | null; upto: string | null };
function readLandRun(text: string | undefined): LandRun | null {
  if (text === undefined) return null;
  const v = parseJson(text) as Partial<LandRun> | null;
  if (v && typeof v === "object" && (typeof v.after === "string" || v.after === null) && (typeof v.upto === "string" || v.upto == null)) return { after: v.after, upto: v.upto ?? null };
  // an earlier build's: the last key alone
  return { after: text, upto: null };
}
/** `tooLarge`, `refused`: sent again as it is, it would be so again (plan 575); `failed`: tried again later */
export type SeedResult = "seeded" | "taken" | "failed" | "tooLarge" | "refused";
/** Plan 475 stage 5: a queued record held back (`KindAdapter.holdRefused`): why, as the server's code or `too_large` */
export interface HeldRecord {
  kind: string;
  key: string;
  reason: string;
}

export interface EngineHost {
  /** the Terno account */
  acct: string;
  installId: string;
  epoch: number;
  keys: ShareKeys;
  store: SyncRecordsStore;
  registry: KindRegistry;
  time: TimeSync;
  /** a transport as this account now, or null (signed out, no Pro): nothing is retried until the next trigger */
  transport(): Promise<ShareTransport | null>;
  /** A phone can leave while a page is in flight. The next request waits for the front. */
  away?(): boolean;
  /** the mail accounts this Mac holds (their `holds` and address tokens) */
  heldAccounts(): Promise<MailAccountRef[]>;
  /** a refusal the engine can't get past (another epoch, removed, Pro ended, signed out, sharing deleted): it has stopped */
  stopped(failure: ShareFailure, access?: ShareAccess): void;
  /** whether the access a request ran under still matches the host's current origin */
  stillCurrent?(access: ShareAccess): boolean;
  /** plan 321: the forward homes of this Mac's addresses, from each pull */
  homes?(homes: HomeView[]): void;
  /** a `device` record arrived (the opener's "Added") */
  deviceSeen?(installId: string, value: string): void;
  /** a pull and what follows it (a first join) finished: what Devices shows may have changed */
  pulled?(): void;
  renewMail?(): void;
  pushChanged?(invalidate: boolean): void;
  /** plan 540 stage 3: which of the account's phones want alerts changed */
  alertingChanged?(): void;
  /**
   * Plan 475 stage 5: the records held now (`holdRefused` kinds the server refused, or too large to seal), each with why
   * (the server's code, or `too_large`); an empty list once none is
   */
  held?(records: readonly HeldRecord[]): void;
  now(): number;
  yieldTurn(): Promise<void>;
  budget?: SliceBudget;
  log(level: "info" | "warn", message: string, extra?: unknown): void;
}

const b64 = toBase64Url;
const enc = new TextEncoder();
const dec = new TextDecoder();
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const recKey = (kind: string, key: string) => `${kind}\u0000${key}`;

/** the engine stopped while a step was under way: what it had done is kept, the rest (a page's cursor) isn't */
class Halted extends Error {
  constructor() {
    // i18n-ignore: never shown (the pull that stopped logs it by name)
    super("records sync stopped");
    this.name = "Halted";
  }
}

/** the failures after which the engine stops until Devices starts it again */
export function isTerminal(f: ShareFailure): boolean {
  return f.kind === "gone" || f.kind === "notMember" || f.kind === "notPro" || f.kind === "signedOut" || f.kind === "badSignature";
}

/** a value an adapter can't apply (kept in the mirror, logged), as opposed to a storage failure (the page is pulled again) */
const invalidValue = (error: unknown) => error instanceof InvalidRecord || (error instanceof RpcError && error.code === "BAD_REQUEST");

/** how many records a push wrote (an older one than the server's is dropped there); undefined from a server that doesn't say */
function writtenOf(value: unknown): number | undefined {
  const w = isObject(value) ? value.written : undefined;
  return typeof w === "number" && Number.isSafeInteger(w) && w >= 0 ? w : undefined;
}

export type DecisionResult = "updated" | "idle" | "failed";

export class RecordsEngine implements SendsLink {
  private readonly clock: SyncClock;
  /** plan 571: a pulled record moved `clock` in memory; kept across a failed/aborted pull until persisted */
  private clockDirty = false;
  private state = new Map<string, string>();
  private loaded = false;
  private halted = false;
  private readonly abort = new AbortController();
  /** the newest `seq` this Mac has pulled through (-1: none yet this run) */
  private pulledSeq = -1;
  private lastPullAt = 0;
  private decisions: Promise<DecisionResult> | null = null;
  /** plan 575: families whose seed the server refused as it is, this run */
  private readonly refusedSeeds = new Set<string>();
  private pulling: Promise<boolean> | null = null;
  private pullAgain = false;
  private pushing = false;
  private pushAgainIn: number | null = null;
  private pushTimer: { handle: ReturnType<typeof setTimeout>; batchUntil: number | null } | null = null;
  private retryMs = PUSH_RETRY_MS;
  private busyUntil = 0;
  /** after a new epoch: what the server sent, by record, so only what it lacks or holds older is pushed again */
  private seen: Map<string, string> | null = null;
  private lastHomes: HomeView[] = [];
  /** `homes/set` answers taken in, counted, and the count at each token's last (a pull begun before it says nothing of it: G1) */
  private homesSets = 0;
  private readonly homesSetAt = new Map<string, number>();
  /** the family whose first join runs now (its contributions are this Mac's changes) */
  private readonly joining = new Set<string>();
  /** `holds` tokens of this epoch by `accountKey` (HMACs once per account, not per record) */
  private readonly tokens = new Map<string, string>();
  /** plan 420: the kinds whose past decisions this engine has uploaded (once a run, on its first pull) */
  private readonly pastDone = new Set<string>();
  /** plan 420 (Astra's review, 5): the kinds whose waiting records this engine has swept (once a run, on its first pull) */
  private readonly landDone = new Set<string>();
  /** plan 475 stage 5: queued records held back (`holdRefused`), by `recKey`, until the next start or change */
  private readonly held = new Map<string, HeldRecord>();

  constructor(private readonly host: EngineHost) {
    this.clock = new SyncClock(host.installId, null, host.time, host.now);
  }

  // ───────────────────────────── lifecycle ─────────────────────────────

  /** Reads the account's state (the clock, cursors, families); no request. */
  async load(): Promise<void> {
    if (this.loaded || this.halted) return;
    this.state = await this.host.store.state.all(this.host.acct);
    if (this.halted) return;
    const last = readClock(this.state.get(CLOCK_KEY));
    if (last && parseHlc(last)) this.clock.observe(last);
    else if (this.state.has(CLOCK_KEY)) await this.writeState([{ k: CLOCK_KEY, v: null }]);
    if (this.halted) return;
    this.loaded = true;
  }

  /** Running: a pull (start: an epoch this Mac started finishes its upload first), and whatever the outbox holds is pushed. */
  async start(): Promise<void> {
    await this.load();
    if (this.halted) return;
    this.release();
    if ((await this.host.store.outbox.count(this.host.acct)) > 0) this.kick();
    void this.pull();
  }

  /** Plan 488: the same promise throughout a pull, so readers can share one bounded wait. */
  get pendingPull(): Promise<unknown> | null {
    return this.decisions ?? this.pulling;
  }

  /** the pull running now, if any (Devices waits for an epoch's first upload) */
  async settled(): Promise<void> {
    await this.decisions;
    await this.pulling;
  }

  /**
   * These kinds' capped collections settle again now, after the pull running (plan 321's code review, A12: a local clear
   * made room, so a member the list left out comes back here as it does on the device that pulls the clear).
   */
  async resettle(kinds: readonly string[]): Promise<void> {
    await this.settled();
    await this.load();
    if (this.halted) return;
    try {
      await this.settle(kinds.flatMap((k) => this.host.registry.get(k) ?? []).filter((a) => this.applies(a)));
    } catch (error) {
      if (!(error instanceof Halted)) throw error;
    }
  }

  /** Stops for good: no timer, no request (a new epoch or a sign-out makes a new engine). */
  stop(): void {
    this.halted = true;
    this.abort.abort();
    if (this.pushTimer) clearTimeout(this.pushTimer.handle);
    this.pushTimer = null;
    // plan 540: nobody's phone is told from here any more
    this.noteAlerting(undefined);
  }

  get stopped(): boolean {
    return this.halted;
  }

  /**
   * The newest `seq` this engine has accounted for: every record of its kinds the server held then is here (its pulls
   * came to an end there, or what came since was its own push). -1 before its first pull this run.
   */
  get seq(): number {
    return this.pulledSeq;
  }

  /** the Terno account (plan 321's thread records read the mirror by it) */
  get acct(): string {
    return this.host.acct;
  }

  private halt(failure: ShareFailure, access?: ShareAccess): boolean {
    if (this.halted) return true;
    if (access && this.host.stillCurrent && !this.host.stillCurrent(access)) return false;
    this.stop();
    this.host.stopped(failure, access);
    return true;
  }

  /** what every pull last said about this Mac's addresses' forward homes (plan 321) */
  homes(): readonly HomeView[] {
    return this.lastHomes;
  }

  /** this Mac, as the share object names it (plan 321: whose a forward home is) */
  get installId(): string {
    return this.host.installId;
  }

  /** a mail address's token in this epoch: its forward home's key (plan 321 §5) */
  addressToken(address: string): string {
    return b64(addressToken(this.host.keys.kIndex, address));
  }

  /**
   * Plan 321 §5: a signed `homes/set` for an address token of this Mac's, in this epoch; the home it answers takes the
   * place of what the last pull said of it (the listener hears). Null once stopped, signed out or without Pro.
   */
  async setHome(req: HomesSetBody): Promise<ShareResult<HomesSetResponse> | null> {
    if (this.halted) return null;
    const t = await this.host.transport();
    if (!t || this.halted) return null;
    const body = { ...req, epoch: this.host.epoch } as HomesSetRequest;
    let res: ShareResult<HomesSetResponse>;
    try {
      res = await t.call("homes/set", body, homesSetResponse, { sign: { keys: this.host.keys, epoch: this.host.epoch, route: "homes/set" }, signal: this.abort.signal });
    } catch {
      // stopped meanwhile
      return null;
    }
    if (res.ok) {
      const home = res.value.home;
      this.homesSetAt.set(home.token, ++this.homesSets);
      this.lastHomes = [...this.lastHomes.filter((h) => h.token !== home.token), home];
      this.host.homes?.(this.lastHomes);
    } else if (isTerminal(res.failure)) this.halt(res.failure, t.access);
    return res;
  }

  /** Plan 371 §2: a signed `sends/*` call in this epoch. Null once stopped, signed out or without Pro. */
  async sends<T>(route: SendsRoute, body: Record<string, unknown>, schema: Schema<T>): Promise<ShareResult<T> | null> {
    if (this.halted) return null;
    const t = await this.host.transport();
    if (!t || this.halted) return null;
    let res: ShareResult<T>;
    try {
      res = await callSends(t, this.host.keys, this.host.epoch, route, body, schema, this.abort.signal);
    } catch {
      // stopped meanwhile
      return null;
    }
    if (!res.ok && isTerminal(res.failure)) this.halt(res.failure, t.access);
    return res;
  }

  sealOutcome(sendId: string, revision: number, plain: string): Promise<string> {
    return sealOutcome(this.host.keys, this.host.epoch, sendId, revision, plain);
  }

  openOutcome(sendId: string, revision: number, sealed: string): Promise<string | null> {
    return openOutcome(this.host.keys, this.host.epoch, sendId, revision, sealed);
  }

  /**
   * A pull's homes taken in (plan 321's final review, G1): a token a `homes/set` answered after the pull began keeps that
   * answer (the pull may have read the row before it), as does one the pull has an older revision of.
   */
  private pulledHomes(homes: readonly HomeView[], began: number): HomeView[] {
    const had = new Map(this.lastHomes.map((h) => [h.token, h]));
    const out = homes.filter((h) => !((this.homesSetAt.get(h.token) ?? 0) > began)).map((h) => {
      const mine = had.get(h.token);
      return mine?.rev !== undefined && h.rev !== undefined && mine.rev > h.rev ? mine : h;
    });
    const named = new Set(out.map((h) => h.token));
    for (const [token, h] of had) if (!named.has(token) && (this.homesSetAt.get(token) ?? 0) > began) out.push(h);
    return out;
  }

  /** whether "Use this Mac's settings instead" is still offered, and until when */
  restoreUntil(): number | null {
    const snap = this.snapshot();
    return snap && snap.until > this.host.now() ? snap.until : null;
  }

  /** plan 348 §5: what the first join's unions past this Mac's limits left out, per kind, while the note is offered */
  notAdded(): { kind: string; count: number }[] {
    const snap = this.snapshot();
    if (!snap || snap.until <= this.host.now() || !isObject(snap.notAdded)) return [];
    return Object.entries(snap.notAdded).flatMap(([kind, count]) => (typeof count === "number" && count > 0 ? [{ kind, count }] : []));
  }

  /** a family's first join (or seed) is done on this Mac */
  joined(family: string): boolean {
    return this.state.get(K.joined(family)) === "1";
  }

  // ───────────────────────────── local changes ─────────────────────────────

  /**
   * The records-layer write for a local change, to go in the store command's own transaction (`writeSyncChange`), then
   * `changed()`. Null once stopped (another device's apply asks for none: its commands run in remote mode). An edit is
   * written onto the mirror's raw value, so a field a newer release added survives (§5.1).
   */
  async change(kind: string, key: string, next: { value: unknown } | { deleted: true }, o: { holds?: MailAccountRef | ""; anchors?: string[] | null } = {}): Promise<SyncChange | null> {
    return this.changeOf(kind, key, next, o.holds === undefined ? undefined : o.holds ? accountKey(o.holds) : "", o.anchors);
  }

  /** `change`, the mail account named by its `accountKey` (undefined: the mirror's) */
  private async changeOf(kind: string, key: string, next: { value: unknown } | { deleted: true }, holds: string | undefined, anchorsAsked?: string[] | null, o: { replace?: boolean; hlc?: string } = {}): Promise<SyncChange | null> {
    // a pulled record's own apply asks for nothing (its commands run in remote mode); a change asked meanwhile is the
    // person's, recorded whatever is being applied (plan 348's code review, A7)
    if (this.halted) return null;
    const adapter = this.host.registry.get(kind);
    if (!adapter) throw new Error(`${kind} isn't a registered record kind`);
    await this.load();
    if (this.halted) return null;
    // a family not seeded or joined here yet: this Mac's value is its own until the first join decides (plan 348 §3)
    if (adapter.family && !this.joined(adapter.family) && !this.joining.has(adapter.family)) return null;
    const current = await this.host.store.get(this.host.acct, kind, key);
    if (this.halted) return null;
    // the change outranks the mirror's row it's written over, whatever clock that row came with (A9)
    if (current) this.clock.observe(current.hlc);
    const deleted = "deleted" in next;
    let value = "null";
    if (!deleted) {
      let merged = next.value;
      // `replace` (a restore, G3), or a kind whose value is the whole state (A9): the value whole, so nothing of the one it
      // replaced stays in it
      if (!o.replace && !adapter.whole && current && !current.deleted && isObject(merged)) {
        const raw = parseJson(current.value);
        if (isObject(raw)) merged = { ...raw, ...merged };
      }
      value = JSON.stringify(merged);
    }
    const h = holds ?? current?.holds ?? "";
    const anchors = anchorsAsked !== undefined ? anchorsAsked : (current?.anchors ?? null);
    // `hlc`: a change made while nothing recorded it, at the time it was made (A8, A11)
    const hlc = o.hlc ?? this.clock.now();
    return {
      acct: this.host.acct,
      mirror: [{ kind, key, hlc, deleted, value, holds: h, ...(anchors ? { anchors } : {}) }],
      outbox: [{ kind, key, hlc, payload: payloadOf(adapter, { value: deleted ? null : value, deleted, holds: h, anchors }) }],
      state: [this.clock.write()],
      now: this.host.now(),
    };
  }

  /**
   * Plan 321 §5: a maker of records a store unit decides on while it runs (the done records of a filter's mailbox actions
   * at ingest, which can't be known before it): synchronous, for inside the unit; write-once values, never merged onto the
   * mirror's. Null once stopped. Loaded first, so a call never waits.
   */
  async recordMaker(kind: string): Promise<((items: readonly { key: string; value: unknown; holds: string; /** a message record's anchor (plan 320 §6) */ anchors?: string[]; /** the local thread it's bound to */ threadId?: number }[]) => SyncChange | null) | null> {
    const adapter = this.host.registry.get(kind);
    if (!adapter) throw new Error(`${kind} isn't a registered record kind`);
    await this.load();
    if (this.halted) return null;
    return (items) => {
      if (this.halted || !items.length) return null;
      const hlc = this.clock.now();
      const rows = items.map((i) => ({ key: i.key, holds: i.holds, value: JSON.stringify(i.value), anchors: i.anchors ?? null, threadId: i.threadId }));
      return {
        acct: this.host.acct,
        mirror: rows.map((r) => ({ kind, key: r.key, hlc, deleted: false, value: r.value, holds: r.holds, ...(r.anchors ? { anchors: r.anchors } : {}), ...(r.threadId !== undefined ? { threadId: r.threadId } : {}) })),
        outbox: rows.map((r) => ({ kind, key: r.key, hlc, payload: payloadOf(adapter, { value: r.value, deleted: false, holds: r.holds, anchors: r.anchors }) })),
        state: [this.clock.write()],
        now: this.host.now(),
      };
    };
  }

  /** the mirror's record of a value (plan 348: what a local edit keeps of addresses this Mac doesn't hold) */
  current(kind: string, key: string): Promise<SyncRecord | null> {
    return this.host.store.get(this.host.acct, kind, key);
  }

  /** A change to a kind with no table of its own (`device`): the mirror and the outbox in one transaction, then pushed. */
  async writeLocal(kind: string, key: string, next: { value: unknown } | { deleted: true }, o: { holds?: MailAccountRef | ""; anchors?: string[] | null } = {}): Promise<void> {
    if (this.halted) return;
    const change = await this.change(kind, key, next, o);
    if (!change || this.halted) return;
    await this.commit(change);
    this.kick();
  }

  /** queued only, never pushed by this engine (a Mac whose syncing can't run now: the next engine sends it) */
  async queueLocal(kind: string, key: string, next: { value: unknown } | { deleted: true }): Promise<void> {
    if (this.halted) return;
    const change = await this.change(kind, key, next);
    if (change && !this.halted) await this.commit(change);
  }

  /**
   * This one record written and sent now, and nothing else of the outbox with it (plan 348's code review, A2: this Mac's
   * name in an epoch it started, or its first pairing, while its syncing is off here: what it queued before stays queued
   * and never goes up under the new epoch). True: the server took it; false: it's queued for the next engine that runs.
   */
  async sendOnly(kind: string, key: string, next: { value: unknown }): Promise<boolean> {
    await this.load();
    if (this.halted) return false;
    const change = await this.change(kind, key, next);
    if (this.halted) return false;
    const mirror = change?.mirror?.[0];
    const entry = change?.outbox?.[0];
    if (!change || !mirror || !entry) return false;
    const payload = parsePayload(entry.payload)!;
    let hlc = entry.hlc;
    const t = await this.host.transport();
    for (let attempt = 0; t && !this.halted && attempt <= RESTAMPS_MAX; attempt++) {
      const w = await this.seal(kind, key, hlc, payload);
      if (!w || this.halted) break;
      let res: Awaited<ReturnType<typeof t.call>>;
      try {
        res = await t.call("records/push", { epoch: this.host.epoch, records: [w] }, recordsPushResponse, { sign: { keys: this.host.keys, epoch: this.host.epoch, route: "records/push" }, signal: this.abort.signal });
      } catch (error) {
        if (this.halted) return false;
        throw error;
      }
      if (this.halted) return false;
      if (res.ok) {
        await this.commit({ ...change, mirror: [{ ...mirror, hlc }], outbox: [], state: [this.clock.write()] });
        return true;
      }
      if (res.failure.kind !== "clock") {
        if (isTerminal(res.failure)) this.halt(res.failure, t.access);
        break;
      }
      hlc = this.clock.restampAt(res.failure.time, [hlc])[0]!;
      await this.writeState([this.clock.write({ restamp: true })]);
    }
    if (this.halted) return false;
    await this.commit({ ...change, mirror: [{ ...mirror, hlc }], outbox: [{ ...entry, hlc }], state: [this.clock.write()] });
    return false;
  }

  /** A store command wrote a change's outbox row: it's pushed shortly (what was held is tried again with it). */
  changed(change?: SyncChange): void {
    this.release();
    this.kick(change?.outbox?.some((row) => liveRecord(row.kind)) ? LIVE_PUSH_MS : PUSH_DEBOUNCE_MS);
  }

  /** plan 475 stage 5: what was held is tried again on the next push */
  private release(): void {
    if (!this.held.size) return;
    this.held.clear();
    this.host.held?.([]);
  }

  private async currentEntries(entries: readonly SyncOutboxEntry[]): Promise<SyncOutboxEntry[]> {
    const queued = await this.host.store.outbox.queued(this.host.acct, entries);
    const versions = new Map(queued.map((q) => [recKey(q.kind, q.key), q.version]));
    return entries.filter((e) => versions.get(recKey(e.kind, e.key)) === e.version);
  }

  private async hold(refused: readonly SyncOutboxEntry[], reason: string): Promise<void> {
    const entries = await this.currentEntries(refused);
    if (this.halted || !entries.length) return;
    for (const e of entries) this.held.set(recKey(e.kind, e.key), { kind: e.kind, key: e.key, reason });
    this.host.log("warn", `records sync: ${entries.length} record(s) held (${reason})`);
    this.host.held?.([...this.held.values()]);
  }

  private holds(kind: string): boolean {
    return this.host.registry.get(kind)?.holdRefused === true;
  }

  /**
   * The engine's own write of local records (a first join's, a restore's, an upload's): the mirror and the outbox in one
   * transaction. A push whose mirror write lost (a newer record arrived meanwhile) isn't queued by the store, so an older
   * value never goes up over the newer one, and a newer unsent edit's push is never taken out (A9; the code review's G1).
   */
  private async commit(change: SyncChange): Promise<{ applied: boolean[] }> {
    if (this.halted) return { applied: [] };
    return this.host.store.writeLocal(change);
  }

  // ───────────────────────────── pull ─────────────────────────────

  /** A silent push borrows the current mirror and clock. Never advance the regular pull or run its upload/join work. */
  pullDecisions(t: ShareTransport, signal: AbortSignal): Promise<DecisionResult> {
    if (this.decisions) return this.decisions;
    const stopped = AbortSignal.any([signal, this.abort.signal]);
    let updated = false;
    const interrupted = (): DecisionResult => updated ? "updated" : stopped.aborted ? "idle" : "failed";
    const run = async (): Promise<DecisionResult> => {
      if (this.pulling) await this.pulling;
      await this.load();
      if (stopped.aborted || this.uploading() || this.state.has(K.unrecorded)) return interrupted();
      const kinds: string[] = this.host.registry.kinds().filter(liveRecord);
      if (!kinds.length) return updated ? "updated" : "idle";
      const known = parseJson(this.state.get(K.kinds) ?? "null");
      const compatible = Array.isArray(known) && kinds.every((k) => known.includes(k));
      const named = new Map([...(await this.heldTokens())].slice(0, PULL_MAX_HOLDS));
      const cursor = (h: string) => `wake:${this.host.epoch}:${h}`;
      const after = (h: string) => Math.max(Number(this.state.get(cursor(h))) || 0, compatible ? Number(this.state.get(K.cursor(h))) || 0 : 0);
      // Give other mailboxes a turn before returning to a busy mailbox's history.
      const order = [...named.keys()];
      for (let page = 0; page < 4; page++) {
        if (stopped.aborted || !this.host.away?.()) return interrupted();
        const cursors = order.map((holds) => ({ holds, after: after(holds) }));
        const result = await t.call("records/pull", { kinds, cursors }, recordsPullResponse, { signal: stopped });
        if (!result.ok || stopped.aborted || result.value.epoch !== this.host.epoch) {
          if (!stopped.aborted && (result.ok || isTerminal(result.failure))) await this.updatePush(null);
          return interrupted();
        }
        await this.updatePush(result.value);
        if (this.pushRevision == null) return updated ? "updated" : "idle";
        const value = result.value;
        if (value.records.some((r) => !kinds.includes(r.kind) || !named.has(r.holds))) return interrupted();
        const progress = value.cursors.filter((c) => named.has(c.holds) && c.after > after(c.holds));
        updated = await this.applyPulled(value, progress.map((c) => ({ k: cursor(c.holds), v: String(c.after) })), named, stopped) || updated;
        if (!value.more) return updated ? "updated" : "idle";
        const advanced = new Set(progress.map((c) => c.holds));
        order.sort((a, b) => Number(advanced.has(a)) - Number(advanced.has(b)));
      }
      return updated ? "updated" : "idle";
    };
    this.decisions = run().catch(interrupted).finally(() => { this.decisions = null; });
    return this.decisions;
  }

  pull(): Promise<boolean> {
    if (this.decisions) return this.decisions.then(() => this.pull());
    if (this.halted) return Promise.resolve(false);
    if (this.pulling) {
      this.pullAgain = true;
      return this.pulling;
    }
    const run = (async () => {
      let complete: boolean;
      do {
        this.pullAgain = false;
        try {
          await this.load();
          // an epoch this Mac started uploads its families before anything else (a quit or a failure resumes here)
          if (this.state.has(K.epochStart) && !(await this.resumeEpoch())) return false;
          // changes made while no engine ran (A8, A11), before anything pulled could be taken for newer than them
          if (this.state.has(K.unrecorded)) await this.replayUnrecorded();
          complete = await this.pullAll();
          if (complete) {
            await this.afterPull();
            this.host.pulled?.();
          }
        } catch (error) {
          if (!this.halted) this.host.log("warn", "records sync: a pull failed", error instanceof Error ? error.name : error);
          return false;
        }
      } while (this.pullAgain && !this.halted);
      return complete && !this.halted;
    })().finally(() => {
      this.pulling = null;
    });
    this.pulling = run;
    return run;
  }

  /** A live hint can arrive before the first page or midway through a pull. Only a complete pull covers it. */
  async pullThrough(seq: number, signal?: AbortSignal): Promise<boolean> {
    if (this.pulling) await this.pulling;
    if (this.pulledSeq < seq && !signal?.aborted) await this.pull();
    return this.pulledSeq >= seq;
  }

  /** Plan 320 §4.5: before a sync pass ingests new mail, a pull if the last is over 30 s old, waited for at most 1 s. */
  beforeIngest(): Promise<void> {
    return this.freshEnough();
  }

  /** …and before a body that arrived runs body filters with mailbox actions (asked only when such a filter exists). */
  async beforeBodyFilters(hasBodyFilters: () => Promise<boolean>): Promise<void> {
    if (!this.stale()) return;
    if (await hasBodyFilters()) await this.freshEnough();
  }

  private stale(): boolean {
    return !this.halted && this.host.now() - this.lastPullAt > PULL_FRESH_MS;
  }

  private async freshEnough(): Promise<void> {
    if (!this.stale()) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    await Promise.race([this.pull(), new Promise<void>((resolve) => (timer = setTimeout(resolve, PULL_BEFORE_MS)))]);
    if (timer) clearTimeout(timer);
  }

  /**
   * An answer's `seq`; `written`: how many records this Mac's own push just wrote (undefined: not a push, or a server
   * that doesn't say, so a pull). Newer than pulled and not all this Mac's own means another device wrote; heard during
   * a pull, it pulls once more after (G8).
   */
  noteSeq(seq: number, written?: number): void {
    if (this.halted || this.pulledSeq < 0) return;
    if (written !== undefined && seq <= this.pulledSeq + written) {
      // only this Mac's own writes since: nothing to pull for them
      if (!this.pulling) this.pulledSeq = Math.max(this.pulledSeq, seq);
      return;
    }
    if (seq > this.pulledSeq) void this.pull();
  }

  /** A foreground start needs a fresh answer. Only a background wake can use a previous confirmation. */
  private pushRevision: number | null | undefined;
  private pushGeneration = 0;
  private confirmed = false;
  get pushEligible() { return this.confirmed && this.pushRevision != null; }
  get pushConfirmed() { return this.confirmed; }
  private get pushKey() { return `push:${this.host.epoch}:${this.host.installId}`; }

  suspendPush() {
    this.confirmed = false;
    this.pushGeneration++;
  }

  async canWake() {
    await this.load();
    return !this.halted && (this.pushRevision === undefined ? this.state.has(this.pushKey) : this.pushRevision !== null);
  }

  private async updatePush(page: RecordsPullResponse | null, generation?: number) {
    if (this.halted || (generation !== undefined && generation !== this.pushGeneration)) return;
    const revision = page?.pushEligible && page.epoch === this.host.epoch ? page.devicesRev ?? 0 : null;
    const changed = this.pushRevision !== revision;
    const fresh = generation !== undefined && !this.host.away?.();
    this.pushRevision = revision;
    const notify = changed || (fresh && !this.confirmed);
    this.confirmed = fresh;
    if (notify) this.host.pushChanged?.(changed);
    // A failed marker write must neither hold up the regular pull nor suppress the next attempt.
    if (this.state.has(this.pushKey) !== (revision !== null))
      await this.writeState([{ k: this.pushKey, v: revision === null ? null : "1" }]).catch(() => {});
  }

  readonly identity = Symbol();
  get epoch(): number {
    return this.host.epoch;
  }

  private lastRenewal = 0;
  private listening = new Set<string>();
  private interestUntil = 0;

  requestedMail(account: MailAccountRef) {
    return !this.halted && this.pushEligible && this.host.now() < this.interestUntil && this.listening.has(this.mailHandle(account));
  }

  /** plan 540 stage 3: the account's other phones that want alerts, by mailbox, as the last pull said */
  private alerts = new Map<string, string[]>();
  private noteAlerting(alerting: RecordsPullResponse["alerting"]) {
    const next = new Map<string, string[]>();
    for (const { install, holds } of alerting ?? []) for (const h of holds) next.set(h, [...(next.get(h) ?? []), install]);
    const changed = JSON.stringify([...next]) !== JSON.stringify([...this.alerts]);
    this.alerts = next;
    if (changed) this.host.alertingChanged?.();
  }

  get alerting(): boolean {
    return !this.halted && this.alerts.size > 0;
  }

  alertsFor(account: MailAccountRef): string[] {
    return this.halted || !this.pushEligible ? [] : (this.alerts.get(this.mailHandle(account)) ?? []);
  }

  /** a message's notice on one phone, whichever device names it */
  noticeId(install: string, account: MailAccountRef, ref: string): string {
    return b64(noticeId(this.host.keys.kNoticeId, install, this.mailHandle(account), ref));
  }

  /** what this device's notification extension opens alerts with */
  get noticeKeys(): { install: string; epoch: number; key: string } {
    return { install: this.host.installId, epoch: this.host.epoch, key: b64(this.host.keys.kNotice) };
  }

  /** One phone's alert, its words sealed for it; the server's word on it, or null when it couldn't be asked. */
  async alert(install: string, account: MailAccountRef, ref: string, words: { sender: string; subject: string }): Promise<string | null> {
    const { keys, epoch } = this.host;
    const holds = this.mailHandle(account);
    const id = this.noticeId(install, account, ref);
    const ct = b64(await sealNotice(keys.kNotice, { install, epoch, id }, { ...words, holds, ref }));
    const t = this.halted ? null : await this.host.transport();
    if (!t || this.halted) return null;
    const res = await t.call("alert", { epoch, to: install, holds, id, ct }, alertResponse, { sign: { keys, epoch, route: "alert" }, signal: this.abort.signal }).catch(() => null);
    if (!res) return null;
    if (!res.ok && isTerminal(res.failure)) this.halt(res.failure, t.access);
    return res.ok ? res.value.state : null;
  }

  mailHandle(account: MailAccountRef): string {
    return this.token(accountKey(account))!;
  }

  private token(key: string): string | null {
    if (!key) return "";
    const had = this.tokens.get(key);
    if (had !== undefined) return had;
    const ref = accountOfKey(key);
    if (!ref) return null;
    const token = b64(holdsToken(this.host.keys.kIndex, ref.kind, ref.email));
    this.tokens.set(key, token);
    return token;
  }

  /** the tokens this Mac pulls for ("" account-wide first), each to its `accountKey` */
  private async heldTokens(accounts?: readonly MailAccountRef[]): Promise<Map<string, string>> {
    const out = new Map<string, string>([["", ""]]);
    for (const a of accounts ?? (await this.host.heldAccounts())) {
      const key = accountKey(a);
      out.set(this.token(key)!, key);
    }
    return out;
  }

  /** every page of every cursor, the kinds this build already pulled first, then any it learned since (from the start) */
  private async pullAll(): Promise<boolean> {
    const t = await this.host.transport();
    if (!t || this.halted) return false;
    const held = await this.host.heldAccounts();
    const local = await this.heldTokens(held);
    if (local.size > PULL_MAX_HOLDS) this.host.log("warn", "records sync: more mail accounts than a pull names");
    const named = new Map([...local].slice(0, PULL_MAX_HOLDS));
    const addrs = [...new Set(held.map((a) => b64(addressToken(this.host.keys.kIndex, a.email))))].slice(0, PULL_MAX_ADDRS);
    const all = this.host.registry.kinds();
    const known = parseJson(this.state.get(K.kinds) ?? "null");
    const pulled = Array.isArray(known) ? known.filter((k): k is string => typeof k === "string") : null;
    const regular = pulled ? all.filter((k) => pulled.includes(k)) : all;
    const learning = pulled ? all.filter((k) => !pulled.includes(k)) : [];
    let through = regular.length ? await this.pullKinds(t, regular, named, K.cursor, addrs) : null;
    if (regular.length && through === null) return false;
    if (!pulled) await this.writeState([{ k: K.kinds, v: JSON.stringify(all) }]);
    if (learning.length) {
      // §5.1: a kind an update taught this build is pulled once from the start, on cursors of its own
      const learned = await this.pullKinds(t, learning, named, K.learning, []);
      if (learned === null) return false;
      // A regular kind may have changed while we were learning the others.
      through ??= learned;
      const done = [...new Set([...(pulled ?? []), ...learning])];
      await this.writeState([{ k: K.kinds, v: JSON.stringify(done) }, ...[...named.keys()].map((h) => ({ k: K.learning(h), v: null }))]);
    }
    if (through !== null) this.pulledSeq = Math.max(this.pulledSeq, through);
    this.lastPullAt = this.host.now();
    return true;
  }

  /** `named`: the tokens asked for, each to its `accountKey`; a record or cursor for any other is the server's mistake, ignored (A6) */
  private async pullKinds(t: ShareTransport, kinds: string[], named: Map<string, string>, cursorKey: (holds: string) => string, addrs: string[]): Promise<number | null> {
    for (;;) {
      if (this.halted || this.host.away?.()) return null;
      const cursors = [...named.keys()].map((h) => ({ holds: h, after: Number(this.state.get(cursorKey(h)) ?? 0) || 0 }));
      const began = this.homesSets;
      const generation = this.pushGeneration;
      const res = await t.call("records/pull", { kinds, cursors, ...(addrs.length ? { addrs } : {}) }, recordsPullResponse, { signal: this.abort.signal });
      if (!res.ok) {
        if (isTerminal(res.failure)) this.halt(res.failure, t.access);
        return null;
      }
      const page = res.value;
      await this.updatePush(page, generation);
      if (this.pushEligible && page.renewMail && page.renewMail > this.lastRenewal) {
        this.lastRenewal = page.renewMail;
        this.host.renewMail?.();
      }
      this.listening = new Set(page.listening);
      this.interestUntil = this.host.now() + 3600000;
      this.noteAlerting(page.pushEligible ? page.alerting : undefined);
      if (addrs.length) {
        this.lastHomes = this.pulledHomes(page.homes, began);
        this.host.homes?.(this.lastHomes);
      }
      await this.applyPulled(page, page.cursors.filter((c) => named.has(c.holds)).map((c) => ({ k: cursorKey(c.holds), v: String(c.after) })), named);
      if (!page.more) return page.seq;
    }
  }

  /**
   * One page: opened and checked in slices; the clock moved past all of it first (a change made here while it's applied
   * is newer than any of it, G5); then, slice by slice, what's still newer than the mirror applied in order through the
   * adapters and its mirror rows written; a local change that landed during a slice put back over it; the cursors (and
   * any seeded marks) only after the last slice. A stop or a storage failure midway leaves the cursors where they were,
   * so the page comes again and what was applied is skipped as not newer (A2, A3).
   */
  private async applyPulled(page: RecordsPullResponse, cursors: SyncStateWrite[], named: Map<string, string>, signal?: AbortSignal): Promise<boolean> {
    const opened: Opened[] = [];
    await this.sliced(page.records, async (chunk) => {
      if (signal?.aborted) throw new Halted();
      for (const o of await Promise.all(chunk.map((r) => this.open(r, named)))) if (o) opened.push(o);
    });
    // the newest of each record the page holds twice
    const byKey = new Map<string, Opened>();
    for (const o of opened) {
      const k = recKey(o.kind, o.key);
      const had = byKey.get(k);
      if (!had || newerClock(o.hlc, had.hlc)) byKey.set(k, o);
    }
    const marks: SyncStateWrite[] = [];
    const records: Opened[] = [];
    for (const [k, o] of byKey) {
      this.clock.observe(o.hlc);
      this.seen?.set(k, o.hlc);
      if (o.kind === SEED_KIND) {
        const mark = this.markWrite(o);
        if (mark) marks.push(mark);
      } else records.push(o);
    }
    // Plan 571: any page that opened records must persist the clock even if an earlier uncommitted local `change()`
    // already moved `this.clock` past `o.hlc` in memory (durable storage may still lag behind `o.hlc`).
    if (byKey.size) this.clockDirty = true;
    const rank = (o: Opened) => {
      const adapter = this.host.registry.get(o.kind);
      const clear = o.deleted || (adapter?.isClear?.(parseJson(o.value)) ?? false);
      return [clear ? 0 : 1, adapter?.order ?? 0] as const;
    };
    const ordered = records.map((o, i) => ({ o, i, r: rank(o) })).sort((a, b) => a.r[0] - b.r[0] || a.r[1] - b.r[1] || a.i - b.i).map((x) => x.o);
    const fresh: Opened[] = [];
    const rejoinAt = Number(this.state.get(K.rejoinAt) ?? 0) || 0;
    await this.sliced(ordered, async (chunk) => {
      if (signal?.aborted) throw new Halted();
      // read per slice: a change made here during the last one is newer than the page (its clock is past all of it)
      const before = await this.mirrored(chunk);
      const writes: SyncMirrorWrite[] = [];
      const stashed: SyncStateWrite[] = [];
      const applied: { o: Opened; adapter: KindAdapter; had: string | undefined }[] = [];
      const touched = new Set<KindAdapter>();
      const waited = new Map<KindAdapter, { key: string; hlc: string }[]>();
      for (const o of chunk) {
        if (this.halted) throw new Halted();
        const row = before.get(recKey(o.kind, o.key));
        const adapter = this.host.registry.get(o.kind);
        if (!newerClock(o.hlc, row?.hlc)) {
          // A10: this epoch's record behind an older epoch's row, while its family waits for the epoch's seeded mark: kept
          // aside, so a fresh join still has it (a mirror seed's join goes by clock, and it's dropped)
          if (row && rejoinAt && row.updatedAt < rejoinAt && adapter?.family && this.state.has(K.deferred(adapter.family))) stashed.push({ k: K.stash(o.kind, o.key), v: JSON.stringify(mirrorWrite(o)) });
          continue;
        }
        fresh.push(o);
        const result = adapter && this.applies(adapter) ? await this.applyOne(adapter, o) : null;
        if (adapter && this.applies(adapter)) touched.add(adapter);
        if (adapter && result) applied.push({ o, adapter, had: row?.hlc });
        if (adapter?.waited && result && "threadId" in result && result.threadId === null) waited.set(adapter, [...(waited.get(adapter) ?? []), { key: o.key, hlc: o.hlc }]);
        writes.push({ kind: o.kind, key: o.key, hlc: o.hlc, deleted: o.deleted, value: o.value, holds: o.holds, ...(o.anchors ? { anchors: o.anchors } : {}), ...(result && "threadId" in result ? { threadId: result.threadId ?? null } : {}) });
      }
      await this.flush(touched);
      // a local change made while this slice was applied: its value is put back (the mirror keeps it: it's newer)
      if (applied.length) {
        const after = await this.mirrored(applied.map((a) => a.o));
        for (const { o, adapter, had } of applied) {
          const now = after.get(recKey(o.kind, o.key));
          if (now && now.hlc !== had && newerClock(now.hlc, o.hlc)) await this.applyOne(adapter, { kind: now.kind, key: now.key, value: now.value, deleted: now.deleted, hlc: now.hlc, holds: now.holds, anchors: now.anchors });
        }
        await this.flush(touched);
      }
      if (this.halted) throw new Halted();
      if (writes.length || stashed.length) await this.writePageWithClock(writes, stashed);
      // plan 420 (revision 6): what waits now, looked at again (a row written meanwhile missed it)
      for (const [adapter, records] of waited) adapter.waited!(records);
    });
    if (this.halted) throw new Halted();
    // the capped collections a page touched keep the same members as every other device (the code review's A5)
    await this.settle(ordered.flatMap((o) => this.host.registry.get(o.kind) ?? []).filter((a) => this.applies(a)), [], signal);
    if (this.halted || signal?.aborted) throw new Halted();
    // plan 571: skip the write transaction on idle pulls when no mark, cursor or observed clock changed
    const changed = (w: SyncStateWrite) => (w.v === null ? this.state.has(w.k) : this.state.get(w.k) !== w.v);
    await this.writePageWithClock([], [...marks.filter(changed), ...cursors.filter(changed)]);
    for (const o of fresh) if (o.kind === DEVICE_KIND && !o.deleted) this.host.deviceSeen?.(o.key, o.value);
    return fresh.length > 0;
  }

  /** writes mirror rows and state, appending the dirty clock when needed and keeping `clockDirty` if it moved during the await */
  private async writePageWithClock(mirror: SyncMirrorWrite[], state: SyncStateWrite[]): Promise<void> {
    const clockAtWrite = this.clockDirty ? this.clock.last : null;
    const writes = clockAtWrite !== null ? [...state, this.clock.write()] : state;
    if (!mirror.length && !writes.length) return;
    await this.writePage(mirror, writes);
    if (clockAtWrite !== null) this.clockDirty = this.clock.last !== clockAtWrite;
  }

  /** a slice's mirror rows and state in one transaction (the state kept here too) */
  private async writePage(mirror: SyncMirrorWrite[], state: SyncStateWrite[]): Promise<void> {
    if (this.halted) return;
    await this.host.store.applyPage(this.host.acct, { mirror, state }, this.host.now());
    for (const s of state) {
      if (s.v === null) this.state.delete(s.k);
      else if (!s.ifNewer || (this.state.get(s.k) ?? "") < s.v) this.state.set(s.k, s.v);
    }
  }

  /** what these adapters held back is written (G14: a slice's settings in one write) */
  private async flush(adapters: Iterable<KindAdapter>): Promise<void> {
    for (const a of new Set(adapters)) await a.flush?.();
  }

  /**
   * The capped collections of these kinds settle against the account's records (plan 348 §5, the code review's A5), each
   * collection once; `overlay`: a first join's contributions, not in the mirror yet, over it.
   */
  private async settle(adapters: Iterable<KindAdapter>, overlay: readonly SyncMirrorWrite[] = [], signal?: AbortSignal): Promise<void> {
    const over = new Map<string, Map<string, SyncRecord>>();
    for (const w of overlay) {
      const rows = over.get(w.kind) ?? new Map<string, SyncRecord>();
      rows.set(w.key, { kind: w.kind, key: w.key, hlc: w.hlc, deleted: w.deleted, value: w.value, holds: w.holds, threadId: null, anchors: w.anchors ?? null, updatedAt: this.host.now() });
      over.set(w.kind, rows);
    }
    const mirror = (kind: string) => this.mirror(kind);
    const records = async function* (kind: string): AsyncGenerator<SyncRecord> {
      const mine = over.get(kind);
      for await (const r of mirror(kind)) {
        if (signal?.aborted) throw new Halted();
        if (!mine?.has(r.key)) yield r;
      }
      if (mine) yield* mine.values();
    };
    const done = new Set<KindAdapter["settle"]>();
    for (const a of new Set(adapters)) {
      if (!a.settle || done.has(a.settle)) continue;
      done.add(a.settle);
      if (this.halted || signal?.aborted) throw new Halted();
      await a.settle({ records, signal });
      if (this.halted || signal?.aborted) throw new Halted();
      await this.flush(this.host.registry.family(a.family ?? "").filter((x) => x.settle === a.settle));
    }
  }

  private async mirrored(records: readonly { kind: string; key: string }[]): Promise<Map<string, SyncRecord>> {
    if (!records.length) return new Map();
    return new Map((await this.host.store.getMany(this.host.acct, records.map((r) => ({ kind: r.kind, key: r.key })))).map((r) => [recKey(r.kind, r.key), r]));
  }

  /** a seeded mark pulled: kept in sync_state for this epoch (newest clock wins), never in the mirror, so another epoch's never counts */
  private markWrite(o: Opened): SyncStateWrite | null {
    if (o.deleted) return null;
    const had = this.seedMark(o.key);
    if (had && !newerClock(o.hlc, had.hlc)) return null;
    return { k: K.seedMark(o.key), v: JSON.stringify({ hlc: o.hlc, fresh: (parseJson(o.value) as { fresh?: unknown } | null)?.fresh === true }) };
  }

  private seedMark(family: string): { hlc: string; fresh: boolean } | null {
    const v = parseJson(this.state.get(K.seedMark(family)) ?? "null") as { hlc?: unknown; fresh?: unknown } | null;
    return v && typeof v.hlc === "string" ? { hlc: v.hlc, fresh: v.fresh === true } : null;
  }

  /** a pulled record's family is joined here and not waiting for a new epoch's mark (an ungated kind always is) */
  private applies(adapter: KindAdapter): boolean {
    return adapter.family === null || (this.joined(adapter.family) && !this.state.has(K.deferred(adapter.family)));
  }

  /**
   * One record through its adapter in remote mode: what applying found, or null when its value was ignored (this build
   * can't apply it: kept in the mirror as it came, logged by kind). A storage failure throws: the caller stops (A3).
   */
  private async applyOne(adapter: KindAdapter, change: RemoteChange): Promise<ApplyResult | null> {
    try {
      const result = (await adapter.applyRemote(change, { remote: true, acct: this.host.acct, now: this.host.now() })) ?? {};
      if (result.ignored === undefined) return result;
      this.host.log("warn", `records sync: a ${change.kind} record couldn't be applied`, result.ignored);
      return null;
    } catch (error) {
      if (!invalidValue(error)) throw error;
      this.host.log("warn", `records sync: a ${change.kind} record couldn't be applied`, error instanceof Error ? error.name : error);
      return null;
    }
  }

  /**
   * A wire record, opened; null for anything that doesn't open, isn't a kind this build knows, names another id, or is
   * for a mail account this Mac didn't ask for (its token is in the seal's associated data, A6).
   */
  private async open(r: RecordsPullResponse["records"][number], named: Map<string, string>): Promise<Opened | null> {
    if (r.kind !== SEED_KIND && !this.host.registry.get(r.kind)) return null;
    const holds = named.get(r.holds);
    if (holds === undefined) return null;
    const id = fromBase64Url(r.id);
    const ct = fromBase64Url(r.ct);
    if (!id || !ct) return null;
    const plain = await openRecord(this.host.keys.kSeal, { kind: r.kind, id, epoch: this.host.epoch, hlc: r.hlc, holds: r.holds }, ct);
    if (!plain) return null;
    const sealed = parseJson(dec.decode(plain)) as Partial<Sealed> | null;
    if (!sealed || typeof sealed.k !== "string" || !sealed.k || typeof sealed.d !== "boolean") return null;
    if (b64(recordId(this.host.keys.kIndex, r.kind, sealed.k)) !== r.id) return null;
    const anchors = Array.isArray(sealed.a) && sealed.a.every((a) => typeof a === "string" && a) ? sealed.a : null;
    return { id: r.id, kind: r.kind, key: sealed.k, value: sealed.d ? "null" : JSON.stringify(sealed.v ?? null), deleted: sealed.d, hlc: r.hlc, holds, anchors };
  }

  /**
   * The device records alone, on a cursor of their own: Devices' "Added" on a Mac whose syncing is off (nothing else is
   * read, and the other cursors don't move).
   */
  async pullDevices(): Promise<void> {
    await this.load();
    const t = await this.host.transport();
    if (!t || this.halted) return;
    await this.pullKinds(t, [DEVICE_KIND], new Map([["", ""]]), () => K.devices, []).catch((error: unknown) => {
      if (!this.halted) this.host.log("warn", "records sync: a pull failed", error instanceof Error ? error.name : error);
    });
  }

  // ───────────────────────────── after a pull: families, uploads ─────────────────────────────

  private async afterPull(): Promise<void> {
    await this.settleFamilies();
    // G9: what the server lacks goes up once every family knows how it joins this epoch (a fresh one's old rows never go)
    const waiting = [...this.host.registry.families().keys()].some((f) => this.state.has(K.deferred(f)));
    if (this.state.has(K.reconcile) && !waiting) await this.reconcile();
    await this.landWaiting();
    await this.uploadUngated();
  }

  /**
   * Plan 420 (Astra's review, 5): once a run, each kind that lands waiting records (`land`) gets every one still waiting
   * (unbound, with anchors), in slices within the slicer's budget, from where a stopped sweep left off: a landing a reader
   * asked for while no engine ran found nothing to land then, and the mirror never sends the record again. Before the
   * past decisions go up, so a row an act lands now isn't sent as this device's own.
   *
   * Astra's re-check, 4: a sweep resumed here walks the keys before its cursor too once it reaches the end (a reader may
   * have written their rows while it was stopped), and only then is done. That walk ends at the key it resumed from, found
   * by equality (the stores' key order isn't assumed to be the engine's): one gone meanwhile walks on to the end.
   */
  private async landWaiting(): Promise<void> {
    for (const adapter of this.host.registry.ungated()) {
      if (!adapter.land || this.landDone.has(adapter.kind)) continue;
      const k = K.landAfter(adapter.kind);
      let run: LandRun = readLandRun(this.state.get(k)) ?? { after: null, upto: null };
      // what a resumed sweep skipped: the keys up to its cursor
      let skipped = run.after;
      // one sizer for the whole sweep (a page's first slices aren't sized from scratch again)
      const sizer = new SliceSizer(this.host.budget ?? BULK_SLICE);
      for (;;) {
        if (this.halted) return;
        const page = await this.host.store.listByKind(this.host.acct, adapter.kind, run.after, PAGE);
        const stop = run.upto === null ? -1 : page.findIndex((r) => r.key === run.upto);
        const walked = stop < 0 ? page : page.slice(0, stop + 1);
        const waiting = walked.filter((r) => r.threadId === null && !r.deleted && r.anchors?.length);
        for (let i = 0; i < waiting.length; ) {
          if (this.halted) return;
          const chunk = waiting.slice(i, i + sizer.size);
          const started = performance.now();
          await adapter.land(chunk);
          sizer.record(chunk.length, performance.now() - started);
          i += chunk.length;
          await this.host.yieldTurn();
        }
        if (this.halted) return;
        if (page.length < PAGE || stop >= 0) {
          if (skipped === null) break;
          run = { after: null, upto: skipped };
          skipped = null;
        } else run = { ...run, after: page.at(-1)!.key };
        await this.writeState([{ k, v: JSON.stringify(run) }]);
        await this.host.yieldTurn();
      }
      if (this.state.has(k)) await this.writeState([{ k, v: null }]);
      this.landDone.add(adapter.kind);
    }
  }

  /**
   * §5.4: each family not joined here: its seeded mark pulled means the account has it (the first join); none means no
   * device seeded it (a later release's family): this Mac races the atomic seed push, and on `already_seeded` pulls again.
   * After pairing into a new epoch, a family this Mac had joined waits for the epoch's mark: seeded fresh (a non-member's
   * Start over) it's a first join against what this epoch holds; seeded from a mirror, what was kept is applied by clock.
   */
  private async settleFamilies(): Promise<void> {
    const starting = this.epochStart()?.seeds ?? {};
    for (const family of this.host.registry.families().keys()) {
      if (this.halted) return;
      if (family in starting) continue;
      const deferred = this.state.has(K.deferred(family));
      if (this.joined(family) && !deferred) continue;
      const mark = this.seedMark(family);
      if (mark) {
        if (deferred) await this.unstash(family, mark.fresh);
        if (deferred && !mark.fresh) await this.catchUp(family);
        else await this.firstJoin(family, deferred);
        continue;
      }
      // the epoch's starter hasn't seeded it yet: kept until it has
      if (deferred) continue;
      if ((await this.seed(family, "local")) === "taken") this.pullAgain = true;
    }
  }

  /** a family kept while a new epoch's mark was awaited, seeded from a mirror: what this epoch sent and won is applied */
  private async catchUp(family: string): Promise<void> {
    const since = Number(this.state.get(K.rejoinAt) ?? 0) || 0;
    const adapters = this.host.registry.family(family);
    for (const adapter of adapters) for await (const r of this.mirror(adapter.kind, since)) await this.applyMirrored(adapter, r);
    await this.flush(adapters);
    await this.settle(adapters);
    await this.writeState([{ k: K.deferred(family), v: null }]);
  }

  /**
   * A10, G9: the epoch's records of a family kept aside behind an older epoch's rows. Seeded fresh, the older rows count
   * for nothing (the join is against this epoch's records alone), so each takes its row's place whatever its clock; seeded
   * from a mirror, the newer clock stays (what this Mac had and the server lacks goes up again) and they're dropped.
   */
  private async unstash(family: string, fresh: boolean): Promise<void> {
    const kinds = new Set(this.host.registry.family(family).map((a) => a.kind));
    const keys = [...this.state.keys()].filter((k) => k.startsWith("stash:") && kinds.has(k.slice(6, k.indexOf("\u0000"))));
    if (!keys.length) return;
    const rejoinAt = Number(this.state.get(K.rejoinAt) ?? 0) || 0;
    const writes: SyncMirrorWrite[] = [];
    if (fresh) {
      const kept = keys.flatMap((k) => {
        const w = parseJson(this.state.get(k)!) as SyncMirrorWrite | null;
        return w && typeof w.kind === "string" && typeof w.key === "string" ? [w] : [];
      });
      const now = await this.mirrored(kept);
      // a row this epoch wrote since (a newer record, a change made here) stays
      for (const w of kept) if ((now.get(recKey(w.kind, w.key))?.updatedAt ?? 0) < rejoinAt) writes.push({ ...mirrorWrite(w), replace: true });
    }
    if (this.halted) return;
    await this.writePage(writes, keys.map((k) => ({ k, v: null })));
  }

  /**
   * Seeds a family in one atomic push (§5.4): this Mac's values that differ from the defaults (`local`: the first
   * pairing, a new family), or its whole mirror of the family (`mirror`: a new epoch this Mac starts), and the family's
   * seeded mark. The whole family or nothing (A8): past a seed push's bounds it's `tooLarge`, and nothing is marked.
   * `taken`: another device seeded it first; nothing was written.
   */
  async seed(family: string, source: "local" | "mirror"): Promise<SeedResult> {
    // plan 320 §4.7 (A4): seeding now follows admission while the engine runs, so a change made meanwhile is recorded
    // (an outbox entry the seed's own clock settles), never dropped as a family not yet joined
    const holding = !this.joining.has(family);
    if (holding) this.joining.add(family);
    try {
      return await this.seedFamily(family, source);
    } finally {
      if (holding) this.joining.delete(family);
    }
  }

  private async seedFamily(family: string, source: "local" | "mirror"): Promise<SeedResult> {
    await this.load();
    const t = await this.host.transport();
    if (!t || this.halted) return "failed";
    const records: (SyncMirrorWrite & { adapter: KindAdapter })[] = [];
    if (source === "local") {
      for (const adapter of this.host.registry.family(family)) {
        for await (const v of this.localValues(adapter)) {
          if (adapter.differsFromDefault && !adapter.differsFromDefault(v.key, v.value)) continue;
          records.push({ kind: adapter.kind, key: v.key, hlc: this.clock.now(), deleted: false, value: v.value, holds: v.holds ? accountKey(v.holds) : "", ...(v.anchors ? { anchors: v.anchors } : {}), adapter });
        }
      }
    } else {
      const held = new Set((await this.host.heldAccounts()).map(accountKey));
      for (const adapter of this.host.registry.family(family)) {
        for await (const r of this.mirror(adapter.kind)) {
          if (r.holds && !held.has(r.holds)) continue;
          records.push({ ...mirrorWrite(r), adapter });
        }
      }
    }
    let markHlc = this.clock.now();
    /** a mirror seed's records refused as too far ahead: they go through the outbox, whose restamp moves the mirror's copies with them (G7) */
    const later: typeof records = [];
    for (let attempt = 0; ; attempt++) {
      const wire: WireRecord[] = [];
      let bytes = ENVELOPE_BYTES;
      let skipped = false;
      for (const r of records) {
        const w = await this.seal(r.kind, r.key, r.hlc, { v: r.deleted ? null : r.value, d: r.deleted, h: r.holds, a: r.anchors ?? null, ...extras(r.adapter, r.deleted ? null : r.value) });
        if (!w) {
          skipped = true;
          continue;
        }
        bytes += JSON.stringify(w).length;
        wire.push(w);
      }
      // §3.3: a value too large to sync never syncs (where it's edited says so)
      if (skipped) this.host.log("warn", "records sync: a record too large to sync was left out of a seed");
      const markWire = (await this.seal(SEED_KIND, family, markHlc, { v: JSON.stringify({ fresh: source === "local" }), d: false, h: "" }))!;
      wire.push(markWire);
      bytes += JSON.stringify(markWire).length;
      if (wire.length > SEED_PUSH_MAX_RECORDS || bytes > SEED_PUSH_MAX_BYTES) {
        this.host.log("warn", "records sync: a family is too large to seed");
        return "tooLarge";
      }
      const res = await t.call("records/push", { epoch: this.host.epoch, records: wire, seedFamily: family }, recordsPushResponse, { sign: { keys: this.host.keys, epoch: this.host.epoch, route: "records/push" }, signal: this.abort.signal });
      if (res.ok) {
        if (this.halted) return "failed";
        const mark: SyncStateWrite = { k: K.seedMark(family), v: JSON.stringify({ hlc: markHlc, fresh: source === "local" }) };
        const queued: SyncOutboxWrite[] = later.map((r) => ({ kind: r.kind, key: r.key, hlc: r.hlc, payload: payloadOf(r.adapter, { value: r.deleted ? null : r.value, deleted: r.deleted, holds: r.holds, anchors: r.anchors ?? null }) }));
        await this.commit({ acct: this.host.acct, mirror: source === "local" ? records.map(mirrorWrite) : [], outbox: queued, state: [{ k: K.joined(family), v: "1" }, mark, this.clock.write()], now: this.host.now() });
        if (this.halted) return "failed";
        this.state.set(K.joined(family), "1");
        this.state.set(mark.k, mark.v!);
        this.noteSeq(res.value.seq, writtenOf(res.value));
        if (queued.length) this.kick();
        return "seeded";
      }
      const f = res.failure;
      if (f.kind === "alreadySeeded") return "taken";
      if (f.kind === "clock" && attempt < RESTAMPS_MAX) {
        if (this.halted) return "failed";
        if (source === "local") {
          // nothing of these is kept yet: restamped in memory, kept with the clocks sent
          const fresh = this.clock.restampAt(f.time, [...records.map((r) => r.hlc), markHlc]);
          records.forEach((r, i) => (r.hlc = fresh[i]!));
          markHlc = fresh.at(-1)!;
        } else {
          // the mirror's own rows: the ones too far ahead leave the seed for the outbox, the rest go as they are
          for (let i = records.length - 1; i >= 0; i--) if (hlcTooFar(records[i]!.hlc, f.time)) later.unshift(...records.splice(i, 1));
          markHlc = this.clock.restampAt(f.time, [markHlc])[0]!;
        }
        // Persist the intentional backward correction immediately so a failed or lost retry never leaves the ahead clock on disk.
        await this.writeState([this.clock.write({ restamp: true })]);
        continue;
      }
      if (isTerminal(f)) this.halt(f, t.access);
      if (f.kind !== "refused") return "failed";
      this.host.log("warn", `records sync: a family's seed was refused (${f.code})`);
      return "refused";
    }
  }

  /**
   * §5.4: the account's values win; this Mac contributes what the account doesn't have and differs from the defaults;
   * its own values are kept 30 days for "Use this Mac's settings instead". A family may decide otherwise (plan 321).
   * `rejoined`: a family this Mac had joined in an older epoch, now joined fresh: the account's records are only what
   * this epoch sent (G3).
   */
  private async firstJoin(family: string, rejoined = false): Promise<void> {
    this.joining.add(family);
    try {
      await this.joinFamily(family, rejoined);
    } finally {
      this.joining.delete(family);
    }
  }

  private async joinFamily(family: string, rejoined: boolean): Promise<void> {
    const adapters = this.host.registry.family(family);
    const since = rejoined ? Number(this.state.get(K.rejoinAt) ?? 0) || 0 : 0;
    // A7: this Mac's own values kept, with the join's mark, before anything of the account's is applied: a join resumed
    // after a quit midway never takes values the account's had already replaced. The mark names the join, and its values
    // in the snapshot carry it: a resumed join decides from them, never from the store it already changed (G11)
    const mark = this.state.get(K.joining(family));
    const resumed = mark !== undefined;
    const stamp = mark ?? `j${this.host.now()}`;
    const kept = new Set<string>();
    // a family that merges (categories, G8) keeps nothing for a restore: only its join's mark
    const keeps = !adapters.some((a) => a.restore === false);
    if (!resumed && !keeps) await this.writeState([{ k: K.joining(family), v: stamp }]);
    else if (!resumed) {
      const values: SnapValue[] = [];
      for (const adapter of adapters) {
        for await (const v of this.localValues(adapter)) {
          values.push({ kind: adapter.kind, key: v.key, value: v.value, ...(v.holds ? { h: accountKey(v.holds) } : {}), j: stamp });
          kept.add(recKey(adapter.kind, v.key));
        }
      }
      await this.writeState([{ k: K.snapshot, v: JSON.stringify(this.snapshotWith(values)) }, { k: K.joining(family), v: stamp }]);
    }
    const ownOf = (kind: string): Map<string, string> | null => {
      // a join begun before its values were marked (an older build): the store, as then
      if (stamp === "1") return null;
      return new Map((this.snapshot()?.values ?? []).filter((v) => v.j === stamp && v.kind === kind).map((v) => [v.key, v.value]));
    };
    const halt = () => {
      // A9: syncing turned off midway: nothing more is applied or kept, and the join resumes when it's on again
      if (this.halted) throw new Halted();
    };
    const extra: SnapValue[] = [];
    const notAdded: Record<string, number> = {};
    const contributed: SyncChange[] = [];
    const ctx: FirstJoinContext = {
      acct: this.host.acct,
      accountRecords: (kind) => this.mirror(kind, since),
      apply: async (r) => {
        halt();
        const adapter = this.host.registry.get(r.kind);
        if (adapter) await this.applyMirrored(adapter, r);
      },
      contribute: async (kind, key, value, holds) => {
        halt();
        const change = await this.change(kind, key, { value }, { holds });
        if (change) contributed.push(change);
      },
      // what a kind keeps of its own is in the snapshot already (taken before the join); one it has no local values for is added
      keep: (kind, key, value) => {
        if (resumed || !keeps || kept.has(recKey(kind, key))) return;
        kept.add(recKey(kind, key));
        extra.push({ kind, key, value, j: stamp });
      },
      notAdded: (kind, count) => void (notAdded[kind] = (notAdded[kind] ?? 0) + count),
      own: ownOf,
    };
    const custom = adapters.find((a) => a.firstJoin);
    if (custom) await custom.firstJoin!(ctx);
    else {
      for (const adapter of adapters) {
        halt();
        if (adapter.joinKind) {
          await adapter.joinKind(ctx);
          continue;
        }
        const own = new Map<string, LocalValue>();
        const snapped = ownOf(adapter.kind);
        if (snapped) for (const [key, value] of snapped) own.set(key, { key, value, holds: this.snapshotHolds(adapter.kind, key, stamp) });
        else for await (const v of this.localValues(adapter)) own.set(v.key, v);
        const account = new Set<string>();
        for await (const r of this.mirror(adapter.kind, since)) {
          account.add(r.key);
          await ctx.apply(r);
        }
        for (const v of own.values()) {
          if (account.has(v.key) || (adapter.differsFromDefault && !adapter.differsFromDefault(v.key, v.value))) continue;
          await ctx.contribute(adapter.kind, v.key, parseJson(v.value), v.holds);
        }
      }
    }
    halt();
    await this.flush(adapters);
    // the capped collections keep what every other device will once the contributions are there (the code review's A5)
    await this.settle(adapters, contributed.flatMap((c) => c.mirror ?? []));
    halt();
    const snap = this.snapshot();
    const left = { ...snap?.notAdded };
    for (const [kind, n] of Object.entries(notAdded)) left[kind] = (left[kind] ?? 0) + n;
    const values = [...(snap?.values ?? []), ...extra];
    const state: SyncStateWrite[] = [
      { k: K.joined(family), v: "1" },
      { k: K.joining(family), v: null },
      { k: K.deferred(family), v: null },
      ...(rejoined ? [{ k: K.fresh(family), v: "1" }] : []),
      ...(values.length ? [{ k: K.snapshot, v: JSON.stringify({ until: snap?.until ?? this.host.now() + SNAPSHOT_MS, values, ...(Object.keys(left).length ? { notAdded: left } : {}) } satisfies Snapshot) }] : []),
    ];
    await this.commit({ acct: this.host.acct, mirror: contributed.flatMap((c) => c.mirror ?? []), outbox: contributed.flatMap((c) => c.outbox ?? []), state: [...state, this.clock.write()], now: this.host.now() });
    for (const s of state) {
      if (s.v === null) this.state.delete(s.k);
      else this.state.set(s.k, s.v);
    }
    if (contributed.length) this.kick();
  }

  /** the mail account a snapshot value was kept with (an account-scoped value never goes up as account-wide) */
  private snapshotHolds(kind: string, key: string, stamp?: string): MailAccountRef | "" {
    const v = this.snapshot()?.values.find((x) => x.kind === kind && x.key === key && (stamp === undefined || x.j === stamp));
    return (v?.h && accountOfKey(v.h)) || "";
  }

  /**
   * A8, A11: the changes Devices noted while no engine ran, each sent at the time it was made (so a newer record from
   * another device still wins it, and an older one loses), with its value as this Mac has it now: one the mirror already
   * holds sends nothing. A family not joined yet is its first join's to decide; one waiting for a new epoch's mark keeps
   * them until it has joined.
   */
  private async replayUnrecorded(): Promise<void> {
    const edits = readUnrecorded(this.state.get(K.unrecorded));
    const waiting: UnrecordedEdit[] = [];
    const changes: SyncChange[] = [];
    const locals = new Map<KindAdapter, Map<string, LocalValue>>();
    for (const e of edits) {
      if (this.halted) return;
      const adapter = this.host.registry.get(e.kind);
      if (!adapter) continue;
      if (adapter.family && this.state.has(K.deferred(adapter.family))) {
        waiting.push(e);
        continue;
      }
      if (adapter.family && !this.joined(adapter.family)) continue;
      let local = locals.get(adapter);
      if (!local) {
        local = new Map();
        for await (const v of this.localValues(adapter)) local.set(v.key, v);
        locals.set(adapter, local);
      }
      if (this.halted) return;
      const v = local.get(e.key);
      const next = v ? { value: parseJson(v.value) } : e.deleted ? ({ deleted: true } as const) : "value" in e ? { value: e.value } : null;
      if (!next) continue;
      const current = await this.host.store.get(this.host.acct, e.kind, e.key);
      if (this.halted) return;
      const hlc = formatHlc({ wall: Math.max(0, Math.floor(e.at)), counter: 0, installId: this.host.installId });
      if (current && !newerClock(hlc, current.hlc)) continue;
      const change = await this.changeOf(e.kind, e.key, next, v?.holds ? accountKey(v.holds) : undefined, undefined, { hlc });
      const m = change?.mirror?.[0];
      if (!change || !m || (current && current.deleted === m.deleted && current.value === m.value)) continue;
      changes.push(change);
      await this.host.yieldTurn();
    }
    if (this.halted) return;
    await this.commit({ acct: this.host.acct, mirror: changes.flatMap((c) => c.mirror ?? []), outbox: changes.flatMap((c) => c.outbox ?? []), state: [{ k: K.unrecorded, v: waiting.length ? JSON.stringify(waiting) : null }, this.clock.write()], now: this.host.now() });
    if (waiting.length) this.state.set(K.unrecorded, JSON.stringify(waiting));
    else this.state.delete(K.unrecorded);
    if (changes.length) this.kick();
  }

  /**
   * The snapshot with these values added: one still offered keeps its values (this join's own replacing an older join's
   * of the same record); an expired one is never carried on (G13). Offered for 30 days from now.
   */
  private snapshotWith(values: SnapValue[]): Snapshot {
    const snap = this.snapshot();
    const live = snap && snap.until > this.host.now() ? snap : null;
    const byKey = new Map<string, SnapValue>();
    for (const v of [...(live?.values ?? []), ...values]) byKey.set(recKey(v.kind, v.key), v);
    return { until: this.host.now() + SNAPSHOT_MS, values: [...byKey.values()], ...(live?.notAdded ? { notAdded: live.notAdded } : {}) };
  }

  /** a mirrored record applied as a pull would */
  private async applyMirrored(adapter: KindAdapter, r: SyncRecord): Promise<void> {
    if (this.halted) return;
    const applied = await this.applyOne(adapter, { kind: r.kind, key: r.key, value: r.value, deleted: r.deleted, hlc: r.hlc, holds: r.holds, anchors: r.anchors });
    if (this.halted) return;
    if (applied && "threadId" in applied) await this.host.store.bindThread(this.host.acct, r.kind, r.key, applied.threadId ?? null);
    await this.host.yieldTurn();
  }

  /**
   * "Use this Mac's settings instead": the values kept at the first join, put back here and pushed under new clocks, whole
   * (A4, G3). What the account added since that this Mac didn't have (a theme, a snippet, a mute, the words…) is cleared
   * first, here and for the account, so room is made before anything comes back; then every kept value, in the family's
   * order (themes before the choices naming them). A value this Mac can't take now isn't pushed, and the snapshot stays
   * until every one is back, so Restore can be asked again.
   */
  async restoreOwn(): Promise<boolean> {
    await this.load();
    const snap = this.snapshot();
    if (!snap || snap.until <= this.host.now()) return false;
    const held = new Set((await this.host.heldAccounts()).map(accountKey));
    // a family that merges at its join is never put back (G8; a snapshot an earlier build kept may hold its values)
    const restorable = (kind: string) => this.host.registry.family(this.host.registry.get(kind)?.family ?? "").every((a) => a.restore !== false);
    const kept = snap.values.filter((v) => restorable(v.kind));
    const snapKeys = new Set(kept.map((v) => recKey(v.kind, v.key)));
    const families = new Set(kept.flatMap((v) => this.host.registry.get(v.kind)?.family ?? []));
    const adapters = [...families].flatMap((f) => this.host.registry.family(f));
    const changes: SyncChange[] = [];
    let missed = false;
    const restore = async (adapter: KindAdapter, key: string, next: { value: unknown } | { deleted: true }, holds: string, anchors: string[] | null) => {
      const applied = await this.applyOne(adapter, { kind: adapter.kind, key, value: "deleted" in next ? "null" : JSON.stringify(next.value), deleted: "deleted" in next, hlc: this.clock.now(), holds, anchors });
      if (!applied) {
        missed = true;
        return;
      }
      const change = await this.changeOf(adapter.kind, key, next, holds, undefined, { replace: true });
      if (change) changes.push(change);
      await this.host.yieldTurn();
    };
    for (const adapter of adapters) {
      if (!adapter.cleared) continue;
      const added = new Map<string, SyncRecord | null>();
      for await (const r of this.mirror(adapter.kind)) {
        if (snapKeys.has(recKey(r.kind, r.key)) || r.deleted || (r.holds && !held.has(r.holds)) || adapter.isClear?.(parseJson(r.value))) continue;
        added.set(r.key, r);
      }
      for await (const v of this.localValues(adapter)) if (!snapKeys.has(recKey(adapter.kind, v.key)) && !added.has(v.key)) added.set(v.key, null);
      for (const [key, r] of added) {
        const cleared = await adapter.cleared(key);
        if (cleared) await restore(adapter, key, cleared, r?.holds ?? "", r?.anchors ?? null);
      }
    }
    const rank = (kind: string) => {
      const adapter = this.host.registry.get(kind);
      return [adapter?.order ?? 0, adapters.indexOf(adapter!)] as const;
    };
    const values = [...kept].sort((a, b) => rank(a.kind)[0] - rank(b.kind)[0] || rank(a.kind)[1] - rank(b.kind)[1]);
    for (const v of values) {
      const adapter = this.host.registry.get(v.kind);
      if (!adapter) continue;
      const current = await this.host.store.get(this.host.acct, v.kind, v.key);
      // the mail account it was kept with (G13): an account-scoped value never goes back up as account-wide
      await restore(adapter, v.key, { value: parseJson(v.value) }, v.h ?? current?.holds ?? "", current?.anchors ?? null);
    }
    await this.flush(adapters);
    if (this.halted) return false;
    await this.settle(adapters, changes.flatMap((c) => c.mirror ?? []));
    if (this.halted) return false;
    await this.commit({ acct: this.host.acct, mirror: changes.flatMap((c) => c.mirror ?? []), outbox: changes.flatMap((c) => c.outbox ?? []), state: [...(missed ? [] : [{ k: K.snapshot, v: null }]), this.clock.write()], now: this.host.now() });
    if (!missed) this.state.delete(K.snapshot);
    this.kick();
    return true;
  }

  /** §5.4: thread records and the other ungated kinds this Mac holds go up once, in background slices, never over a newer one */
  private async uploadUngated(): Promise<void> {
    for (const adapter of this.host.registry.ungated()) {
      if (adapter.past) {
        if (!this.halted && !this.pastDone.has(adapter.kind)) await this.uploadPast(adapter, adapter.past);
        continue;
      }
      if (this.halted || !adapter.localValues || this.state.get(K.uploaded(adapter.kind)) === "1") continue;
      // a restart midway resumes after the last page it committed (G7: 200,000 filed threads aren't walked again)
      let after: string | null = this.state.get(K.uploadAfter(adapter.kind)) ?? null;
      for (;;) {
        const page = await adapter.localValues(after, PAGE);
        if (!page.length || this.halted) break;
        const have = new Set((await this.host.store.getMany(this.host.acct, page.map((v) => ({ kind: adapter.kind, key: v.key })))).map((r) => r.key));
        const changes: SyncChange[] = [];
        for (const v of page) {
          if (have.has(v.key)) continue;
          const change = await this.change(adapter.kind, v.key, { value: parseJson(v.value) }, { holds: v.holds, anchors: v.anchors ?? null });
          // bound to its thread, as a command's own record is: never taken for one waiting for its mail (and pruned)
          if (change) changes.push(v.threadId === undefined ? change : { ...change, mirror: (change.mirror ?? []).map((m) => ({ ...m, threadId: v.threadId })) });
        }
        after = page.at(-1)!.key;
        if (this.halted) return;
        const mark = { k: K.uploadAfter(adapter.kind), v: after };
        if (changes.length) {
          await this.commit({ acct: this.host.acct, mirror: changes.flatMap((c) => c.mirror ?? []), outbox: changes.flatMap((c) => c.outbox ?? []), state: [this.clock.write(), mark], now: this.host.now() });
          this.state.set(mark.k, mark.v);
        } else await this.writeState([mark]);
        await this.host.yieldTurn();
      }
      if (!this.halted) await this.writeState([{ k: K.uploaded(adapter.kind), v: "1" }, { k: K.uploadAfter(adapter.kind), v: null }]);
      this.kick();
    }
  }

  /**
   * Plan 420: an ungated kind's past decisions go up, each at the time it was made (a historical clock, as an edit made while
   * no engine ran: so a newer act on any device wins it, whichever is pushed first, and its expiry runs from then). Once a
   * run, from where the last pass began (what was decided while no engine ran is in it), resumed after a restart. A record
   * goes where the account lacks its key, or holds it at an older clock saying something else; one whose row changed since
   * its page was read goes nowhere, and the mirror's newest clock keeps a command's newer record. Pages of the adapter's own,
   * a turn between them; one already expired never goes.
   *
   * Astra's review: a pass resumed after a stop reads again from where it began once it ends (4: what was decided meanwhile
   * sorts before its cursor), and a decision's moment, kept on this device's clock, goes up on the server's time (7: as a
   * live change's clock is), by the offset learned from the pull just made. Astra's re-check, 5: when a pass began is kept on
   * the server's time too, and read on this device's clock as it is now, so a clock corrected since never hides what was
   * decided after it.
   */
  private async uploadPast(adapter: KindAdapter, past: PastRecords): Promise<void> {
    const key = K.past(adapter.kind);
    const had = parseJson(this.state.get(key) ?? "null") as PastRun | null;
    let run = had?.run;
    let resumed = !!run;
    if (!run) {
      run = { from: typeof had?.done === "number" ? had.done : 0, started: this.serverNow(), after: null };
      await this.writeState([{ k: key, v: JSON.stringify({ ...had, run } satisfies PastRun) }]);
    }
    for (;;) {
      if (this.halted) return;
      // a decision's moment is on this device's clock: the pass's start read on it as it is now
      const { values, next } = await past.page(run.after, PAST_PAGE, run.from ? Math.max(0, run.from - this.host.time.offset) : 0);
      const have = new Map((values.length ? await this.host.store.getMany(this.host.acct, values.map((v) => ({ kind: adapter.kind, key: v.key }))) : []).map((r) => [r.key, r]));
      const now = this.serverNow();
      const sending: { v: (typeof values)[number]; hlc: string }[] = [];
      for (const v of values) {
        const wall = Math.max(0, Math.floor(v.at + this.host.time.offset));
        const ttl = extras(adapter, v.value).x;
        if (ttl && wall + ttl <= now) continue;
        const hlc = formatHlc({ wall, counter: 0, installId: this.host.installId });
        const current = have.get(v.key);
        if (current && (!newerClock(hlc, current.hlc) || (!current.deleted && past.state(parseJson(current.value)) === v.state))) continue;
        sending.push({ v, hlc });
      }
      const still = new Set(sending.length ? await past.unchanged(sending.map((x) => x.v)) : []);
      const changes: SyncChange[] = [];
      for (const { v, hlc } of sending) {
        if (!still.has(v)) continue;
        const change = await this.changeOf(adapter.kind, v.key, { value: parseJson(v.value) }, v.holds ? accountKey(v.holds) : "", v.anchors ?? null, { hlc });
        if (change) changes.push(v.threadId === undefined ? change : { ...change, mirror: (change.mirror ?? []).map((m) => ({ ...m, threadId: v.threadId })) });
      }
      // stopped while the page was read: its records weren't made, so the cursor stays before it
      if (this.halted) return;
      const started: number = run.started;
      // a resumed pass that ended: once more from where it began, so what was decided while it was stopped goes too
      const again = next === null && resumed;
      run = again ? { from: started, started: this.serverNow(), after: null } : { ...run, after: next };
      const mark = { k: key, v: JSON.stringify((next === null && !again ? { done: started } : { ...had, run }) satisfies PastRun) };
      if (changes.length) {
        await this.commit({ acct: this.host.acct, mirror: changes.flatMap((c) => c.mirror ?? []), outbox: changes.flatMap((c) => c.outbox ?? []), state: [this.clock.write(), mark], now: this.host.now() });
        this.state.set(mark.k, mark.v);
        this.kick();
      } else await this.writeState([mark]);
      if (next === null && !again) break;
      if (again) resumed = false;
      await this.host.yieldTurn();
    }
    this.pastDone.add(adapter.kind);
  }

  /**
   * §4.4: after a new epoch, every record this Mac holds that the server lacks or holds older goes up again, at its own
   * clock (the server keeps the newer). What the server sent was noted during the pull; without that note (a restart in
   * between) everything goes, and the server drops what it holds newer. The device that started the epoch seeded its
   * families already, so only its ungated kinds; a family first-joined fresh contributed what it had through its join.
   */
  private async reconcile(): Promise<void> {
    const scope = this.state.get(K.reconcile);
    const seen = this.seen;
    const held = new Set((await this.host.heldAccounts()).map(accountKey));
    const families = [...this.host.registry.families().keys()];
    const kinds = this.host.registry.kinds().filter((k) => {
      if (k === SEED_KIND) return false;
      const family = this.host.registry.get(k)?.family ?? null;
      return family === null || (scope === "all" && !this.state.has(K.fresh(family)));
    });
    for (const kind of kinds) {
      const adapter = this.host.registry.get(kind) ?? null;
      let batch: SyncRecord[] = [];
      const now = this.serverNow();
      const rows = this.mirror(kind);
      for await (const r of adapter?.reconcileRows?.(rows, now) ?? rows) {
        if (r.holds && !held.has(r.holds)) continue;
        // plan 420 (revision 8): one past its lifetime never goes up again (its expiry runs from its clock)
        if (expired(adapter, r, now)) continue;
        const server = seen?.get(recKey(r.kind, r.key));
        if (server !== undefined && !newerClock(r.hlc, server)) continue;
        batch.push(r);
        if (batch.length >= PAGE) {
          await this.requeue(adapter, batch);
          batch = [];
        }
      }
      if (batch.length) await this.requeue(adapter, batch);
    }
    this.seen = null;
    await this.writeState([{ k: K.reconcile, v: null }, { k: K.rejoinAt, v: null }, ...families.map((f) => ({ k: K.fresh(f), v: null }))]);
    this.kick();
  }

  /** mirror rows queued again, only while the mirror still holds what was read (a change made meanwhile queued its own, A9) */
  private async requeue(adapter: KindAdapter | null, rows: SyncRecord[]): Promise<void> {
    if (this.halted) return;
    const now = await this.mirrored(rows);
    if (this.halted) return;
    const still = rows.filter((r) => now.get(recKey(r.kind, r.key))?.hlc === r.hlc);
    if (!still.length) return;
    await this.host.store.outbox.enqueue(this.host.acct, still.map((r) => ({ kind: r.kind, key: r.key, hlc: r.hlc, payload: payloadOf(adapter, { value: r.deleted ? null : r.value, deleted: r.deleted, holds: r.holds, anchors: r.anchors }) })), this.host.now());
  }

  /**
   * Pairing into a new epoch with what this Mac kept from the last (§4.4): every cursor and mark starts over, the
   * families it had joined wait for the epoch's seeded marks (A7, G3), and after the full pull what the server lacks
   * goes up again.
   */
  async rejoin(): Promise<void> {
    await this.load();
    if (this.halted) return;
    const families = [...this.host.registry.families().keys()].filter((f) => this.joined(f));
    // G9: the families' pushes still queued from the last epoch never go up under this one before its mark says how it
    // joins: seeded from a mirror, the reconcile sends what the mirror holds newer; seeded fresh, the join sends its own
    const gated = new Set(this.host.registry.kinds().filter((k) => this.host.registry.get(k)?.family));
    const count = await this.host.store.outbox.count(this.host.acct);
    if (this.halted) return;
    const queued = await this.host.store.outbox.next(this.host.acct, Math.max(1, count));
    if (this.halted) return;
    const drop = queued.filter((e) => gated.has(e.kind)).map((e) => ({ kind: e.kind, key: e.key, version: e.version }));
    if (drop.length) await this.host.store.outbox.ack(this.host.acct, drop);
    if (this.halted) return;
    await this.writeState([...this.epochResets(), { k: K.reconcile, v: "all" }, { k: K.rejoinAt, v: String(this.host.now()) }, ...families.map((f) => ({ k: K.deferred(f), v: "1" }))]);
    this.seen = new Map();
  }

  /**
   * Starting an epoch (Start over, a lost-or-stolen removal; §5.4), kept before this Mac moves to it: each family to
   * seed again in one atomic push, from this Mac's mirror where it had joined or its own values (fresh), then its ungated
   * records. `seed` false (syncing is off here): nothing is uploaded, and each family is a first join when it's turned on
   * (G12). The upload itself runs with the engine (`resumeEpoch`), until every family is acknowledged (A1).
   */
  async beginEpoch(epoch: number, seed: boolean): Promise<void> {
    await this.load();
    if (this.halted) return;
    if (this.epochStart()?.epoch === epoch) return;
    const families = [...this.host.registry.families().keys()];
    const start: EpochStart = { epoch, seeds: seed ? Object.fromEntries(families.map((f) => [f, this.joined(f) ? "mirror" : "local"])) : {} };
    await this.writeState([
      ...this.epochResets(),
      { k: K.rejoinAt, v: null },
      ...(seed ? [] : families.map((f) => ({ k: K.joined(f), v: null }))),
      { k: K.reconcile, v: "ungated" },
      { k: K.epochStart, v: JSON.stringify(start) },
    ]);
  }

  /**
   * The families an epoch this Mac started still has to seed, one acknowledged at a time; false: one failed (tried again
   * on the next pull). One the server won't take as it is (plan 575) stays to be seeded as it was to be (from the mirror,
   * its deletions with it), tried once a run: the others go, and every pull goes on.
   */
  private async resumeEpoch(): Promise<boolean> {
    const start = this.epochStart();
    if (!start) return true;
    for (const [family, source] of Object.entries(start.seeds)) {
      if (this.halted) return false;
      if (this.refusedSeeds.has(family)) continue;
      const result = await this.seed(family, source);
      if (result === "failed" || this.halted) return false;
      if (result === "refused" || result === "tooLarge") {
        this.refusedSeeds.add(family);
        continue;
      }
      delete start.seeds[family];
      // another device seeded it first (one added before this upload finished): this Mac joins it instead
      await this.writeState([{ k: K.epochStart, v: JSON.stringify(start) }, ...(result === "taken" ? [{ k: K.joined(family), v: null }] : [])]);
    }
    if (!Object.keys(start.seeds).length) await this.writeState([{ k: K.epochStart, v: null }]);
    return true;
  }

  /** families of an epoch started here still to be uploaded (those the server refused this run aside) */
  private uploading(): boolean {
    const start = this.epochStart();
    if (!start) return false;
    const left = Object.keys(start.seeds);
    return !left.length || left.some((f) => !this.refusedSeeds.has(f));
  }

  private epochStart(): EpochStart | null {
    const v = parseJson(this.state.get(K.epochStart) ?? "null") as Partial<EpochStart> | null;
    if (!v || typeof v.epoch !== "number" || !isObject(v.seeds)) return null;
    const seeds: EpochStart["seeds"] = {};
    for (const [family, source] of Object.entries(v.seeds)) if (source === "local" || source === "mirror") seeds[family] = source;
    return { epoch: v.epoch, seeds };
  }

  /** the state of the last epoch that goes: cursors, kinds pulled, seeded marks, joins under way */
  private epochResets(): SyncStateWrite[] {
    return [...[...this.state.keys()].filter((k) => EPOCH_STATE.test(k)).map((k) => ({ k, v: null })), { k: K.kinds, v: null }, { k: K.epochStart, v: null }];
  }

  // ───────────────────────────── push ─────────────────────────────

  private kick(delay = PUSH_DEBOUNCE_MS): void {
    if (this.halted) return;
    if (this.pushing) {
      this.pushAgainIn = Math.min(this.pushAgainIn ?? delay, delay);
      return;
    }
    // A decision shortens an ordinary batch. Never delay an earlier push or cut into retry backoff.
    const until = this.host.now() + delay;
    if (this.pushTimer && (this.pushTimer.batchUntil === null || this.pushTimer.batchUntil <= until)) return;
    this.schedulePush(delay, until);
  }

  private retry(ms: number): void {
    if (this.halted || this.pushTimer?.batchUntil === null) return;
    this.schedulePush(Math.max(PUSH_DEBOUNCE_MS, ms), null);
  }

  private schedulePush(delay: number, batchUntil: number | null): void {
    if (this.pushTimer) clearTimeout(this.pushTimer.handle);
    const handle = setTimeout(() => {
      this.pushTimer = null;
      void this.push();
    }, delay);
    this.pushTimer = { handle, batchUntil };
  }

  /** A network change ends transport backoff. A limit the server gave still stands. */
  async reconnected(): Promise<void> {
    if (this.halted || this.busyUntil > this.serverNow()) return;
    if (this.pushTimer) clearTimeout(this.pushTimer.handle);
    this.pushTimer = null;
    this.retryMs = PUSH_RETRY_MS;
    await this.push();
  }

  /** Sends the outbox until it's empty (one push at a time). Never throws. */
  async push(): Promise<void> {
    if (this.halted) return;
    if (this.pushing) {
      this.pushAgainIn ??= PUSH_DEBOUNCE_MS;
      return;
    }
    this.pushing = true;
    try {
      await this.load();
      await this.drain();
    } catch (error) {
      if (!this.halted) {
        this.host.log("warn", "records sync: a push failed", error instanceof Error ? error.name : error);
        this.retry(this.backoff());
      }
    } finally {
      this.pushing = false;
      if (this.pushAgainIn !== null && !this.halted) {
        this.kick(this.pushAgainIn);
        this.pushAgainIn = null;
      }
    }
  }

  private backoff(): number {
    const ms = this.retryMs;
    this.retryMs = Math.min(PUSH_RETRY_MAX_MS, this.retryMs * 2);
    return ms;
  }

  /** plan 420 (Astra's review, 7): the server's time less this device's, as the last answer put it */
  get offset(): number {
    return this.host.time.offset;
  }

  /** the server's time now, as the last answer put it (its `until`s are on its clock, G4; plan 321's hour runs on it) */
  serverNow(): number {
    return this.host.now() + this.host.time.offset;
  }

  private async drain(): Promise<void> {
    let restamps = 0;
    /** records per push: halved while the server refuses a batch, until the one it can't take is alone (G13) */
    let cap = PUSH_MAX_RECORDS;
    for (;;) {
      if (this.halted) return;
      // plan 475 stage 5: what's held stays queued, read past (it's tried again on the next start or change)
      let entries = (await this.host.store.outbox.next(this.host.acct, cap + this.held.size)).filter((e) => !this.held.has(recKey(e.kind, e.key))).slice(0, cap);
      if (!entries.length) {
        this.retryMs = PUSH_RETRY_MS;
        return;
      }
      const t = await this.host.transport();
      if (!t || this.halted) return;
      for (;;) {
        const { wire, sent, dropped, tooLarge } = await this.sealEntries(entries);
        if (this.halted) return;
        if (dropped.length) {
          this.host.log("warn", "records sync: records too large or unreadable to push were dropped");
          await this.host.store.outbox.ack(this.host.acct, dropped);
        }
        if (this.halted) return;
        if (tooLarge.length) await this.hold(tooLarge, "too_large");
        if (!wire.length) break;
        const finish = [];
        for (const kind of new Set(sent.map((e) => e.kind))) {
          const adapter = this.host.registry.get(kind);
          if (adapter?.publishing) finish.push(await adapter.publishing(sent.filter((e) => e.kind === kind)));
        }
        // A queued revision may have folded into its successor while the batch was being sealed.
        if (finish.length && (await this.currentEntries(sent)).length !== sent.length) {
          for (const done of finish) await done(null);
          break;
        }
        if (this.halted) return;
        const res = await t.call("records/push", { epoch: this.host.epoch, records: wire }, recordsPushResponse, { sign: { keys: this.host.keys, epoch: this.host.epoch, route: "records/push" }, signal: this.abort.signal });
        if (res.ok) {
          for (const done of finish) await done(res.value.seq);
          if (this.halted) return;
          await this.host.store.outbox.ack(this.host.acct, sent.map((e) => ({ kind: e.kind, key: e.key, version: e.version })));
          this.noteSeq(res.value.seq, writtenOf(res.value));
          this.retryMs = PUSH_RETRY_MS;
          restamps = 0;
          cap = Math.min(PUSH_MAX_RECORDS, cap * 2);
          break;
        }
        const f = res.failure;
        if (f.kind === "clock" || f.kind === "refused") for (const done of finish) await done(null);
        if (this.halted) return;
        if (f.kind === "clock" && restamps++ < RESTAMPS_MAX) {
          // §5.2: restamped at the server's time, in order, with the mirror's copies and the clock; sent again at once. Plan
          // 420 (Astra's review, 7): only the ones too far ahead, when the server's check names some; the others keep their
          // own clocks (a past decision's, and its expiry from then)
          const far = sent.filter((e) => hlcTooFar(e.hlc, f.time));
          const restamped = await this.clock.restamp(this.host.store, this.host.acct, far.length ? far : sent, f.time);
          const fresh = new Map(restamped.map((e) => [`${recKey(e.kind, e.key)}\u0000${e.version}`, e]));
          entries = sent.map((e) => fresh.get(`${recKey(e.kind, e.key)}\u0000${e.version}`) ?? e);
          continue;
        }
        if (isTerminal(f)) {
          if (this.halt(f, t.access)) return;
          for (const done of finish) await done(null);
          this.busyUntil = 0;
          this.retry(this.backoff());
          return;
        }
        if (f.kind === "refused") {
          // plan 475 stage 5: the calendar's room is full: everything this push carried is held, none of it dropped
          if (f.code === "calendar_full" && sent.every((e) => this.holds(e.kind))) {
            await this.hold(sent, f.code);
            break;
          }
          if (sent.length > 1) {
            cap = Math.max(1, Math.floor(sent.length / 2));
            break;
          }
          if (this.holds(sent[0]!.kind)) {
            await this.hold(sent, f.code);
            break;
          }
          // the server will never take this one as it is (malformed, too large): dropped rather than retried forever
          this.host.log("warn", `records sync: a record was refused (${f.code}) and dropped`);
          if (this.halted) return;
          await this.host.store.outbox.ack(this.host.acct, sent.map((e) => ({ kind: e.kind, key: e.key, version: e.version })));
          break;
        }
        this.busyUntil = f.kind === "busy" ? f.until ?? 0 : 0;
        this.retry(this.busyUntil ? this.busyUntil - this.serverNow() : this.backoff());
        return;
      }
    }
  }

  /** queued rows sealed into wire records, as many as one push carries */
  private async sealEntries(entries: SyncOutboxEntry[]): Promise<{ wire: WireRecord[]; sent: SyncOutboxEntry[]; dropped: { kind: string; key: string; version: number }[]; tooLarge: SyncOutboxEntry[] }> {
    const wire: WireRecord[] = [];
    const sent: SyncOutboxEntry[] = [];
    const dropped: { kind: string; key: string; version: number }[] = [];
    const tooLarge: SyncOutboxEntry[] = [];
    let bytes = ENVELOPE_BYTES;
    for (const e of entries) {
      const payload = parsePayload(e.payload);
      const w = payload ? await this.seal(e.kind, e.key, e.hlc, payload) : null;
      if (!w) {
        // plan 475 stage 5: a kind that holds what can't go keeps it queued and says so
        if (payload && this.holds(e.kind)) tooLarge.push(e);
        else dropped.push({ kind: e.kind, key: e.key, version: e.version });
        continue;
      }
      const size = JSON.stringify(w).length;
      if (bytes + size > PUSH_MAX_BYTES && wire.length) break;
      bytes += size;
      wire.push(w);
      sent.push(e);
    }
    return { wire, sent, dropped, tooLarge };
  }

  /** one record sealed for the wire; null when it's too large to sync (§3.3: the place it's edited says so) or names no mail account */
  private async seal(kind: string, key: string, hlc: string, p: Payload): Promise<WireRecord | null> {
    const holds = this.token(p.h);
    if (holds === null) return null;
    const id = recordId(this.host.keys.kIndex, kind, key);
    const sealed: Sealed = { k: key, d: p.d, v: p.d ? null : parseJson(p.v ?? "null"), ...(p.a?.length ? { a: p.a } : {}) };
    let ct: Uint8Array;
    try {
      ct = await sealRecord(this.host.keys.kSeal, { kind, id, epoch: this.host.epoch, hlc, holds }, enc.encode(JSON.stringify(sealed)));
    } catch (error) {
      if (error instanceof SealTooLarge) return null;
      throw error;
    }
    const wall = parseHlc(hlc)?.wall;
    return { id: b64(id), kind, holds, hlc, ct: b64(ct), ...(p.x && wall !== undefined ? { expires: wall + p.x } : {}), ...(p.t ? { thread: p.t } : {}) };
  }

  // ───────────────────────────── helpers ─────────────────────────────

  private snapshot(): Snapshot | null {
    const snap = parseJson(this.state.get(K.snapshot) ?? "null") as Snapshot | null;
    return snap && typeof snap.until === "number" && Array.isArray(snap.values) ? snap : null;
  }

  private async writeState(writes: SyncStateWrite[]): Promise<void> {
    if (this.halted || !writes.length) return;
    await this.host.store.state.set(this.host.acct, writes);
    for (const w of writes) {
      if (w.v === null) this.state.delete(w.k);
      else this.state.set(w.k, w.v);
    }
  }

  /** a kind's mirror in stable key order; `since`: only rows written from then on (this epoch's, after a rejoin) */
  private async *mirror(kind: string, since = 0): AsyncGenerator<SyncRecord> {
    let after: string | null = null;
    for (;;) {
      const page = await this.host.store.listByKind(this.host.acct, kind, after, PAGE);
      for (const r of page) if (r.updatedAt >= since) yield r;
      if (page.length < PAGE) return;
      after = page.at(-1)!.key;
      await this.host.yieldTurn();
    }
  }

  private async *localValues(adapter: KindAdapter): AsyncGenerator<LocalValue> {
    if (!adapter.localValues) return;
    let after: string | null = null;
    for (;;) {
      const page = await adapter.localValues(after, PAGE);
      for (const v of page) yield v;
      if (page.length < PAGE) return;
      after = page.at(-1)!.key;
      await this.host.yieldTurn();
    }
  }

  /** items in slices sized to the slicer's budget, yielding between them (plan 112); a stop midway throws `Halted` (A2) */
  private async sliced<T>(items: readonly T[], run: (chunk: T[]) => Promise<void>): Promise<void> {
    const sizer = new SliceSizer(this.host.budget ?? BULK_SLICE);
    for (let i = 0; i < items.length; ) {
      if (this.halted) throw new Halted();
      const chunk = items.slice(i, i + sizer.size);
      const started = performance.now();
      await run(chunk);
      sizer.record(chunk.length, performance.now() - started);
      i += chunk.length;
      if (i < items.length) await this.host.yieldTurn();
    }
  }
}

/** a record as the mirror keeps it */
const mirrorWrite = (r: SyncMirrorWrite): SyncMirrorWrite => ({ kind: r.kind, key: r.key, hlc: r.hlc, deleted: r.deleted, value: r.value, holds: r.holds, ...(r.anchors ? { anchors: r.anchors } : {}) });

function payloadOf(adapter: KindAdapter | null, r: { value: string | null; deleted: boolean; holds: string; anchors: string[] | null | undefined }): string {
  const p: Payload = { v: r.deleted ? null : r.value, d: r.deleted, h: r.holds, ...(r.anchors?.length ? { a: r.anchors } : {}), ...extras(adapter, r.deleted ? null : r.value) };
  return JSON.stringify(p);
}

function extras(adapter: KindAdapter | null, value: string | null): Pick<Payload, "t" | "x"> {
  const ttl = (adapter?.ttlFor && value !== null ? adapter.ttlFor(parseJson(value)) : undefined) ?? adapter?.ttlMs;
  return { ...(adapter?.thread ? { t: adapter.thread } : {}), ...(ttl ? { x: ttl } : {}) };
}

/** a record past its lifetime (`ttlMs` or `ttlFor`, from its clock), at `now` (the server's) */
function expired(adapter: KindAdapter | null, r: Pick<SyncRecord, "hlc" | "deleted" | "value">, now: number): boolean {
  const ttl = extras(adapter, r.deleted ? null : r.value).x;
  const wall = ttl ? parseHlc(r.hlc)?.wall : undefined;
  return ttl !== undefined && wall !== undefined && wall + ttl <= now;
}

function parsePayload(text: string): Payload | null {
  const p = parseJson(text) as Partial<Payload> | null;
  if (!p || typeof p.d !== "boolean" || typeof p.h !== "string" || (p.v !== null && typeof p.v !== "string")) return null;
  return { v: p.v ?? null, d: p.d, h: p.h, a: Array.isArray(p.a) ? p.a : null, ...(p.t === 1 || p.t === 2 ? { t: p.t } : {}), ...(typeof p.x === "number" && p.x > 0 ? { x: p.x } : {}) };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
