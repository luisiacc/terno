import {
  fromBase64Url,
  hlcTooFar,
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
import { addressToken, holdsToken, openRecord, recordId, sealRecord, SealTooLarge, type ShareKeys } from "@terno/sync";
import { BULK_SLICE, SliceSizer, type SliceBudget } from "../slicer";
import { CLOCK_KEY, readClock, SyncClock } from "./clock";
import { accountKey, accountOfKey, DEVICE_KIND, InvalidRecord, SEED_KIND, type ApplyResult, type FirstJoinContext, type KindAdapter, type KindRegistry, type LocalValue, type MailAccountRef, type RemoteChange } from "./kinds";
import type { ShareFailure, ShareResult, ShareTransport, TimeSync } from "./transport";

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
  /** the family's seeded mark in this epoch: its clock and whether it was seeded fresh */
  seedMark: (family: string) => `seedmark:${family}`,
  uploaded: (kind: string) => `uploaded:${kind}`,
  snapshot: "snapshot",
  /** after a new epoch: "all" (a device that paired into it) or "ungated" (the device that started it, which seeded its families) */
  reconcile: "reconcile",
  /** when this Mac paired into the epoch (its mirror rows from then on are the epoch's) */
  rejoinAt: "rejoinAt",
  /** an epoch this Mac started: the families it still has to seed, and from where */
  epochStart: "epochStart",
} as const;

/** the state cleared when this Mac moves to another epoch (cursors, marks and joins of the last) */
const EPOCH_STATE = /^(cursor|lcur|seedmark|deferred|fresh|joining):|^dcur:$/;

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
type SnapValue = { kind: string; key: string; value: string; /** the mail account (`accountKey`) */ h?: string };
type Snapshot = { until: number; values: SnapValue[]; notAdded?: Record<string, number> };
type EpochStart = { epoch: number; seeds: Record<string, "local" | "mirror"> };
export type SeedResult = "seeded" | "taken" | "failed" | "tooLarge";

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
  /** the mail accounts this Mac holds (their `holds` and address tokens) */
  heldAccounts(): Promise<MailAccountRef[]>;
  /** a refusal the engine can't get past (another epoch, removed, Pro ended, signed out, sharing deleted): it has stopped */
  stopped(failure: ShareFailure): void;
  /** plan 321: the forward homes of this Mac's addresses, from each pull */
  homes?(homes: HomeView[]): void;
  /** a `device` record arrived (the opener's "Added") */
  deviceSeen?(installId: string, value: string): void;
  /** a pull and what follows it (a first join) finished: what Devices shows may have changed */
  pulled?(): void;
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

export class RecordsEngine {
  private readonly clock: SyncClock;
  private state = new Map<string, string>();
  private loaded = false;
  private halted = false;
  private readonly abort = new AbortController();
  /** the newest `seq` this Mac has pulled through (-1: none yet this run) */
  private pulledSeq = -1;
  private lastPullAt = 0;
  private pulling: Promise<void> | null = null;
  private pullAgain = false;
  private pushing = false;
  private pushAgain = false;
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  private retryMs = PUSH_RETRY_MS;
  /** the records being applied now: a change asked for one of them is none (remote mode) */
  private readonly applying = new Set<string>();
  /** after a new epoch: what the server sent, by record, so only what it lacks or holds older is pushed again */
  private seen: Map<string, string> | null = null;
  private lastHomes: HomeView[] = [];
  /** the family whose first join runs now (its contributions are this Mac's changes) */
  private readonly joining = new Set<string>();
  /** `holds` tokens of this epoch by `accountKey` (HMACs once per account, not per record) */
  private readonly tokens = new Map<string, string>();

  constructor(private readonly host: EngineHost) {
    this.clock = new SyncClock(host.installId, null, host.time, host.now);
  }

  // ───────────────────────────── lifecycle ─────────────────────────────

  /** Reads the account's state (the clock, cursors, families); no request. */
  async load(): Promise<void> {
    if (this.loaded) return;
    this.state = await this.host.store.state.all(this.host.acct);
    const last = readClock(this.state.get(CLOCK_KEY));
    if (last) this.clock.observe(last);
    this.loaded = true;
  }

  /** Running: a pull (start: an epoch this Mac started finishes its upload first), and whatever the outbox holds is pushed. */
  async start(): Promise<void> {
    await this.load();
    if (this.halted) return;
    if ((await this.host.store.outbox.count(this.host.acct)) > 0) this.kick();
    void this.pull();
  }

  /** the pull running now, if any (Devices waits for an epoch's first upload) */
  settled(): Promise<void> {
    return this.pulling ?? Promise.resolve();
  }

  /** Stops for good: no timer, no request (a new epoch or a sign-out makes a new engine). */
  stop(): void {
    this.halted = true;
    this.abort.abort();
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pushTimer = null;
  }

  get stopped(): boolean {
    return this.halted;
  }

  /** the Terno account (plan 321's thread records read the mirror by it) */
  get acct(): string {
    return this.host.acct;
  }

  private halt(failure: ShareFailure): void {
    if (this.halted) return;
    this.stop();
    this.host.stopped(failure);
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
      this.lastHomes = [...this.lastHomes.filter((h) => h.token !== home.token), home];
      this.host.homes?.(this.lastHomes);
    } else if (isTerminal(res.failure)) this.halt(res.failure);
    return res;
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
   * `changed()`. Null while a record is being applied from another device (remote mode) or once stopped. An edit is
   * written onto the mirror's raw value, so a field a newer release added survives (§5.1).
   */
  async change(kind: string, key: string, next: { value: unknown } | { deleted: true }, o: { holds?: MailAccountRef | ""; anchors?: string[] | null } = {}): Promise<SyncChange | null> {
    return this.changeOf(kind, key, next, o.holds === undefined ? undefined : o.holds ? accountKey(o.holds) : "", o.anchors);
  }

  /** `change`, the mail account named by its `accountKey` (undefined: the mirror's) */
  private async changeOf(kind: string, key: string, next: { value: unknown } | { deleted: true }, holds: string | undefined, anchorsAsked?: string[] | null): Promise<SyncChange | null> {
    if (this.halted || this.applying.has(recKey(kind, key))) return null;
    const adapter = this.host.registry.get(kind);
    if (!adapter) throw new Error(`${kind} isn't a registered record kind`);
    await this.load();
    // a family not seeded or joined here yet: this Mac's value is its own until the first join decides (plan 348 §3)
    if (adapter.family && !this.joined(adapter.family) && !this.joining.has(adapter.family)) return null;
    const current = await this.host.store.get(this.host.acct, kind, key);
    // the change outranks the mirror's row it's written over, whatever clock that row came with (A9)
    if (current) this.clock.observe(current.hlc);
    const deleted = "deleted" in next;
    let value = "null";
    if (!deleted) {
      let merged = next.value;
      if (current && !current.deleted && isObject(merged)) {
        const raw = parseJson(current.value);
        if (isObject(raw)) merged = { ...raw, ...merged };
      }
      value = JSON.stringify(merged);
    }
    const h = holds ?? current?.holds ?? "";
    const anchors = anchorsAsked !== undefined ? anchorsAsked : (current?.anchors ?? null);
    const hlc = this.clock.now();
    return {
      acct: this.host.acct,
      mirror: [{ kind, key, hlc, deleted, value, holds: h, ...(anchors ? { anchors } : {}) }],
      outbox: [{ kind, key, hlc, payload: payloadOf(adapter, { value: deleted ? null : value, deleted, holds: h, anchors }) }],
      state: [this.clock.write()],
      now: this.host.now(),
    };
  }

  /** the mirror's record of a value (plan 348: what a local edit keeps of addresses this Mac doesn't hold) */
  current(kind: string, key: string): Promise<SyncRecord | null> {
    return this.host.store.get(this.host.acct, kind, key);
  }

  /** A change to a kind with no table of its own (`device`): the mirror and the outbox in one transaction, then pushed. */
  async writeLocal(kind: string, key: string, next: { value: unknown } | { deleted: true }, o: { holds?: MailAccountRef | ""; anchors?: string[] | null } = {}): Promise<void> {
    const change = await this.change(kind, key, next, o);
    if (!change) return;
    await this.commit(change);
    this.kick();
  }

  /** queued only, never pushed by this engine (a Mac whose syncing can't run now: the next engine sends it) */
  async queueLocal(kind: string, key: string, next: { value: unknown } | { deleted: true }): Promise<void> {
    const change = await this.change(kind, key, next);
    if (change) await this.commit(change);
  }

  /** A store command wrote a change's outbox row: it's pushed shortly. */
  changed(): void {
    this.kick();
  }

  /**
   * The engine's own write of local records (a first join's, a restore's, an upload's): the mirror and the outbox in one
   * transaction, and a queued push whose mirror write lost (a newer record arrived meanwhile) taken back out, so an older
   * value never goes up over the newer one (A9).
   */
  private async commit(change: SyncChange): Promise<void> {
    const { applied, queued } = await this.host.store.writeLocal(change);
    const lost = new Set((change.mirror ?? []).filter((_, i) => applied[i] === false).map((m) => recKey(m.kind, m.key)));
    const stale = lost.size ? queued.filter((q) => lost.has(recKey(q.kind, q.key))) : [];
    if (stale.length) await this.host.store.outbox.ack(this.host.acct, stale);
  }

  // ───────────────────────────── pull ─────────────────────────────

  /** Pulls until nothing's left (one at a time: a trigger meanwhile pulls once more after). Never throws. */
  pull(): Promise<void> {
    if (this.halted) return Promise.resolve();
    if (this.pulling) {
      this.pullAgain = true;
      return this.pulling;
    }
    const run = (async () => {
      do {
        this.pullAgain = false;
        try {
          await this.load();
          // an epoch this Mac started uploads its families before anything else (a quit or a failure resumes here)
          if (this.state.has(K.epochStart) && !(await this.resumeEpoch())) return;
          if (await this.pullAll()) {
            await this.afterPull();
            this.host.pulled?.();
          }
        } catch (error) {
          if (this.halted) return;
          this.host.log("warn", "records sync: a pull failed", error instanceof Error ? error.name : error);
          return;
        }
      } while (this.pullAgain && !this.halted);
    })().finally(() => {
      this.pulling = null;
    });
    this.pulling = run;
    return run;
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

  /** the `holds` token of a mail account (`accountKey`) in this epoch; null for a key that names none */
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
  private async heldTokens(): Promise<Map<string, string>> {
    const out = new Map<string, string>([["", ""]]);
    for (const a of await this.host.heldAccounts()) {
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
    const local = await this.heldTokens();
    if (local.size > PULL_MAX_HOLDS) this.host.log("warn", "records sync: more mail accounts than a pull names");
    const named = new Map([...local].slice(0, PULL_MAX_HOLDS));
    const addrs = [...new Set(held.map((a) => b64(addressToken(this.host.keys.kIndex, a.email))))].slice(0, PULL_MAX_ADDRS);
    const all = this.host.registry.kinds();
    const known = parseJson(this.state.get(K.kinds) ?? "null");
    const pulled = Array.isArray(known) ? known.filter((k): k is string => typeof k === "string") : null;
    const regular = pulled ? all.filter((k) => pulled.includes(k)) : all;
    const learning = pulled ? all.filter((k) => !pulled.includes(k)) : [];
    if (regular.length && !(await this.pullKinds(t, regular, named, K.cursor, addrs))) return false;
    if (!pulled) await this.writeState([{ k: K.kinds, v: JSON.stringify(all) }]);
    if (learning.length) {
      // §5.1: a kind an update taught this build is pulled once from the start, on cursors of its own
      if (!(await this.pullKinds(t, learning, named, K.learning, []))) return false;
      const done = [...new Set([...(pulled ?? []), ...learning])];
      await this.writeState([{ k: K.kinds, v: JSON.stringify(done) }, ...[...named.keys()].map((h) => ({ k: K.learning(h), v: null }))]);
    }
    this.lastPullAt = this.host.now();
    return true;
  }

  /** `named`: the tokens asked for, each to its `accountKey`; a record or cursor for any other is the server's mistake, ignored (A6) */
  private async pullKinds(t: ShareTransport, kinds: string[], named: Map<string, string>, cursorKey: (holds: string) => string, addrs: string[], o: { tracksSeq?: boolean } = {}): Promise<boolean> {
    for (;;) {
      if (this.halted) return false;
      const cursors = [...named.keys()].map((h) => ({ holds: h, after: Number(this.state.get(cursorKey(h)) ?? 0) || 0 }));
      const res = await t.call("records/pull", { kinds, cursors, ...(addrs.length ? { addrs } : {}) }, recordsPullResponse, { signal: this.abort.signal });
      if (!res.ok) {
        if (isTerminal(res.failure)) this.halt(res.failure);
        return false;
      }
      const page = res.value;
      if (addrs.length) {
        this.lastHomes = page.homes;
        this.host.homes?.(page.homes);
      }
      await this.applyPulled(page, page.cursors.filter((c) => named.has(c.holds)).map((c) => ({ k: cursorKey(c.holds), v: String(c.after) })), named);
      if (o.tracksSeq !== false) this.pulledSeq = Math.max(this.pulledSeq, page.seq);
      if (!page.more) return true;
    }
  }

  /**
   * One page: opened and checked in slices; the clock moved past all of it first (a change made here while it's applied
   * is newer than any of it, G5); then, slice by slice, what's still newer than the mirror applied in order through the
   * adapters and its mirror rows written; a local change that landed during a slice put back over it; the cursors (and
   * any seeded marks) only after the last slice. A stop or a storage failure midway leaves the cursors where they were,
   * so the page comes again and what was applied is skipped as not newer (A2, A3).
   */
  private async applyPulled(page: RecordsPullResponse, cursors: SyncStateWrite[], named: Map<string, string>): Promise<void> {
    const opened: Opened[] = [];
    await this.sliced(page.records, async (chunk) => {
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
    const rank = (o: Opened) => {
      const adapter = this.host.registry.get(o.kind);
      const clear = o.deleted || (adapter?.isClear?.(parseJson(o.value)) ?? false);
      return [clear ? 0 : 1, adapter?.order ?? 0] as const;
    };
    const ordered = records.map((o, i) => ({ o, i, r: rank(o) })).sort((a, b) => a.r[0] - b.r[0] || a.r[1] - b.r[1] || a.i - b.i).map((x) => x.o);
    const fresh: Opened[] = [];
    await this.sliced(ordered, async (chunk) => {
      // read per slice: a change made here during the last one is newer than the page (its clock is past all of it)
      const before = await this.mirrored(chunk);
      const writes: SyncMirrorWrite[] = [];
      const applied: { o: Opened; adapter: KindAdapter; had: string | undefined }[] = [];
      for (const o of chunk) {
        const had = before.get(recKey(o.kind, o.key))?.hlc;
        if (!newerClock(o.hlc, had)) continue;
        fresh.push(o);
        const adapter = this.host.registry.get(o.kind);
        const result = adapter && this.applies(adapter) ? await this.applyOne(adapter, o) : null;
        if (adapter && result) applied.push({ o, adapter, had });
        writes.push({ kind: o.kind, key: o.key, hlc: o.hlc, deleted: o.deleted, value: o.value, holds: o.holds, ...(o.anchors ? { anchors: o.anchors } : {}), ...(result && "threadId" in result ? { threadId: result.threadId ?? null } : {}) });
      }
      // a local change made while this slice was applied: its value is put back (the mirror keeps it: it's newer)
      if (applied.length) {
        const after = await this.mirrored(applied.map((a) => a.o));
        for (const { o, adapter, had } of applied) {
          const now = after.get(recKey(o.kind, o.key));
          if (now && now.hlc !== had && newerClock(now.hlc, o.hlc)) await this.applyOne(adapter, { kind: now.kind, key: now.key, value: now.value, deleted: now.deleted, hlc: now.hlc, holds: now.holds, anchors: now.anchors });
        }
      }
      if (writes.length) await this.host.store.applyPage(this.host.acct, { mirror: writes, state: [this.clock.write()] }, this.host.now());
    });
    if (this.halted) throw new Halted();
    await this.host.store.applyPage(this.host.acct, { mirror: [], state: [...marks, ...cursors, this.clock.write()] }, this.host.now());
    for (const s of [...marks, ...cursors]) this.state.set(s.k, s.v!);
    for (const o of fresh) if (o.kind === DEVICE_KIND && !o.deleted) this.host.deviceSeen?.(o.key, o.value);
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
    const k = recKey(change.kind, change.key);
    this.applying.add(k);
    try {
      const result = (await adapter.applyRemote(change, { remote: true, acct: this.host.acct, now: this.host.now() })) ?? {};
      if (result.ignored === undefined) return result;
      this.host.log("warn", `records sync: a ${change.kind} record couldn't be applied`, result.ignored);
      return null;
    } catch (error) {
      if (!invalidValue(error)) throw error;
      this.host.log("warn", `records sync: a ${change.kind} record couldn't be applied`, error instanceof Error ? error.name : error);
      return null;
    } finally {
      this.applying.delete(k);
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
    await this.pullKinds(t, [DEVICE_KIND], new Map([["", ""]]), () => K.devices, [], { tracksSeq: false }).catch((error: unknown) => {
      if (!this.halted) this.host.log("warn", "records sync: a pull failed", error instanceof Error ? error.name : error);
    });
  }

  // ───────────────────────────── after a pull: families, uploads ─────────────────────────────

  private async afterPull(): Promise<void> {
    await this.settleFamilies();
    if (this.state.has(K.reconcile)) await this.reconcile();
    await this.uploadUngated();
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
    for (const adapter of this.host.registry.family(family)) for await (const r of this.mirror(adapter.kind, since)) await this.applyMirrored(adapter, r);
    await this.writeState([{ k: K.deferred(family), v: null }]);
  }

  /**
   * Seeds a family in one atomic push (§5.4): this Mac's values that differ from the defaults (`local`: the first
   * pairing, a new family), or its whole mirror of the family (`mirror`: a new epoch this Mac starts), and the family's
   * seeded mark. The whole family or nothing (A8): past a seed push's bounds it's `tooLarge`, and nothing is marked.
   * `taken`: another device seeded it first; nothing was written.
   */
  async seed(family: string, source: "local" | "mirror"): Promise<SeedResult> {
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
        const mark: SyncStateWrite = { k: K.seedMark(family), v: JSON.stringify({ hlc: markHlc, fresh: source === "local" }) };
        const queued: SyncOutboxWrite[] = later.map((r) => ({ kind: r.kind, key: r.key, hlc: r.hlc, payload: payloadOf(r.adapter, { value: r.deleted ? null : r.value, deleted: r.deleted, holds: r.holds, anchors: r.anchors ?? null }) }));
        await this.commit({ acct: this.host.acct, mirror: source === "local" ? records.map(mirrorWrite) : [], outbox: queued, state: [{ k: K.joined(family), v: "1" }, mark, this.clock.write()], now: this.host.now() });
        this.state.set(K.joined(family), "1");
        this.state.set(mark.k, mark.v!);
        this.noteSeq(res.value.seq, writtenOf(res.value));
        if (queued.length) this.kick();
        return "seeded";
      }
      const f = res.failure;
      if (f.kind === "alreadySeeded") return "taken";
      if (f.kind === "clock" && attempt < RESTAMPS_MAX) {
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
        continue;
      }
      if (isTerminal(f)) this.halt(f);
      return "failed";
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
    // after a quit midway never takes values the account's had already replaced
    const resumed = this.state.has(K.joining(family));
    const kept = new Set<string>();
    if (!resumed) {
      const values: SnapValue[] = [];
      for (const adapter of adapters) {
        for await (const v of this.localValues(adapter)) {
          values.push({ kind: adapter.kind, key: v.key, value: v.value, ...(v.holds ? { h: accountKey(v.holds) } : {}) });
          kept.add(recKey(adapter.kind, v.key));
        }
      }
      await this.writeState([{ k: K.snapshot, v: JSON.stringify(this.snapshotWith(values)) }, { k: K.joining(family), v: "1" }]);
    }
    const extra: SnapValue[] = [];
    const notAdded: Record<string, number> = {};
    const contributed: SyncChange[] = [];
    const ctx: FirstJoinContext = {
      acct: this.host.acct,
      accountRecords: (kind) => this.mirror(kind, since),
      apply: async (r) => {
        const adapter = this.host.registry.get(r.kind);
        if (adapter) await this.applyMirrored(adapter, r);
      },
      contribute: async (kind, key, value, holds) => {
        const change = await this.change(kind, key, { value }, { holds });
        if (change) contributed.push(change);
      },
      // what a kind keeps of its own is in the snapshot already (taken before the join); one it has no local values for is added
      keep: (kind, key, value) => {
        if (resumed || kept.has(recKey(kind, key))) return;
        kept.add(recKey(kind, key));
        extra.push({ kind, key, value });
      },
      notAdded: (kind, count) => void (notAdded[kind] = (notAdded[kind] ?? 0) + count),
    };
    const custom = adapters.find((a) => a.firstJoin);
    if (custom) await custom.firstJoin!(ctx);
    else {
      for (const adapter of adapters) {
        if (adapter.joinKind) {
          await adapter.joinKind(ctx);
          continue;
        }
        const own = new Map<string, LocalValue>();
        for await (const v of this.localValues(adapter)) own.set(v.key, v);
        const account = new Set<string>();
        for await (const r of this.mirror(adapter.kind, since)) {
          account.add(r.key);
          await this.applyMirrored(adapter, r);
        }
        for (const v of own.values()) {
          if (account.has(v.key) || (adapter.differsFromDefault && !adapter.differsFromDefault(v.key, v.value))) continue;
          await ctx.contribute(adapter.kind, v.key, parseJson(v.value), v.holds);
        }
      }
    }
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
    const applied = await this.applyOne(adapter, { kind: r.kind, key: r.key, value: r.value, deleted: r.deleted, hlc: r.hlc, holds: r.holds, anchors: r.anchors });
    if (applied && "threadId" in applied) await this.host.store.bindThread(this.host.acct, r.kind, r.key, applied.threadId ?? null);
    await this.host.yieldTurn();
  }

  /** "Use this Mac's settings instead": the values kept at the first join, put back here and pushed under new clocks. */
  async restoreOwn(): Promise<boolean> {
    const snap = this.snapshot();
    if (!snap || snap.until <= this.host.now()) return false;
    const changes: SyncChange[] = [];
    for (const v of snap.values) {
      const adapter = this.host.registry.get(v.kind);
      if (!adapter) continue;
      const current = await this.host.store.get(this.host.acct, v.kind, v.key);
      // the mail account it was kept with (G13): an account-scoped value never goes back up as account-wide
      const holds = v.h ?? current?.holds ?? "";
      await this.applyOne(adapter, { kind: v.kind, key: v.key, value: v.value, deleted: false, hlc: this.clock.now(), holds, anchors: current?.anchors ?? null });
      const change = await this.changeOf(v.kind, v.key, { value: parseJson(v.value) }, holds);
      if (change) changes.push(change);
      await this.host.yieldTurn();
    }
    await this.commit({ acct: this.host.acct, mirror: changes.flatMap((c) => c.mirror ?? []), outbox: changes.flatMap((c) => c.outbox ?? []), state: [{ k: K.snapshot, v: null }, this.clock.write()], now: this.host.now() });
    this.state.delete(K.snapshot);
    this.kick();
    return true;
  }

  /** §5.4: thread records and the other ungated kinds this Mac holds go up once, in background slices, never over a newer one */
  private async uploadUngated(): Promise<void> {
    for (const adapter of this.host.registry.ungated()) {
      if (this.halted || !adapter.localValues || this.state.get(K.uploaded(adapter.kind)) === "1") continue;
      let after: string | null = null;
      for (;;) {
        const page = await adapter.localValues(after, PAGE);
        if (!page.length || this.halted) break;
        const have = new Set((await this.host.store.getMany(this.host.acct, page.map((v) => ({ kind: adapter.kind, key: v.key })))).map((r) => r.key));
        const changes: SyncChange[] = [];
        for (const v of page) {
          if (have.has(v.key)) continue;
          const change = await this.change(adapter.kind, v.key, { value: parseJson(v.value) }, { holds: v.holds, anchors: v.anchors ?? null });
          if (change) changes.push(change);
        }
        if (changes.length) await this.commit({ acct: this.host.acct, mirror: changes.flatMap((c) => c.mirror ?? []), outbox: changes.flatMap((c) => c.outbox ?? []), state: [this.clock.write()], now: this.host.now() });
        after = page.at(-1)!.key;
        await this.host.yieldTurn();
      }
      if (!this.halted) await this.writeState([{ k: K.uploaded(adapter.kind), v: "1" }]);
      this.kick();
    }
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
      for await (const r of this.mirror(kind)) {
        if (r.holds && !held.has(r.holds)) continue;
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
    const now = await this.mirrored(rows);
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
    const families = [...this.host.registry.families().keys()].filter((f) => this.joined(f));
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

  /** the families an epoch this Mac started still has to seed, one acknowledged at a time; false: one failed (tried again on the next pull) */
  private async resumeEpoch(): Promise<boolean> {
    const start = this.epochStart();
    if (!start) return true;
    for (const [family, source] of Object.entries(start.seeds)) {
      if (this.halted) return false;
      const result = await this.seed(family, source);
      if (result === "failed" || result === "tooLarge") return false;
      delete start.seeds[family];
      // another device seeded it first (one added before this upload finished): this Mac joins it instead
      await this.writeState([{ k: K.epochStart, v: JSON.stringify(start) }, ...(result === "taken" ? [{ k: K.joined(family), v: null }] : [])]);
    }
    await this.writeState([{ k: K.epochStart, v: null }]);
    return true;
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

  private kick(): void {
    if (this.halted) return;
    if (this.pushing) {
      this.pushAgain = true;
      return;
    }
    if (this.pushTimer) return;
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      void this.push();
    }, PUSH_DEBOUNCE_MS);
  }

  private retry(ms: number): void {
    if (this.halted || this.pushTimer) return;
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      void this.push();
    }, Math.max(PUSH_DEBOUNCE_MS, ms));
  }

  /** Sends the outbox until it's empty (one push at a time). Never throws. */
  async push(): Promise<void> {
    if (this.halted) return;
    if (this.pushing) {
      this.pushAgain = true;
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
      if (this.pushAgain && !this.halted) {
        this.pushAgain = false;
        this.kick();
      }
    }
  }

  private backoff(): number {
    const ms = this.retryMs;
    this.retryMs = Math.min(PUSH_RETRY_MAX_MS, this.retryMs * 2);
    return ms;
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
      let entries = await this.host.store.outbox.next(this.host.acct, cap);
      if (!entries.length) {
        this.retryMs = PUSH_RETRY_MS;
        return;
      }
      const t = await this.host.transport();
      if (!t || this.halted) return;
      for (;;) {
        const { wire, sent, dropped } = await this.sealEntries(entries);
        if (dropped.length) {
          this.host.log("warn", "records sync: records too large or unreadable to push were dropped");
          await this.host.store.outbox.ack(this.host.acct, dropped);
        }
        if (!wire.length) break;
        const res = await t.call("records/push", { epoch: this.host.epoch, records: wire }, recordsPushResponse, { sign: { keys: this.host.keys, epoch: this.host.epoch, route: "records/push" }, signal: this.abort.signal });
        if (res.ok) {
          await this.host.store.outbox.ack(this.host.acct, sent.map((e) => ({ kind: e.kind, key: e.key, version: e.version })));
          this.noteSeq(res.value.seq, writtenOf(res.value));
          this.retryMs = PUSH_RETRY_MS;
          restamps = 0;
          cap = Math.min(PUSH_MAX_RECORDS, cap * 2);
          break;
        }
        const f = res.failure;
        if (f.kind === "clock" && restamps++ < RESTAMPS_MAX) {
          // §5.2: restamped at the server's time, in order, with the mirror's copies and the clock; sent again at once
          entries = await this.clock.restamp(this.host.store, this.host.acct, sent, f.time);
          continue;
        }
        if (isTerminal(f)) return this.halt(f);
        if (f.kind === "refused") {
          if (sent.length > 1) {
            cap = Math.max(1, Math.floor(sent.length / 2));
            break;
          }
          // the server will never take this one as it is (malformed, too large): dropped rather than retried forever
          this.host.log("warn", `records sync: a record was refused (${f.code}) and dropped`);
          await this.host.store.outbox.ack(this.host.acct, sent.map((e) => ({ kind: e.kind, key: e.key, version: e.version })));
          break;
        }
        this.retry(f.kind === "busy" && f.until ? f.until - this.serverNow() : this.backoff());
        return;
      }
    }
  }

  /** queued rows sealed into wire records, as many as one push carries */
  private async sealEntries(entries: SyncOutboxEntry[]): Promise<{ wire: WireRecord[]; sent: SyncOutboxEntry[]; dropped: { kind: string; key: string; version: number }[] }> {
    const wire: WireRecord[] = [];
    const sent: SyncOutboxEntry[] = [];
    const dropped: { kind: string; key: string; version: number }[] = [];
    let bytes = ENVELOPE_BYTES;
    for (const e of entries) {
      const payload = parsePayload(e.payload);
      const w = payload ? await this.seal(e.kind, e.key, e.hlc, payload) : null;
      if (!w) {
        dropped.push({ kind: e.kind, key: e.key, version: e.version });
        continue;
      }
      const size = JSON.stringify(w).length;
      if (bytes + size > PUSH_MAX_BYTES && wire.length) break;
      bytes += size;
      wire.push(w);
      sent.push(e);
    }
    return { wire, sent, dropped };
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
    if (!writes.length) return;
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
