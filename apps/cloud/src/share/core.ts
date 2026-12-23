import { fromBase64Url, type AlertRequest, type ShareMeta, type ShareRoute } from "@terno/cloud-protocol";
import { Refusal } from "../http";

export const HOUR = 60 * 60_000;
export const DAY = 24 * HOUR;

/** What the Worker hands the object: the route, who (from the session, never the body), and the validated body. */
export interface ShareCall {
  route: ShareRoute;
  installId: string;
  /** a sign-in code verified for this session in the last STEP_UP_MS (`step-up/verify`) */
  stepUp: boolean;
  pro?: boolean;
  /**
   * §4.7 item 2: the session was minted by a sign-in in the last STEP_UP_MS. It counts as step-up for joining only
   * (`join/ask`, the bootstrap): never for what replaces or removes (the simulation's finding: a session stolen in its
   * first minutes could otherwise Start over and lock its owner out).
   */
  fresh?: boolean;
  /** validated by the route's cloud-protocol schema in the Worker */
  body: unknown;
  /** a signed route's exact body bytes and its signature header */
  raw?: Uint8Array;
  sig?: string | null;
  /** `join/pending` (§4.7 item 1): until when a code for the account's address counts as just sent or used (D1) */
  knockUntil?: number;
  /**
   * The one-code design (A): a device without a session, by its install credential, for the pre-session join it asked
   * (`installId` is that install's); only `DEVICE_ROUTES`, only that join and its pairing (`presession.preCall`)
   */
  pre?: { joinId: string };
}

/** an answer the Worker sends as is */
export interface ShareReply {
  status: number;
  body: unknown;
}

/** The object's `meta` rows: the schema, epoch, generation, seq, verify key, counters and seeded marks. */
export class Meta {
  constructor(private readonly sql: SqlStorage) {}

  get(k: string): string | null {
    return this.sql.exec<{ v: string }>("SELECT v FROM meta WHERE k = ?", k).toArray()[0]?.v ?? null;
  }

  num(k: string): number {
    return Number(this.get(k) ?? 0);
  }

  set(k: string, v: string | number): void {
    this.sql.exec("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, String(v));
  }

  del(k: string): void {
    this.sql.exec("DELETE FROM meta WHERE k = ?", k);
  }
}

/** One waiter list per key (an answer, a pairing); its size counts against SHARE_BOUNDS.waiters. */
export class Waiters<T> {
  private readonly byKey = new Map<string, Set<(value: T | null) => void>>();
  constructor(private readonly total: { n: number }) {}

  /** `wake` with a value, or null when the wait should read the state again; returns the waiter's removal */
  add(key: string, wake: (value: T | null) => void): () => void {
    let set = this.byKey.get(key);
    if (!set) this.byKey.set(key, (set = new Set()));
    set.add(wake);
    this.total.n++;
    return () => {
      if (set.delete(wake)) this.total.n--;
      if (set.size === 0 && this.byKey.get(key) === set) this.byKey.delete(key);
    };
  }

  // copies: a woken waiter removes itself while the set is walked
  wake(key: string, value: T | null): void {
    for (const fn of Array.from(this.byKey.get(key) ?? [])) fn(value);
  }

  wakeAll(value: T | null): void {
    for (const key of Array.from(this.byKey.keys())) this.wake(key, value);
  }
}

/**
 * A fixed window counted in memory. Enough for the hourly and daily request limits (plan 320 §3.3): passing them takes
 * a request every second or few, which keeps the object awake, so the counts survive as long as the pressure does.
 */
export class Window {
  private start = 0;
  private count = 0;
  constructor(
    private readonly limit: number,
    private readonly ms: number,
  ) {}

  /** counts one; past the limit, throws `share_busy` with when the window ends */
  take(now: number): void {
    if (now - this.start >= this.ms) {
      this.start = now;
      this.count = 0;
    }
    if (this.count >= this.limit) throw busy(this.start + this.ms);
    this.count++;
  }
}

export const busy = (until: number) => new Refusal("share_busy", 429, until);
/** with the account's epoch: the device tells "removed" (its own) from "set up again elsewhere" (a newer one) */
export const notMember = (core: Core) => new Refusal("not_member", 403, undefined, undefined, epochOf(core));
export const stale = () => new Refusal("stale", 409);
export const pairingGone = (status = 404) => new Refusal("pairing_gone", status);

/** What the route handlers share: the storage, the clock, the waiters and the alarm. */
export interface Core {
  readonly storage: DurableObjectStorage;
  readonly sql: SqlStorage;
  readonly meta: Meta;
  /** the object's clock (ms) */
  now(): number;
  /** one alarm, armed while something can expire (§3.3) */
  armAlarm(delay?: number): void;
  membershipChanged(): void;
  recordsChanged(writer: string, seq: number): void;
  /** plan 540 stage 3: another device's sealed notice, on to a phone of the account that wants it */
  alert(writer: string, request: AlertRequest): Promise<string>;
  readonly answers: Waiters<{ ct: string }>;
  readonly pairs: Waiters<true>;
  /** §4.7: a join's changes (by its id) and new joins ("~pending") */
  readonly joinWaiters: Waiters<true>;
  readonly waiting: { n: number };
  readonly limits: { calls: Window; puts: Window };
}

/** a base64url field the Worker validated, as SQLite's blob */
export function blob(b64: string): ArrayBuffer {
  const bytes = fromBase64Url(b64);
  if (!bytes) throw new Refusal("bad_request", 400);
  return bytes.buffer as ArrayBuffer;
}

/** base64url without padding, in 32 KB chunks (a pull page is up to 4 MB) */
export function b64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export const initialized = (core: Core): boolean => core.meta.get("initialized") === "1";
export const epochOf = (core: Core): number => core.meta.num("epoch");

/** every share response's own part (§2.1) */
export function shareMeta(core: Core): ShareMeta {
  const rows = core.sql.exec<{ k: string; v: string }>("SELECT k, v FROM meta WHERE k IN ('gen', 'seq', 'epoch', 'devices_rev')").toArray();
  const of = (k: string) => Number(rows.find((r) => r.k === k)?.v ?? 0);
  // §4.7 items 1 and 7: a device added (members read the list) and live joins no one answered
  const joins = core.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM joins WHERE until > ? AND json ->> '$.state' = 'open'", core.now()).one().n;
  return { time: core.now(), gen: of("gen"), seq: of("seq"), epoch: of("epoch"), devicesRev: of("devices_rev"), joins };
}

export const ok = (core: Core, extra: object = {}): ShareReply => ({ status: 200, body: { ...shareMeta(core), ...extra } });

/** a device of the current epoch */
export function isMember(core: Core, installId: string): boolean {
  if (!initialized(core)) return false;
  const row = core.sql.exec<{ epoch: number }>("SELECT epoch FROM devices WHERE install_id = ?", installId).toArray()[0];
  return row?.epoch === epochOf(core);
}

/**
 * Plan 540: who Terno may wake. Before any device is set up that's the account's one phone (epoch 0, no key to prove
 * more than its session); after, only a member. Sync itself never asks this: it needs a member.
 */
export const wakeable = (core: Core, installId: string): boolean => !initialized(core) || isMember(core, installId);

/** a new epoch: no phone is registered under it yet, and what was said was named with the old key */
export function forgetPhones(core: Core): void {
  for (const table of ["phones", "mail_events", "notices"]) core.sql.exec(`DELETE FROM ${table}`);
}

/** The account's first epoch (in the caller's transaction). A phone that was alone registers again as a member, with new handles. */
export function setUp(core: Core, verifyKey: string): void {
  for (const [k, v] of [["initialized", 1], ["epoch", 1], ["verify_key", verifyKey]] as const) core.meta.set(k, v);
  forgetPhones(core);
}

/** Refuses a non-member; marks the device seen at most hourly (Devices' "last seen"). */
export function requireMember(core: Core, installId: string): void {
  const row = initialized(core) ? core.sql.exec<{ epoch: number; seen_at: number | null }>("SELECT epoch, seen_at FROM devices WHERE install_id = ?", installId).toArray()[0] : undefined;
  if (!row || row.epoch !== epochOf(core)) throw notMember(core);
  const now = core.now();
  if (row.seen_at === null || now - row.seen_at >= HOUR) core.sql.exec("UPDATE devices SET seen_at = ? WHERE install_id = ?", now, installId);
}

/** a signed body's epoch is the current one (the key the signature was checked with) */
export function requireEpoch(core: Core, epoch: number): void {
  if (epoch !== epochOf(core)) throw new Refusal("bad_signature", 403);
}

export function requireStepUp(call: ShareCall): void {
  if (!call.stepUp) throw new Refusal("step_up_required", 403);
}

/** joining's own: a code verified for this session, or the sign-in that just made it (§4.7 item 2) */
export function requireJoinStepUp(call: ShareCall): void {
  if (!call.stepUp && !call.fresh) throw new Refusal("step_up_required", 403);
}
