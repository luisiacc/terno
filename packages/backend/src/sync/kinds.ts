import type { SyncOutboxEntry, SyncRecord } from "@terno/store";
import { normalizeAddress } from "@terno/sync";

/**
 * Plan 320 §5, the build layout's seam: a record kind plugs into the engine through one adapter. Plans 348 and 321 add
 * theirs (`set`, `acct`, `senderVis`, `cat`, `filter`, `threadCats`, `done`, thread records with anchors…) by registering
 * them; the engine does the rest (sealing, ids, clocks, the outbox, pulls, seeding, the first join).
 *
 * A local change to a synced thing: the store command that makes it asks the engine for its `SyncChange`
 * (`engine.change(kind, key, …)`, null when this Mac doesn't sync) and writes it in its own transaction with the store's
 * `writeSyncChange`, then tells the engine (`engine.changed()`), which pushes. A kind with no table of its own writes
 * through `engine.writeLocal`.
 */

/** A mail account, as `holds` and address tokens name it (provider kind and address: Gmail and IMAP are two). */
export interface MailAccountRef {
  kind: string;
  email: string;
}

/**
 * A mail account as this Mac's mirror, outbox and snapshot name it: the provider kind and the normalized address, in the
 * clear and the same in every epoch. The epoch's `holds` token is computed from it only at the wire (sealing, pulling),
 * so nothing kept here goes stale when the key changes (plan 320's substrate review, G2).
 */
export function accountKey(ref: MailAccountRef): string {
  return `${ref.kind}\u0000${normalizeAddress(ref.email)}`;
}

/** the mail account an `accountKey` names; null for anything else */
export function accountOfKey(key: string): MailAccountRef | null {
  const at = key.indexOf("\u0000");
  return at > 0 && at < key.length - 1 ? { kind: key.slice(0, at), email: key.slice(at + 1) } : null;
}

/** A record another device wrote, as it's applied here. */
export interface RemoteChange {
  kind: string;
  key: string;
  /** the raw value (JSON text), whole, fields this build doesn't know included; "null" for a deletion */
  value: string;
  deleted: boolean;
  hlc: string;
  /** the mail account it's about (`accountKey`), or "" for an account-wide record */
  holds: string;
  /** a thread record's anchors (§5.2a), the earliest first; null for every other record */
  anchors: string[] | null;
}

export interface ApplyContext {
  /** applying never pushes back: a store command run here is in remote mode (it asks the engine for no change) */
  readonly remote: true;
  /** the Terno account */
  readonly acct: string;
  readonly now: number;
}

/**
 * What applying found: a thread record's local thread (null: none here yet, so it waits for its mail), or that the value
 * was ignored (`ignored`: why, for the log; this build can't apply it). Nothing (or no `ignored`): applied.
 */
export interface ApplyResult {
  threadId?: number | null;
  ignored?: string;
}

/**
 * A value this build can't apply (it fails today's validation): thrown by an adapter, it's kept in the mirror as it came
 * and logged by kind, as `{ ignored }` is. Any other error is a storage failure: the page isn't committed and is pulled
 * again (plan 320's substrate review, A3).
 */
export class InvalidRecord extends Error {
  // i18n-ignore: logged by kind only, never shown
  constructor(message = "not a value this build can apply") {
    super(message);
    this.name = "InvalidRecord";
  }
}

/** A value this Mac holds, for seeding, a first join and the first upload of thread records. */
export interface LocalValue {
  key: string;
  /** JSON text */
  value: string;
  /** the mail account it's about; absent or "": account-wide */
  holds?: MailAccountRef | "";
  anchors?: string[] | null;
  /** a thread record's local thread (its first upload binds the mirror's row to it) */
  threadId?: number;
}

/**
 * Plan 420: a value the person decided before this Mac recorded it (before it synced, or while no engine ran): it goes up
 * at the time they decided it (`at`, its clock), so a newer act on any device still wins it.
 */
export interface PastValue extends LocalValue {
  /** when it was decided, on this device's clock (its record's clock is this on the server's time: Astra's review, 7) */
  at: number;
  /** what it says, as `PastRecords.state` reads a record: a record the account holds saying the same is never sent again */
  state: string;
  /** the adapter's own name for the row it read (`unchanged` reads it again) */
  ref: string;
}

/** Plan 420: an ungated kind's past decisions, for the first upload in place of `localValues` (each at its own time). */
export interface PastRecords {
  /**
   * A page in the adapter's own order (its cursor, `after`; null: the start) of what was decided at or after `since`, each
   * read row counted against `limit` (kept or not); `next`: where the next page starts, null at the end.
   */
  page(after: string | null, limit: number, since: number): Promise<{ values: PastValue[]; next: string | null }>;
  /** a record's value, as `PastValue.state` names one; null: unreadable */
  state(value: unknown): string | null;
  /** of these, those whose rows are still as their page read them (asked just before they're written) */
  unchanged(values: readonly PastValue[]): Promise<PastValue[]>;
}

/** A family's first join, when a kind of it decides by more than "the account's value wins" (plan 321's names). */
export interface FirstJoinContext {
  readonly acct: string;
  /** the account's records of a kind, as pulled into the mirror, in stable key order */
  accountRecords(kind: string): AsyncGenerator<SyncRecord>;
  /** applies one as a pull would (remote mode) */
  apply(record: SyncRecord): Promise<void>;
  /** queues this Mac's own value for the account, under a new clock */
  contribute(kind: string, key: string, value: unknown, holds?: MailAccountRef | ""): Promise<void>;
  /** keeps this Mac's value as it was, for "Use this Mac's settings instead" */
  keep(kind: string, key: string, value: string): void;
  /** plan 348 §5: a union past this Mac's own limit kept the newest; this many of this Mac's own weren't added (the note says so) */
  notAdded(kind: string, count: number): void;
  /**
   * This Mac's own values of a kind as they were before the join, from the snapshot taken first (plan 348's code review,
   * G11): a join resumed after a quit reads these, never the store it already changed. Null for a join an older build
   * began (read the store, as then).
   */
  own(kind: string): Map<string, string> | null;
}

/** What a capped collection's kinds settle against (plan 348 §5; the code review's A5). */
export interface SettleContext {
  signal?: AbortSignal;
  /** the account's winning records of a kind (the mirror, and a first join's contributions over it), in no set order */
  records(kind: string): AsyncGenerator<SyncRecord>;
}

export interface KindAdapter {
  /** the record kind (`recordKindSchema`: never "/", never `seed`, the engine's own) */
  readonly kind: string;
  /**
   * The seeding family it belongs to (§5.4): its records are seeded in one atomic push and merged once at a device's
   * first join. Null: ungated (thread records, `device`): merged by clock alone, uploaded in background slices.
   */
  readonly family: string | null;
  /** the server's eviction mark: 0 not a thread record, 1 a machine's decision, 2 the person's */
  readonly thread?: 0 | 1 | 2;
  /** the server deletes a record this long after its clock (clears, done-records, acts); none: lasting */
  readonly ttlMs?: number;
  /** a value's own expiry, over `ttlMs` (plan 348: an unpinned pin or a cleared reminder goes after 120 days, a pin lasts) */
  ttlFor?(value: unknown): number | undefined;
  /** order within a pulled page, lower first (custom themes before the choices naming them); clears and deletions always come first */
  readonly order?: number;
  /**
   * The value is the whole state (a pin, a reminder or its clear, a thread's set of categories, an approval): a local change
   * replaces the mirror's value instead of being written onto it, so nothing of an earlier state is inherited (a clear's
   * `cleared`, an undo's `undo`; plan 321's code review, A9). Absent: written onto the mirror's raw value, so a field a newer
   * release added survives (§5.1).
   */
  readonly whole?: boolean;
  /**
   * False: the family's values aren't kept at its first join for "Use this Mac's settings instead" (plan 348's restore is
   * for settings and choices). Plan 321's categories and filters merge by name at the join instead, rewriting merged
   * rows' `sync_id`s, so putting a snapshot back would make each merged category and filter twice (the code review's G8).
   */
  readonly restore?: false;
  /**
   * Plan 475 stage 5: a record of this kind that the server refuses, or that's too large to seal, is held, never dropped:
   * it stays queued and the engine says so (`EngineHost.held`), and it's tried again on the engine's next start or
   * change. Absent: dropped and logged, as a value too large to sync is (§3.3).
   */
  readonly holdRefused?: true;
  /** A revision history can omit ancestors whose supersession markers have expired in a new epoch. */
  reconcileRows?(rows: AsyncIterable<SyncRecord>, now: number): AsyncIterable<SyncRecord>;
  /** Immutable revisions can be folded until dispatched. A definite refusal makes them eligible again. */
  publishing?(entries: readonly SyncOutboxEntry[]): Promise<(seq: number | null) => Promise<void>>;
  /** a value that clears something (an unpinned pin, a cleared reminder): applied before additions, as deletions are */
  isClear?(value: unknown): boolean;
  /**
   * Applies another device's record through the same store command the UI uses, in remote mode. A value this build
   * can't apply (it fails today's validation) returns `{ ignored }` or throws `InvalidRecord` (a store command's
   * BAD_REQUEST counts too): it's logged by kind and kept in the mirror as it is. Anything else thrown is a storage
   * failure: the pull stops there, and the record is applied again from the next.
   */
  applyRemote(change: RemoteChange, ctx: ApplyContext): Promise<ApplyResult | void>;
  /** this Mac's values in stable key order, after `after`, at most `limit` (seeding, a first join, a first upload) */
  localValues?(after: string | null, limit: number): Promise<LocalValue[]>;
  /**
   * Plan 420: an ungated kind's past decisions, uploaded in its place (`localValues` is for seeding and joins): on each
   * engine's first pull, from where the last pass began, so what was decided while no engine ran goes up too.
   */
  readonly past?: PastRecords;
  /**
   * Plan 420 (revision 6): after a pulled slice's mirror rows are written, the records it left waiting (applied before their
   * mail or row was here): a reader that wrote the row meanwhile may have missed them, so they're looked at again.
   */
  waited?(records: readonly { key: string; hlc: string }[]): void;
  /**
   * Plan 420 (Astra's review, 5): a slice of the records still waiting for their mail or row when an engine starts (once a
   * run, after its first pull): a landing missed while no engine ran (the reader wrote the row then) is made now.
   */
  land?(records: readonly SyncRecord[]): Promise<void>;
  /** only values that differ from the defaults are pushed at a first seed or join (§5.4); absent: every value differs */
  differsFromDefault?(key: string, value: string): boolean;
  /** the family's first join, instead of the default (one adapter of the family at most) */
  firstJoin?(ctx: FirstJoinContext): Promise<void>;
  /**
   * Within the family's default first join, this kind's own instead of "the account's value wins" for it alone (plan 348:
   * the AI switches that only tighten, a union bounded by this Mac's limit). It keeps, applies and contributes through `ctx`.
   */
  joinKind?(ctx: FirstJoinContext): Promise<void>;
  /**
   * Plan 348 §5 (the code review's A5): a capped collection (snippets, custom themes, favourites, the per-sender lists)
   * keeps the same members on every device: from the account's winning records, the newest by the value's own time (or
   * its clock), ties by key, within the app's limit (`retain`). Run after a pull applied any record of the kind, at the
   * end of a first join, and after a restore; what isn't kept is taken off here and never pushed. One function shared by
   * the kinds of one collection runs once.
   */
  settle?(ctx: SettleContext): Promise<void>;
  /**
   * Applies what `applyRemote` held back to write together (plan 348's code review, G14: a slice's settings in one write
   * and one event to the windows). Called after each slice, a first join, a restore and an account's records; a storage
   * failure throws, as `applyRemote` would.
   */
  flush?(): Promise<void>;
  /**
   * The value a key of this kind has when this Mac has none of it (plan 348's code review, A4/G3: a restore clears what the
   * account added since the join): a tombstone, or a clear's value; undefined: never cleared (a setting this build doesn't
   * know, an account this Mac doesn't hold).
   */
  cleared?(key: string): Promise<{ deleted: true } | { value: unknown } | undefined>;
}

/** The engine's own kind: a family's seeded mark, written in the family's seed push (its value: whether it was seeded fresh). */
export const SEED_KIND = "seed";
/** Plan 320 §4.3: each device's name, sealed (only a holder of R writes one; the opener says "Added" when it appears). */
export const DEVICE_KIND = "device";

export class KindRegistry {
  private readonly adapters = new Map<string, KindAdapter>();

  register(adapter: KindAdapter): this {
    if (adapter.kind === SEED_KIND || adapter.kind.includes("/")) throw new Error(`${adapter.kind} can't be a record kind`);
    if (this.adapters.has(adapter.kind)) throw new Error(`${adapter.kind} is registered twice`);
    if (adapter.firstJoin && adapter.family && this.family(adapter.family).some((a) => a.firstJoin)) throw new Error(`${adapter.family} has two first joins`);
    this.adapters.set(adapter.kind, adapter);
    return this;
  }

  get(kind: string): KindAdapter | undefined {
    return this.adapters.get(kind);
  }

  /** every kind this build knows (the engine's `seed` included), as a pull names them */
  kinds(): string[] {
    return [SEED_KIND, ...this.adapters.keys()];
  }

  /** the seeding families and their kinds, in registration order */
  families(): Map<string, KindAdapter[]> {
    const out = new Map<string, KindAdapter[]>();
    for (const a of this.adapters.values()) if (a.family) out.set(a.family, [...(out.get(a.family) ?? []), a]);
    return out;
  }

  family(family: string): KindAdapter[] {
    return [...this.adapters.values()].filter((a) => a.family === family);
  }

  /** the ungated kinds (no family) */
  ungated(): KindAdapter[] {
    return [...this.adapters.values()].filter((a) => a.family === null);
  }
}

/** The `device` record's value: a name the person reads in Devices, and when the device was added. */
export interface DeviceRecordValue {
  name: string;
  addedAt: number;
}

export function readDeviceRecord(value: string): DeviceRecordValue | null {
  try {
    const v = JSON.parse(value) as Partial<DeviceRecordValue> | null;
    return v && typeof v.name === "string" && v.name.trim() && typeof v.addedAt === "number" ? { name: v.name.trim().slice(0, 200), addedAt: v.addedAt } : null;
  } catch {
    return null;
  }
}

/**
 * Plan 320 §4.3: the first adapter. Account-free and ungated; its stable key is the install id. Nothing to apply: Devices
 * reads names from the mirror, and the engine tells the pairing when the device it added wrote its own.
 */
export const deviceAdapter: KindAdapter = {
  kind: DEVICE_KIND,
  family: null,
  applyRemote: async () => {},
};
