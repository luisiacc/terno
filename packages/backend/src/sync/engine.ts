import {
  fromBase64Url,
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
  type HomeView,
  type RecordsPullResponse,
  type WireRecord,
} from "@terno/cloud-protocol";
import { newerClock, type SyncChange, type SyncMirrorWrite, type SyncOutboxEntry, type SyncOutboxWrite, type SyncRecord, type SyncRecordsStore, type SyncStateWrite } from "@terno/store";
import { addressToken, holdsToken, openRecord, recordId, sealRecord, SealTooLarge, type ShareKeys } from "@terno/sync";
import { BULK_SLICE, SliceSizer, type SliceBudget } from "../slicer";
import { CLOCK_KEY, readClock, SyncClock } from "./clock";
import { DEVICE_KIND, SEED_KIND, type ApplyResult, type FirstJoinContext, type KindAdapter, type KindRegistry, type LocalValue, type MailAccountRef, type RemoteChange } from "./kinds";
import type { ShareFailure, ShareTransport, TimeSync } from "./transport";

/**
 * Plan 320 §4.5, §5: the records engine of one Terno account and epoch on this Mac. It runs only while this Mac is
 * paired with "Sync settings, categories and filters" on (Decision 7: one device creates and sends nothing).
 *
 * - **Push** from the outbox as soon as a change is made (a short debounce), signed, retried with backoff; a `409 clock`
 *   restamps the refused rows at the server's time, in order, and sends them again.
 * - **Pull** on start, wake, a window to the front, Devices opening, any answer with a newer `seq`, and before new mail
 *   is ingested or body filters run when the last pull is over 30 s old (1 s budget). Idle means no request and no timer.
 * - **Apply**: every record opened (one that doesn't open is ignored and never moves the clock), anything not newer than
 *   the mirror ignored, clears and deletions before additions, through the kinds' adapters in remote mode in slices;
 *   the page's mirror rows, cursors and clock in one transaction (`applyPage`). A family not joined yet is kept in the
 *   mirror only, until its first join.
 * - **Seeding and the first join** per family (§5.4), the first upload of thread records in slices, and re-uploading
 *   what the server lacks after a new epoch.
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
  joined: (family: string) => `joined:${family}`,
  uploaded: (kind: string) => `uploaded:${kind}`,
  snapshot: "snapshot",
  /** after a new epoch: "all" (a device that paired into it) or "ungated" (the device that started it, which seeded its families) */
  reconcile: "reconcile",
  /** old `holds` tokens to the current epoch's, for the mirror rows written before an epoch change */
  holdsMap: "holdsMap",
} as const;

/** what the outbox keeps for a record (the engine seals it at push time, with the clock it then has) */
interface Payload {
  /** the raw value (JSON text), or null for a deletion */
  v: string | null;
  d: boolean;
  /** holds token */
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
type Snapshot = { until: number; values: { kind: string; key: string; value: string }[]; notAdded?: Record<string, number> };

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

/** the failures after which the engine stops until Devices starts it again */
export function isTerminal(f: ShareFailure): boolean {
  return f.kind === "gone" || f.kind === "notMember" || f.kind === "notPro" || f.kind === "signedOut" || f.kind === "badSignature";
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
  /** families joined again this run because the new epoch was seeded fresh (their records aren't re-uploaded) */
  private readonly firstJoinedFresh = new Set<string>();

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

  /** Running: a pull (start), and whatever the outbox holds is pushed. */
  async start(): Promise<void> {
    await this.load();
    if (this.halted) return;
    if ((await this.host.store.outbox.count(this.host.acct)) > 0) this.kick();
    void this.pull();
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

  private halt(failure: ShareFailure): void {
    if (this.halted) return;
    this.stop();
    this.host.stopped(failure);
  }

  /** what every pull last said about this Mac's addresses' forward homes (plan 321) */
  homes(): readonly HomeView[] {
    return this.lastHomes;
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
    if (this.halted || this.applying.has(recKey(kind, key))) return null;
    const adapter = this.host.registry.get(kind);
    if (!adapter) throw new Error(`${kind} isn't a registered record kind`);
    await this.load();
    // a family not seeded or joined here yet: this Mac's value is its own until the first join decides (plan 348 §3)
    if (adapter.family && !this.joined(adapter.family) && !this.joining.has(adapter.family)) return null;
    const current = await this.host.store.get(this.host.acct, kind, key);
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
    const holds = o.holds === undefined ? this.retoken(current?.holds ?? "") : this.holdsOf(o.holds);
    const anchors = o.anchors !== undefined ? o.anchors : (current?.anchors ?? null);
    const hlc = this.clock.now();
    return {
      acct: this.host.acct,
      mirror: [{ kind, key, hlc, deleted, value, holds, ...(anchors ? { anchors } : {}) }],
      outbox: [{ kind, key, hlc, payload: payloadOf(adapter, { value: deleted ? null : value, deleted, holds, anchors }) }],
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
    await this.host.store.writeLocal(change);
    this.kick();
  }

  /** A store command wrote a change's outbox row: it's pushed shortly. */
  changed(): void {
    this.kick();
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

  /** an answer's `seq` (`ownWrites`: the records this Mac's own push just added): newer than pulled means another device wrote */
  noteSeq(seq: number, ownWrites = 0): void {
    if (this.halted || this.pulledSeq < 0) return;
    if (seq <= this.pulledSeq + ownWrites) {
      // only this Mac's own writes since: nothing to pull for them
      if (ownWrites && !this.pulling) this.pulledSeq = Math.max(this.pulledSeq, seq);
      return;
    }
    if (!this.pulling) void this.pull();
  }

  /** every page of every cursor, the kinds this build already pulled first, then any it learned since (from the start) */
  private async pullAll(): Promise<boolean> {
    const t = await this.host.transport();
    if (!t || this.halted) return false;
    const held = await this.host.heldAccounts();
    const holds = [...new Set(["", ...held.map((a) => b64(holdsToken(this.host.keys.kIndex, a.kind, a.email)))])];
    if (holds.length > PULL_MAX_HOLDS) this.host.log("warn", "records sync: more mail accounts than a pull names", holds.length);
    const named = holds.slice(0, PULL_MAX_HOLDS);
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
      await this.writeState([{ k: K.kinds, v: JSON.stringify(done) }, ...named.map((h) => ({ k: K.learning(h), v: null }))]);
    }
    this.lastPullAt = this.host.now();
    return true;
  }

  private async pullKinds(t: ShareTransport, kinds: string[], holds: string[], cursorKey: (holds: string) => string, addrs: string[]): Promise<boolean> {
    for (;;) {
      if (this.halted) return false;
      const cursors = holds.map((h) => ({ holds: h, after: Number(this.state.get(cursorKey(h)) ?? 0) || 0 }));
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
      await this.applyPulled(page, page.cursors.map((c) => ({ k: cursorKey(c.holds), v: String(c.after) })));
      this.pulledSeq = Math.max(this.pulledSeq, page.seq);
      if (!page.more) return true;
    }
  }

  /**
   * One page: opened and checked in slices, the ones newer than the mirror applied in order through the adapters in
   * slices, then its mirror rows, cursors and clock in one transaction.
   */
  private async applyPulled(page: RecordsPullResponse, cursors: SyncStateWrite[]): Promise<void> {
    const opened: Opened[] = [];
    await this.sliced(page.records, async (chunk) => {
      for (const o of await Promise.all(chunk.map((r) => this.open(r)))) if (o) opened.push(o);
    });
    // the newest of each record the page holds twice
    const byKey = new Map<string, Opened>();
    for (const o of opened) {
      const k = recKey(o.kind, o.key);
      const had = byKey.get(k);
      if (!had || newerClock(o.hlc, had.hlc)) byKey.set(k, o);
    }
    const current = new Map((await this.host.store.getMany(this.host.acct, [...byKey.values()].map((o) => ({ kind: o.kind, key: o.key })))).map((r) => [recKey(r.kind, r.key), r]));
    const fresh: Opened[] = [];
    for (const [k, o] of byKey) {
      this.seen?.set(k, o.hlc);
      if (newerClock(o.hlc, current.get(k)?.hlc)) fresh.push(o);
    }
    const rank = (o: Opened) => {
      const adapter = this.host.registry.get(o.kind);
      const clear = o.deleted || (adapter?.isClear?.(parseJson(o.value)) ?? false);
      return [clear ? 0 : 1, adapter?.order ?? 0] as const;
    };
    const ordered = fresh.map((o, i) => ({ o, i, r: rank(o) })).sort((a, b) => a.r[0] - b.r[0] || a.r[1] - b.r[1] || a.i - b.i).map((x) => x.o);
    const writes: SyncMirrorWrite[] = [];
    await this.sliced(ordered, async (chunk) => {
      for (const o of chunk) {
        const adapter = this.host.registry.get(o.kind);
        const applied = adapter && this.applies(adapter) ? await this.applyOne(adapter, o) : undefined;
        writes.push({ kind: o.kind, key: o.key, hlc: o.hlc, deleted: o.deleted, value: o.value, holds: o.holds, ...(o.anchors ? { anchors: o.anchors } : {}), ...(applied && "threadId" in applied ? { threadId: applied.threadId ?? null } : {}) });
        this.clock.observe(o.hlc);
      }
    });
    await this.host.store.applyPage(this.host.acct, { mirror: writes, state: [...cursors, this.clock.write()] }, this.host.now());
    for (const c of cursors) this.state.set(c.k, c.v!);
    for (const o of ordered) if (o.kind === DEVICE_KIND && !o.deleted) this.host.deviceSeen?.(o.key, o.value);
  }

  /** a pulled record's family is joined here (an ungated kind always is) */
  private applies(adapter: KindAdapter): boolean {
    return adapter.family === null || this.joined(adapter.family);
  }

  private async applyOne(adapter: KindAdapter, change: RemoteChange): Promise<ApplyResult | undefined> {
    const k = recKey(change.kind, change.key);
    this.applying.add(k);
    try {
      return (await adapter.applyRemote(change, { remote: true, acct: this.host.acct, now: this.host.now() })) ?? undefined;
    } catch (error) {
      // a value this build can't apply is kept in the mirror as it came; logged by kind only
      this.host.log("warn", `records sync: a ${change.kind} record couldn't be applied`, error instanceof Error ? error.name : error);
      return undefined;
    } finally {
      this.applying.delete(k);
    }
  }

  /** a wire record, opened; null for anything that doesn't open, isn't a kind this build knows, or names another id */
  private async open(r: RecordsPullResponse["records"][number]): Promise<Opened | null> {
    if (r.kind !== SEED_KIND && !this.host.registry.get(r.kind)) return null;
    const id = fromBase64Url(r.id);
    const ct = fromBase64Url(r.ct);
    if (!id || !ct) return null;
    const plain = await openRecord(this.host.keys.kSeal, { kind: r.kind, id, epoch: this.host.epoch, hlc: r.hlc }, ct);
    if (!plain) return null;
    const sealed = parseJson(dec.decode(plain)) as Partial<Sealed> | null;
    if (!sealed || typeof sealed.k !== "string" || !sealed.k || typeof sealed.d !== "boolean") return null;
    if (b64(recordId(this.host.keys.kIndex, r.kind, sealed.k)) !== r.id) return null;
    const anchors = Array.isArray(sealed.a) && sealed.a.every((a) => typeof a === "string" && a) ? sealed.a : null;
    return { id: r.id, kind: r.kind, key: sealed.k, value: sealed.d ? "null" : JSON.stringify(sealed.v ?? null), deleted: sealed.d, hlc: r.hlc, holds: r.holds, anchors };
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
   */
  private async settleFamilies(): Promise<void> {
    const rejoining = this.state.get(K.reconcile) === "all";
    for (const family of this.host.registry.families().keys()) {
      if (this.halted) return;
      const mark = await this.host.store.get(this.host.acct, SEED_KIND, family);
      const seeded = !!mark && !mark.deleted;
      // §4.4: an epoch its starter seeded fresh (a Mac with no account state: a non-member's Start over) is a first join
      // again for a device pairing into it; one seeded from a mirror converges by clock
      const fresh = seeded && rejoining && (parseJson(mark.value) as { fresh?: unknown } | null)?.fresh === true;
      if (this.joined(family) && !fresh) continue;
      if (seeded) {
        if (fresh) this.firstJoinedFresh.add(family);
        await this.firstJoin(family);
        continue;
      }
      if ((await this.seed(family, "local")) === "taken") this.pullAgain = true;
    }
  }

  /**
   * Seeds a family in one atomic push (§5.4): this Mac's values that differ from the defaults (`local`: the first
   * pairing, a new family), or its whole mirror of the family (`mirror`: a new epoch this Mac starts), and the family's
   * seeded mark. `taken`: another device seeded it first; nothing was written.
   */
  async seed(family: string, source: "local" | "mirror"): Promise<"seeded" | "taken" | "failed"> {
    await this.load();
    const t = await this.host.transport();
    if (!t || this.halted) return "failed";
    const records: (SyncMirrorWrite & { adapter: KindAdapter | null })[] = [];
    for (const adapter of this.host.registry.family(family)) {
      if (source === "local") {
        for await (const v of this.localValues(adapter)) {
          if (adapter.differsFromDefault && !adapter.differsFromDefault(v.key, v.value)) continue;
          records.push({ kind: adapter.kind, key: v.key, hlc: this.clock.now(), deleted: false, value: v.value, holds: this.holdsOf(v.holds), ...(v.anchors ? { anchors: v.anchors } : {}), adapter });
        }
      } else {
        const held = await this.heldTokens();
        for await (const r of this.mirror(adapter.kind)) {
          const holds = this.retoken(r.holds);
          if (holds && !held.has(holds)) continue;
          records.push({ kind: r.kind, key: r.key, hlc: r.hlc, deleted: r.deleted, value: r.value, holds, ...(r.anchors ? { anchors: r.anchors } : {}), adapter });
        }
      }
    }
    records.push({ kind: SEED_KIND, key: family, hlc: this.clock.now(), deleted: false, value: JSON.stringify({ fresh: source === "local" }), holds: "", adapter: null });
    // the mark goes in the push whatever else doesn't fit; what doesn't goes through the outbox after
    const overflow = records.length > SEED_PUSH_MAX_RECORDS ? records.splice(SEED_PUSH_MAX_RECORDS - 1, records.length - SEED_PUSH_MAX_RECORDS) : [];
    for (let attempt = 0; ; attempt++) {
      const wire: WireRecord[] = [];
      let bytes = ENVELOPE_BYTES;
      for (const r of records) {
        const w = await this.seal(r.kind, r.key, r.hlc, { v: r.deleted ? null : r.value, d: r.deleted, h: r.holds, a: r.anchors ?? null, ...extras(r.adapter) });
        if (!w) continue;
        bytes += JSON.stringify(w).length;
        if (bytes > SEED_PUSH_MAX_BYTES && r.kind !== SEED_KIND) {
          overflow.push(r);
          continue;
        }
        wire.push(w);
      }
      const res = await t.call("records/push", { epoch: this.host.epoch, records: wire, seedFamily: family }, recordsPushResponse, { sign: { keys: this.host.keys, epoch: this.host.epoch, route: "records/push" }, signal: this.abort.signal });
      if (res.ok) {
        const mirror = (source === "local" ? records : records.filter((r) => r.kind === SEED_KIND)).map(mirrorWrite);
        const queued: SyncOutboxWrite[] = overflow.map((r) => ({ kind: r.kind, key: r.key, hlc: r.hlc, payload: payloadOf(r.adapter, { value: r.deleted ? null : r.value, deleted: r.deleted, holds: r.holds, anchors: r.anchors ?? null }) }));
        await this.host.store.writeLocal({ acct: this.host.acct, mirror: source === "local" ? [...mirror, ...overflow.map(mirrorWrite)] : mirror, outbox: queued, state: [{ k: K.joined(family), v: "1" }, this.clock.write()], now: this.host.now() });
        this.state.set(K.joined(family), "1");
        this.noteSeq(res.value.seq, wire.length);
        if (queued.length) this.kick();
        return "seeded";
      }
      const f = res.failure;
      if (f.kind === "alreadySeeded") return "taken";
      if (f.kind === "clock" && attempt < RESTAMPS_MAX) {
        const fresh = this.clock.restampAt(f.time, records.map((r) => r.hlc));
        records.forEach((r, i) => (r.hlc = fresh[i]!));
        continue;
      }
      if (isTerminal(f)) this.halt(f);
      return "failed";
    }
  }

  /**
   * §5.4: the account's values win; this Mac contributes what the account doesn't have and differs from the defaults;
   * its own values are kept 30 days for "Use this Mac's settings instead". A family may decide otherwise (plan 321).
   */
  private async firstJoin(family: string): Promise<void> {
    this.joining.add(family);
    try {
      await this.joinFamily(family);
    } finally {
      this.joining.delete(family);
    }
  }

  private async joinFamily(family: string): Promise<void> {
    const adapters = this.host.registry.family(family);
    const kept: Snapshot["values"] = [];
    const notAdded: Record<string, number> = {};
    const contributed: SyncChange[] = [];
    const ctx: FirstJoinContext = {
      acct: this.host.acct,
      accountRecords: (kind) => this.mirror(kind),
      apply: async (r) => {
        const adapter = this.host.registry.get(r.kind);
        if (adapter) await this.applyMirrored(adapter, r);
      },
      contribute: async (kind, key, value, holds) => {
        const change = await this.change(kind, key, { value }, { holds });
        if (change) contributed.push(change);
      },
      keep: (kind, key, value) => void kept.push({ kind, key, value }),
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
        for await (const v of this.localValues(adapter)) {
          own.set(v.key, v);
          ctx.keep(adapter.kind, v.key, v.value);
        }
        const account = new Set<string>();
        for await (const r of this.mirror(adapter.kind)) {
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
    const values = [...(snap?.values ?? []), ...kept];
    const left = { ...snap?.notAdded };
    for (const [kind, n] of Object.entries(notAdded)) left[kind] = (left[kind] ?? 0) + n;
    const state: SyncStateWrite[] = [{ k: K.joined(family), v: "1" }, ...(values.length ? [{ k: K.snapshot, v: JSON.stringify({ until: this.host.now() + SNAPSHOT_MS, values, ...(Object.keys(left).length ? { notAdded: left } : {}) }) }] : [])];
    await this.host.store.writeLocal({ acct: this.host.acct, mirror: contributed.flatMap((c) => c.mirror ?? []), outbox: contributed.flatMap((c) => c.outbox ?? []), state: [...state, this.clock.write()], now: this.host.now() });
    for (const s of state) this.state.set(s.k, s.v!);
    if (contributed.length) this.kick();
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
      await this.applyOne(adapter, { kind: v.kind, key: v.key, value: v.value, deleted: false, hlc: this.clock.now(), holds: current?.holds ?? "", anchors: current?.anchors ?? null });
      const change = await this.change(v.kind, v.key, { value: parseJson(v.value) });
      if (change) changes.push(change);
      await this.host.yieldTurn();
    }
    await this.host.store.writeLocal({ acct: this.host.acct, mirror: changes.flatMap((c) => c.mirror ?? []), outbox: changes.flatMap((c) => c.outbox ?? []), state: [{ k: K.snapshot, v: null }, this.clock.write()], now: this.host.now() });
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
        if (changes.length) await this.host.store.writeLocal({ acct: this.host.acct, mirror: changes.flatMap((c) => c.mirror ?? []), outbox: changes.flatMap((c) => c.outbox ?? []), state: [this.clock.write()], now: this.host.now() });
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
    const held = await this.heldTokens();
    const kinds = this.host.registry.kinds().filter((k) => {
      if (k === SEED_KIND) return false;
      const family = this.host.registry.get(k)?.family ?? null;
      return family === null || (scope === "all" && !this.firstJoinedFresh.has(family));
    });
    for (const kind of kinds) {
      const adapter = this.host.registry.get(kind) ?? null;
      let batch: SyncOutboxWrite[] = [];
      for await (const r of this.mirror(kind)) {
        const holds = this.retoken(r.holds);
        if (holds && !held.has(holds)) continue;
        const server = seen?.get(recKey(r.kind, r.key));
        if (server !== undefined && !newerClock(r.hlc, server)) continue;
        batch.push({ kind: r.kind, key: r.key, hlc: r.hlc, payload: payloadOf(adapter, { value: r.deleted ? null : r.value, deleted: r.deleted, holds, anchors: r.anchors }) });
        if (batch.length >= PAGE) {
          await this.host.store.outbox.enqueue(this.host.acct, batch, this.host.now());
          batch = [];
        }
      }
      if (batch.length) await this.host.store.outbox.enqueue(this.host.acct, batch, this.host.now());
    }
    this.seen = null;
    await this.writeState([{ k: K.reconcile, v: null }]);
    this.kick();
  }

  /**
   * Pairing into a new epoch with what this Mac kept from the last (§4.4): the mirror's `holds` tokens follow the new
   * key, every cursor starts over, and after the full pull what the server lacks goes up again.
   */
  async rejoin(old: ShareKeys | null): Promise<void> {
    await this.load();
    if (old) await this.rekeyHolds(old);
    const cursors = [...this.state.keys()].filter((k) => k.startsWith("cursor:") || k.startsWith("lcur:"));
    await this.writeState([...cursors.map((k) => ({ k, v: null })), { k: K.kinds, v: null }, { k: K.reconcile, v: "all" }]);
    this.seen = new Map();
  }

  /**
   * Starting an epoch (Start over, a lost-or-stolen removal; §5.4): each family seeded again in one atomic push, from
   * this Mac's mirror where it had joined (fresh: false) or its own values (fresh: true), then its ungated records.
   */
  async startEpoch(old: ShareKeys | null): Promise<boolean> {
    await this.load();
    if (old) await this.rekeyHolds(old);
    const cursors = [...this.state.keys()].filter((k) => k.startsWith("cursor:") || k.startsWith("lcur:"));
    await this.writeState([...cursors.map((k) => ({ k, v: null })), { k: K.kinds, v: null }]);
    for (const family of this.host.registry.families().keys()) {
      const result = await this.seed(family, this.joined(family) ? "mirror" : "local");
      if (result === "failed") return false;
    }
    await this.writeState([{ k: K.reconcile, v: "ungated" }]);
    return true;
  }

  /** maps the mirror's `holds` tokens under the old key to the new one's, for the mail accounts this Mac holds */
  private async rekeyHolds(old: ShareKeys): Promise<void> {
    const pairs = (await this.host.heldAccounts()).map((a) => [b64(holdsToken(old.kIndex, a.kind, a.email)), b64(holdsToken(this.host.keys.kIndex, a.kind, a.email))] as const);
    const forward = new Map(pairs);
    const map = this.holdsMap();
    for (const [from, to] of Object.entries(map)) map[from] = forward.get(to) ?? to;
    for (const [from, to] of pairs) map[from] = to;
    await this.writeState([{ k: K.holdsMap, v: JSON.stringify(map) }]);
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

  private async drain(): Promise<void> {
    let restamps = 0;
    for (;;) {
      if (this.halted) return;
      let entries = await this.host.store.outbox.next(this.host.acct, PUSH_MAX_RECORDS);
      if (!entries.length) {
        this.retryMs = PUSH_RETRY_MS;
        return;
      }
      const t = await this.host.transport();
      if (!t || this.halted) return;
      for (;;) {
        const { wire, sent, dropped } = await this.sealEntries(entries);
        if (dropped.length) {
          this.host.log("warn", "records sync: records too large or unreadable to push were dropped", dropped.length);
          await this.host.store.outbox.ack(this.host.acct, dropped);
        }
        if (!wire.length) break;
        const res = await t.call("records/push", { epoch: this.host.epoch, records: wire }, recordsPushResponse, { sign: { keys: this.host.keys, epoch: this.host.epoch, route: "records/push" }, signal: this.abort.signal });
        if (res.ok) {
          await this.host.store.outbox.ack(this.host.acct, sent.map((e) => ({ kind: e.kind, key: e.key, version: e.version })));
          this.noteSeq(res.value.seq, wire.length);
          this.retryMs = PUSH_RETRY_MS;
          restamps = 0;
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
          // the server will never take these as they are (malformed, too large): dropped rather than retried forever
          this.host.log("warn", `records sync: a push was refused (${f.code}); its records were dropped`, sent.length);
          await this.host.store.outbox.ack(this.host.acct, sent.map((e) => ({ kind: e.kind, key: e.key, version: e.version })));
          break;
        }
        this.retry(f.kind === "busy" && f.until ? f.until - this.host.now() : this.backoff());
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

  /** one record sealed for the wire; null when it's too large to sync (§3.3: the place it's edited says so) */
  private async seal(kind: string, key: string, hlc: string, p: Payload): Promise<WireRecord | null> {
    const id = recordId(this.host.keys.kIndex, kind, key);
    const sealed: Sealed = { k: key, d: p.d, v: p.d ? null : parseJson(p.v ?? "null"), ...(p.a?.length ? { a: p.a } : {}) };
    let ct: Uint8Array;
    try {
      ct = await sealRecord(this.host.keys.kSeal, { kind, id, epoch: this.host.epoch, hlc }, enc.encode(JSON.stringify(sealed)));
    } catch (error) {
      if (error instanceof SealTooLarge) return null;
      throw error;
    }
    const wall = parseHlc(hlc)?.wall;
    return { id: b64(id), kind, holds: p.h, hlc, ct: b64(ct), ...(p.x && wall !== undefined ? { expires: wall + p.x } : {}), ...(p.t ? { thread: p.t } : {}) };
  }

  // ───────────────────────────── helpers ─────────────────────────────

  private holdsOf(holds: MailAccountRef | "" | undefined): string {
    return holds ? b64(holdsToken(this.host.keys.kIndex, holds.kind, holds.email)) : "";
  }

  /** a mirror row's `holds` under the current epoch's key */
  private retoken(holds: string): string {
    return holds ? (this.holdsMap()[holds] ?? holds) : "";
  }

  private holdsMap(): Record<string, string> {
    const map = parseJson(this.state.get(K.holdsMap) ?? "{}");
    return isObject(map) ? (Object.fromEntries(Object.entries(map).filter(([, v]) => typeof v === "string")) as Record<string, string>) : {};
  }

  private async heldTokens(): Promise<Set<string>> {
    return new Set((await this.host.heldAccounts()).map((a) => b64(holdsToken(this.host.keys.kIndex, a.kind, a.email))));
  }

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

  private async *mirror(kind: string): AsyncGenerator<SyncRecord> {
    let after: string | null = null;
    for (;;) {
      const page = await this.host.store.listByKind(this.host.acct, kind, after, PAGE);
      for (const r of page) yield r;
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

  /** items in slices sized to the slicer's budget, yielding between them (plan 112) */
  private async sliced<T>(items: readonly T[], run: (chunk: T[]) => Promise<void>): Promise<void> {
    const sizer = new SliceSizer(this.host.budget ?? BULK_SLICE);
    for (let i = 0; i < items.length; ) {
      if (this.halted) return;
      const chunk = items.slice(i, i + sizer.size);
      const started = performance.now();
      await run(chunk);
      sizer.record(chunk.length, performance.now() - started);
      i += chunk.length;
      if (i < items.length) await this.host.yieldTurn();
    }
  }
}

/** a seed's record as the mirror keeps it */
const mirrorWrite = (r: SyncMirrorWrite): SyncMirrorWrite => ({ kind: r.kind, key: r.key, hlc: r.hlc, deleted: r.deleted, value: r.value, holds: r.holds, ...(r.anchors ? { anchors: r.anchors } : {}) });

function payloadOf(adapter: KindAdapter | null, r: { value: string | null; deleted: boolean; holds: string; anchors: string[] | null | undefined }): string {
  const p: Payload = { v: r.deleted ? null : r.value, d: r.deleted, h: r.holds, ...(r.anchors?.length ? { a: r.anchors } : {}), ...extras(adapter) };
  return JSON.stringify(p);
}

function extras(adapter: KindAdapter | null): Pick<Payload, "t" | "x"> {
  return { ...(adapter?.thread ? { t: adapter.thread } : {}), ...(adapter?.ttlMs ? { x: adapter.ttlMs } : {}) };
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
