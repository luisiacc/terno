import type { SyncRecord } from "@terno/store";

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

/** A record another device wrote, as it's applied here. */
export interface RemoteChange {
  kind: string;
  key: string;
  /** the raw value (JSON text), whole, fields this build doesn't know included; "null" for a deletion */
  value: string;
  deleted: boolean;
  hlc: string;
  /** the mail account's `holds` token (base64url), or "" for an account-wide record */
  holds: string;
  /** a thread record's anchors (§5.2a), the earliest first; null for every other record */
  anchors: string[] | null;
}

export interface ApplyContext {
  /** applying never pushes back: a store command run here is in remote mode, and a change the engine is asked for meanwhile is none */
  readonly remote: true;
  /** the Terno account */
  readonly acct: string;
  readonly now: number;
}

/** What applying found: a thread record's local thread (null: none here yet, so it waits for its mail). */
export interface ApplyResult {
  threadId?: number | null;
}

/** A value this Mac holds, for seeding, a first join and the first upload of thread records. */
export interface LocalValue {
  key: string;
  /** JSON text */
  value: string;
  /** the mail account it's about; absent or "": account-wide */
  holds?: MailAccountRef | "";
  anchors?: string[] | null;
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
  /** order within a pulled page, lower first (custom themes before the choices naming them); clears and deletions always come first */
  readonly order?: number;
  /** a value that clears something (an unpinned pin, a cleared reminder): applied before additions, as deletions are */
  isClear?(value: unknown): boolean;
  /**
   * Applies another device's record through the same store command the UI uses, in remote mode. A value this build
   * can't apply (it fails today's validation) throws or returns: it's logged by kind and kept in the mirror as it is.
   */
  applyRemote(change: RemoteChange, ctx: ApplyContext): Promise<ApplyResult | void>;
  /** this Mac's values in stable key order, after `after`, at most `limit` (seeding, a first join, a first upload) */
  localValues?(after: string | null, limit: number): Promise<LocalValue[]>;
  /** only values that differ from the defaults are pushed at a first seed or join (§5.4); absent: every value differs */
  differsFromDefault?(key: string, value: string): boolean;
  /** the family's first join, instead of the default (one adapter of the family at most) */
  firstJoin?(ctx: FirstJoinContext): Promise<void>;
  /**
   * Within the family's default first join, this kind's own instead of "the account's value wins" for it alone (plan 348:
   * the AI switches that only tighten, a union bounded by this Mac's limit). It keeps, applies and contributes through `ctx`.
   */
  joinKind?(ctx: FirstJoinContext): Promise<void>;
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
