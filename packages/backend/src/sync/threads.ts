import type { Account } from "@terno/core";
import type { MailStore, SyncChange, SyncMessageRow, SyncRecord } from "@terno/store";
import { joinChanges } from "./changes";
import type { RecordsEngine } from "./engine";
import { accountKey, InvalidRecord, type ApplyResult, type KindAdapter, type LocalValue, type MailAccountRef, type RemoteChange } from "./kinds";

/**
 * Plan 320 §5.2a (built with plan 321): threads and messages named the same on every device, and the records about them
 * (plan 348's `pin`, `reminder`, `needsYou`; plan 321's `threadCats`, `decision`, `reject`, `done`).
 *
 * **Names.** A record's stable key is its mail account (`accountKey`: provider kind and address, so Gmail and IMAP of one
 * mailbox are two accounts here) and, after `\u0001`, what it's about:
 * - a message: its stable key, Gmail's or Outlook's own id, or IMAP's Message-ID when only one message of the account has it
 *   (otherwise it has none, and a record about it stays on this device);
 * - a thread: `t:` and Gmail's thread id; elsewhere `m:` and the earliest stable message key this device knows in it. A
 *   thread that already has records keeps their ids (a device holding only a thread's end updates the record a device with
 *   its start wrote), and where it has two (two devices acting offline) a write goes under both.
 *
 * **Anchors.** A thread record carries the earliest stable key and the 19 newest (a message record its own); a pulled
 * record finds its local thread by Gmail's thread id or its anchors, through the stores' existing indexes. One whose mail
 * isn't here waits in the mirror (bounded: `pruneWaiting`, 10,000 and 30 days) and applies when ingest inserts a message
 * an anchor names (`arrived`, after the ingest's transaction, never inside it).
 *
 * **Folding.** A thread's state for a kind is always its newest record of that kind, whatever order they came in: applying
 * one folds every record bound to the thread (and those applied earlier in the same page), and a merge folds the survivor
 * again (the store moves the mirror's rows with it).
 *
 * The API plan 321's adapters use: `threadRef`/`messageRef` (the keys, anchors and `holds` a local thread or message
 * writes under), `threadChange`/`messageChange` (a local command's records, for its own transaction), `threadKind`/
 * `messageKind` (an adapter from a small spec: read, compare, apply, list), and `arrived` (ingest's hook).
 */

const SEP = "\u0001";
/** the newest stable keys a thread record carries besides its earliest (§5.2a) */
export const ANCHORS_NEWEST = 19;
/** a long thread's messages looked at for its keys: its earliest and its newest (the middle names nothing) */
const EARLIEST_LOOKED = 20;
const NEWEST_LOOKED = 40;
/** waiting records pruned at most this many a slice */
const PRUNE_SLICE = 500;
/** a prune after waiting records arrived, this long after (one for a burst; no timer while nothing waits) */
const PRUNE_AFTER_MS = 2_000;
/** records applied in the current page, by kind and thread, at most (a page's slice is far fewer) */
const RECENT_MAX = 10_000;
/** …and for this long */
const RECENT_MS = 60_000;
/** accounts read once for a burst of lookups */
const ACCOUNTS_FRESH_MS = 1_000;

/** A local thread as its records name it. */
export interface ThreadRef {
  accountId: number;
  /** its `holds` */
  account: MailAccountRef;
  /** the stable keys its records are written under (one, or each id the thread already has) */
  keys: string[];
  anchors: string[];
}

/** A local message as its records name it. */
export interface MessageRef {
  accountId: number;
  account: MailAccountRef;
  messageId: number;
  threadId: number;
  /** the record's stable key */
  key: string;
  /** the message's own stable key (its one anchor) */
  msgKey: string;
}

/** A thread kind: how its values read, compare and apply; the module does the naming, waiting and folding. */
export interface ThreadKindSpec<V> {
  kind: string;
  /** the server's eviction mark: 2 the person's (default), 1 a machine's */
  mark?: 1 | 2;
  ttlMs?: number;
  /** a value's own expiry, over `ttlMs` */
  ttlFor?(value: V): number | undefined;
  /** a value as this build reads it; null: one it can't apply */
  read(raw: unknown): V | null;
  /** a value that clears something (applied before additions in a page, and equal to nothing here) */
  isClear(value: V): boolean;
  /** what the thread has here now (null: nothing) */
  current(threadId: number): Promise<V | null>;
  /** whether two states are the same (null: nothing, which a clear is) */
  same(a: V | null, b: V | null): boolean;
  /** puts the folded value on the thread through the UI's command in remote mode (`{ ignored }`: past a limit, kept here as is) */
  apply(threadId: number, value: V): Promise<{ ignored?: string } | void>;
  /** the threads with a value here, for the first upload (a kind's limit bounds them) */
  local?(): Promise<{ threadId: number; value: V }[]>;
}

/** A message kind: one record a message, no folding. */
export interface MessageKindSpec<V> {
  kind: string;
  mark?: 1 | 2;
  ttlMs?: number;
  ttlFor?(value: V): number | undefined;
  read(raw: unknown): V | null;
  isClear(value: V): boolean;
  /** applies it to the message through the UI's command in remote mode */
  apply(messageId: number, value: V): Promise<{ ignored?: string } | void>;
  /** the messages with a value here, for the first upload */
  local?(): Promise<{ messageId: number; value: V }[]>;
}

export interface SyncThreadsHost {
  store: Pick<MailStore, "syncIdentity" | "syncRecords" | "accounts">;
  /** the records engine while this Mac syncs */
  engine(): RecordsEngine | null;
  now(): number;
  yieldTurn(): Promise<void>;
  log(level: "info" | "warn", message: string, extra?: unknown): void;
}

/** A record's stable key: its mail account and what it names. */
export function recordKey(account: MailAccountRef, part: string): string {
  return `${accountKey(account)}${SEP}${part}`;
}

/** a record's stable key split: its mail account (`accountKey`) and what it names; null for anything else */
export function splitKey(key: string): { account: string; part: string } | null {
  const at = key.indexOf(SEP);
  return at > 0 && at < key.length - 1 ? { account: key.slice(0, at), part: key.slice(at + 1) } : null;
}

/** what a message's stable key is looked up by, on this kind of account */
const lookupBy = (kind: string): "provider" | "rfc" => (kind === "imap" ? "rfc" : "provider");

/** a message's own key on this kind of account, before the account-wide uniqueness an IMAP Message-ID needs */
const rawKey = (kind: string, m: SyncMessageRow): string | null => (kind === "imap" ? m.rfcMessageId : m.providerMsgId) || null;

/** a local change's mirror rows bound to the thread they're about (they never wait: their mail is here) */
const bound = (change: SyncChange | null, threadId: number): SyncChange | null => (change ? { ...change, mirror: (change.mirror ?? []).map((m) => ({ ...m, threadId })) } : null);

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export class SyncThreads {
  /** every adapter this module made, by kind (a waiting record that arrives is applied through its own) */
  private readonly adapters = new Map<string, KindAdapter>();
  private readonly threadKinds = new Map<string, ThreadKindSpec<unknown>>();
  /** the newest record applied lately per kind and thread (the mirror has it only after the page's slice) */
  private readonly recent = new Map<string, { hlc: string; value: string; at: number }>();
  private accountsRead: { at: number; list: Promise<Account[]> } | null = null;
  private chain: Promise<void> = Promise.resolve();
  private pruneTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  /** plan 420: the prunes of kinds that keep their own bound (acts), run with the shared one */
  private readonly ownPrunes: ((acct: string, limit: number) => Promise<{ more: boolean }>)[] = [];

  constructor(private readonly host: SyncThreadsHost) {}

  /** plan 420: a kind's own prune of its waiting records (a slice at a time), run whenever the shared one is */
  pruneAlso(prune: (acct: string, limit: number) => Promise<{ more: boolean }>): void {
    this.ownPrunes.push(prune);
  }

  stop(): void {
    this.stopped = true;
    if (this.pruneTimer) clearTimeout(this.pruneTimer);
    this.pruneTimer = null;
  }

  private accounts(): Promise<Account[]> {
    // (the process's own clock: a cache's age, not a record's time)
    const now = performance.now();
    if (!this.accountsRead || now - this.accountsRead.at > ACCOUNTS_FRESH_MS) this.accountsRead = { at: now, list: this.host.store.accounts.list() };
    return this.accountsRead.list;
  }

  private async accountOf(key: string): Promise<Account | null> {
    return (await this.accounts()).find((a) => accountKey(a) === key) ?? null;
  }

  // ───────────────────────────── names ─────────────────────────────

  /** The keys, anchors and `holds` a local thread's records are written under; null: it has none (no stable key yet). */
  async threadRef(threadId: number): Promise<ThreadRef | null> {
    const store = this.host.store.syncIdentity;
    const t = await store.thread(threadId);
    if (!t) return null;
    const account = (await this.accounts()).find((a) => a.id === t.accountId);
    if (!account) return null;
    const ref: MailAccountRef = { kind: account.kind, email: account.email };
    const all = t.messages;
    const looked = all.length > EARLIEST_LOOKED + NEWEST_LOOKED ? [...all.slice(0, EARLIEST_LOOKED), ...all.slice(-NEWEST_LOOKED)] : all;
    const shared = account.kind === "imap" ? await store.sharedRfc(t.accountId, looked.flatMap((m) => (m.rfcMessageId ? [m.rfcMessageId] : []))) : new Set<string>();
    const keys = looked.map((m) => rawKey(account.kind, m)).filter((k): k is string => !!k && !shared.has(k));
    const earliest = keys[0] ?? null;
    const anchors = earliest === null ? [] : [earliest, ...keys.slice(1).reverse().filter((k) => k !== earliest).slice(0, ANCHORS_NEWEST)];
    const own = t.providerThreadId ? `t:${t.providerThreadId}` : earliest !== null ? `m:${earliest}` : null;
    const existing = await this.existingParts(threadId, accountKey(ref));
    const parts = existing.length ? existing : own ? [own] : [];
    if (!parts.length) return null;
    return { accountId: t.accountId, account: ref, keys: parts.map((p) => recordKey(ref, p)), anchors: [...new Set(anchors)] };
  }

  /** the thread ids the thread's records already have (its own account's), sorted */
  private async existingParts(threadId: number, account: string): Promise<string[]> {
    const engine = this.host.engine();
    if (!engine) return [];
    const parts = new Set<string>();
    for (const r of await this.host.store.syncRecords.byThread(engine.acct, threadId)) {
      if (!this.threadKinds.has(r.kind)) continue;
      const split = splitKey(r.key);
      if (split && split.account === account) parts.add(split.part);
    }
    return [...parts].sort();
  }

  /** A local message's record key and its own stable key; null: it has none (an IMAP Message-ID another message shares, or none yet). */
  async messageRef(messageId: number): Promise<MessageRef | null> {
    const [m] = await this.host.store.syncIdentity.messages([messageId]);
    if (!m) return null;
    const account = (await this.accounts()).find((a) => a.id === m.accountId);
    if (!account) return null;
    const msgKey = rawKey(account.kind, m);
    if (!msgKey) return null;
    if (account.kind === "imap" && (await this.host.store.syncIdentity.sharedRfc(m.accountId, [msgKey])).size) return null;
    const ref: MailAccountRef = { kind: account.kind, email: account.email };
    return { accountId: m.accountId, account: ref, messageId: m.id, threadId: m.threadId, key: recordKey(ref, msgKey), msgKey };
  }

  /** `messageRef` for many at once (plan 420: a page of past acts): one read of the messages, one IMAP check an account */
  async messageRefs(messageIds: readonly number[]): Promise<Map<number, MessageRef>> {
    const out = new Map<number, MessageRef>();
    if (!messageIds.length) return out;
    const accounts = new Map((await this.accounts()).map((a) => [a.id, a]));
    const rows = (await this.host.store.syncIdentity.messages([...new Set(messageIds)])).flatMap((m) => {
      const account = accounts.get(m.accountId);
      const msgKey = account ? rawKey(account.kind, m) : null;
      return account && msgKey ? [{ m, account, msgKey }] : [];
    });
    const imap = new Map<number, string[]>();
    for (const r of rows) if (r.account.kind === "imap") imap.set(r.m.accountId, [...(imap.get(r.m.accountId) ?? []), r.msgKey]);
    const shared = new Map<number, Set<string>>();
    for (const [accountId, keys] of imap) shared.set(accountId, await this.host.store.syncIdentity.sharedRfc(accountId, keys));
    for (const { m, account, msgKey } of rows) {
      if (shared.get(m.accountId)?.has(msgKey)) continue;
      const ref: MailAccountRef = { kind: account.kind, email: account.email };
      out.set(m.id, { accountId: m.accountId, account: ref, messageId: m.id, threadId: m.threadId, key: recordKey(ref, msgKey), msgKey });
    }
    return out;
  }

  /** A pulled thread record's local thread (Gmail's thread id, else the first anchor here); null: its mail isn't here. */
  async resolveThread(change: Pick<RemoteChange, "key" | "holds" | "anchors">): Promise<number | null> {
    const split = splitKey(change.key);
    if (!split || (change.holds && split.account !== change.holds)) throw new InvalidRecord();
    const account = await this.accountOf(split.account);
    if (!account) return null;
    const store = this.host.store.syncIdentity;
    if (split.part.startsWith("t:")) {
      const id = await store.threadByProvider(account.id, split.part.slice(2));
      if (id !== null) return id;
    }
    const anchors = change.anchors?.length ? change.anchors : split.part.startsWith("m:") ? [split.part.slice(2)] : [];
    if (!anchors.length) return null;
    const found = await store.find(account.id, lookupBy(account.kind), anchors);
    // an IMAP Message-ID two messages here share names neither (G13): it's skipped, as a writer here never names by it
    const shared = account.kind === "imap" && found.size ? await store.sharedRfc(account.id, [...found.keys()]) : null;
    for (const a of anchors) {
      const hit = found.get(a);
      if (hit && !shared?.has(a)) return hit.threadId;
    }
    return null;
  }

  /** A pulled message record's local message; null: it isn't here. */
  async resolveMessage(change: Pick<RemoteChange, "key" | "holds">): Promise<{ messageId: number; threadId: number } | null> {
    const split = splitKey(change.key);
    if (!split || (change.holds && split.account !== change.holds)) throw new InvalidRecord();
    const account = await this.accountOf(split.account);
    if (!account) return null;
    const hit = (await this.host.store.syncIdentity.find(account.id, lookupBy(account.kind), [split.part])).get(split.part) ?? null;
    // ambiguous here (an IMAP Message-ID two messages share): none (G13)
    if (hit && account.kind === "imap" && (await this.host.store.syncIdentity.sharedRfc(account.id, [split.part])).size) return null;
    return hit;
  }

  // ───────────────────────────── local changes ─────────────────────────────

  /**
   * A local command's records for these threads' new values, for its own transaction (the store's `sync`): each written
   * under every id its thread has. Null when this Mac doesn't sync, or none of them has a stable key yet.
   */
  async threadChange(kind: string, items: readonly { threadId: number; value: unknown }[]): Promise<SyncChange | null> {
    const engine = this.host.engine();
    if (!engine || !items.length) return null;
    const parts: (SyncChange | null)[] = [];
    for (const { threadId, value } of items) {
      const ref = await this.threadRef(threadId);
      if (!ref) continue;
      for (const key of ref.keys) parts.push(bound(await engine.change(kind, key, { value }, { holds: ref.account, anchors: ref.anchors }), threadId));
    }
    return joinChanges(parts);
  }

  /** …and for messages' (one record a message) */
  async messageChange(kind: string, items: readonly { messageId: number; value: unknown }[]): Promise<SyncChange | null> {
    const engine = this.host.engine();
    if (!engine || !items.length) return null;
    const parts: (SyncChange | null)[] = [];
    for (const { messageId, value } of items) {
      const ref = await this.messageRef(messageId);
      if (ref) parts.push(bound(await engine.change(kind, ref.key, { value }, { holds: ref.account, anchors: [ref.msgKey] }), ref.threadId));
    }
    return joinChanges(parts);
  }

  /** a command committed a change: it's pushed shortly */
  written(change: SyncChange | null): void {
    if (change) this.host.engine()?.changed(change);
  }

  /** a turn of the event loop (the slicer's), for a kind's long walk */
  turn(): Promise<void> {
    return this.host.yieldTurn();
  }

  /** a capped list's kinds settle again (a local clear made room), after the pull running; nothing while this Mac doesn't sync */
  resettle(kinds: readonly string[]): void {
    this.host.engine()?.resettle(kinds).catch((error: unknown) => this.host.log("warn", "records sync: a list couldn't settle", error instanceof Error ? error.name : error));
  }

  // ───────────────────────────── kinds ─────────────────────────────

  /** An ungated thread kind's adapter: resolve, wait, fold, apply. */
  threadKind<V>(spec: ThreadKindSpec<V>): KindAdapter {
    const read = (raw: unknown) => spec.read(raw);
    const adapter: KindAdapter = {
      kind: spec.kind,
      family: null,
      thread: spec.mark ?? 2,
      // a thread's or a message's state, whole: a pin after a clear, a set after an undo inherit nothing (A9)
      whole: true,
      ...(spec.ttlMs ? { ttlMs: spec.ttlMs } : {}),
      ttlFor: (raw) => {
        const v = read(raw);
        return v === null ? undefined : spec.ttlFor?.(v);
      },
      isClear: (raw) => {
        const v = read(raw);
        return v !== null && spec.isClear(v);
      },
      applyRemote: async (change, ctx): Promise<ApplyResult> => {
        if (change.deleted || read(parse(change.value)) === null) throw new InvalidRecord();
        const threadId = await this.resolveThread(change);
        if (threadId === null) {
          this.pruneSoon();
          return { threadId: null };
        }
        this.noteRecent(spec.kind, threadId, change);
        await this.fold(spec, ctx.acct, threadId);
        return { threadId };
      },
      localValues: async (after) => {
        if (after !== null || !spec.local) return [];
        const out: LocalValue[] = [];
        for (const { threadId, value } of await spec.local()) {
          const ref = await this.threadRef(threadId);
          if (ref) for (const key of ref.keys) out.push({ key, value: JSON.stringify(value), holds: ref.account, anchors: ref.anchors, threadId });
          await this.host.yieldTurn();
        }
        return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      },
    };
    this.adapters.set(spec.kind, adapter);
    this.threadKinds.set(spec.kind, spec as ThreadKindSpec<unknown>);
    return adapter;
  }

  /** A message kind's adapter: resolve, wait, apply. */
  messageKind<V>(spec: MessageKindSpec<V>): KindAdapter {
    const read = (raw: unknown) => spec.read(raw);
    const adapter: KindAdapter = {
      kind: spec.kind,
      family: null,
      thread: spec.mark ?? 2,
      // a thread's or a message's state, whole: a pin after a clear, a set after an undo inherit nothing (A9)
      whole: true,
      ...(spec.ttlMs ? { ttlMs: spec.ttlMs } : {}),
      ttlFor: (raw) => {
        const v = read(raw);
        return v === null ? undefined : spec.ttlFor?.(v);
      },
      isClear: (raw) => {
        const v = read(raw);
        return v !== null && spec.isClear(v);
      },
      applyRemote: async (change): Promise<ApplyResult> => {
        const value = change.deleted ? null : read(parse(change.value));
        if (value === null) throw new InvalidRecord();
        const hit = await this.resolveMessage(change);
        if (!hit) {
          this.pruneSoon();
          return { threadId: null };
        }
        const r = await spec.apply(hit.messageId, value);
        if (r?.ignored) this.host.log("warn", `records sync: a ${spec.kind} record wasn't applied`, r.ignored);
        return { threadId: hit.threadId };
      },
      localValues: async (after) => {
        if (after !== null || !spec.local) return [];
        const out: LocalValue[] = [];
        for (const { messageId, value } of await spec.local()) {
          const ref = await this.messageRef(messageId);
          if (ref) out.push({ key: ref.key, value: JSON.stringify(value), holds: ref.account, anchors: [ref.msgKey], threadId: ref.threadId });
          await this.host.yieldTurn();
        }
        return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      },
    };
    this.adapters.set(spec.kind, adapter);
    return adapter;
  }

  private noteRecent(kind: string, threadId: number, change: RemoteChange): void {
    if (this.recent.size >= RECENT_MAX) this.recent.clear();
    const k = `${kind}\u0000${threadId}`;
    const had = this.fresh(k);
    if (!had || change.hlc > had.hlc) this.recent.set(k, { hlc: change.hlc, value: change.value, at: performance.now() });
  }

  /** a record applied within the last minute (a page's slices are seconds apart; the mirror holds it after) */
  private fresh(k: string): { hlc: string; value: string } | null {
    const r = this.recent.get(k);
    if (!r) return null;
    if (performance.now() - r.at <= RECENT_MS) return r;
    this.recent.delete(k);
    return null;
  }

  /**
   * The thread's state for a kind from all its records, newest clock first (the mirror's bound to it, and any applied this
   * page that the mirror doesn't hold yet), put on the thread when it differs from what's there.
   */
  private async fold<V>(spec: ThreadKindSpec<V>, acct: string, threadId: number): Promise<void> {
    let best: { hlc: string; value: string } | null = null;
    for (const r of await this.host.store.syncRecords.byThread(acct, threadId)) if (r.kind === spec.kind && !r.deleted && (!best || r.hlc > best.hlc)) best = r;
    const recent = this.fresh(`${spec.kind}\u0000${threadId}`);
    if (recent && (!best || recent.hlc > best.hlc)) best = recent;
    const value = best ? spec.read(parse(best.value)) : null;
    if (value === null) return;
    const here = await spec.current(threadId);
    if (spec.same(here, spec.isClear(value) ? null : value)) return;
    const r = await spec.apply(threadId, value);
    if (r?.ignored) this.host.log("warn", `records sync: a ${spec.kind} record wasn't applied`, r.ignored);
  }

  /** a thread's state for these kinds folded again from all its records (a category they named arrived) */
  async refold(kinds: readonly string[], threadId: number): Promise<void> {
    const engine = this.host.engine();
    if (!engine || this.stopped) return;
    for (const kind of kinds) {
      const spec = this.threadKinds.get(kind);
      if (spec) await this.fold(spec, engine.acct, threadId);
    }
  }

  // ───────────────────────────── ingest ─────────────────────────────

  /**
   * After an ingest slice committed (never inside it, so ingest never waits on this): the records waiting for these
   * messages apply now and bind to their threads, and the threads that took in another fold again. Queued one at a time;
   * nothing at all while this Mac doesn't sync.
   */
  arrived(messageIds: readonly number[], merged: readonly number[] = []): Promise<void> {
    if (this.stopped || !this.host.engine() || (!messageIds.length && !merged.length)) return this.chain;
    const run = this.chain.then(() => this.arrive(messageIds, merged));
    this.chain = run.catch((error: unknown) => this.host.log("warn", "records sync: arrived mail's records couldn't be applied", error instanceof Error ? error.name : error));
    return this.chain;
  }

  private async arrive(messageIds: readonly number[], merged: readonly number[]): Promise<void> {
    const engine = this.host.engine();
    if (!engine || this.stopped) return;
    const acct = engine.acct;
    const store = this.host.store;
    if (messageIds.length) {
      const accounts = new Map((await this.accounts()).map((a) => [a.id, a]));
      const keys = new Set<string>();
      for (const m of await store.syncIdentity.messages(messageIds)) {
        const a = accounts.get(m.accountId);
        const k = a ? rawKey(a.kind, m) : null;
        if (k) keys.add(k);
      }
      // (a record waiting for another account's message of the same key resolves to nothing and waits on)
      for (const r of keys.size ? await store.syncRecords.waiting(acct, [...keys]) : []) {
        if (this.stopped || this.host.engine() !== engine) return;
        await this.applyWaiting(acct, r);
        await this.host.yieldTurn();
      }
    }
    for (const threadId of merged) {
      if (this.stopped || this.host.engine() !== engine) return;
      const kinds = new Set((await store.syncRecords.byThread(acct, threadId)).map((r) => r.kind));
      for (const kind of kinds) {
        const spec = this.threadKinds.get(kind);
        if (spec) await this.fold(spec, acct, threadId);
      }
      await this.host.yieldTurn();
    }
  }

  private async applyWaiting(acct: string, r: SyncRecord): Promise<void> {
    const adapter = this.adapters.get(r.kind);
    if (!adapter) return;
    try {
      const result = await adapter.applyRemote({ kind: r.kind, key: r.key, value: r.value, deleted: r.deleted, hlc: r.hlc, holds: r.holds, anchors: r.anchors }, { remote: true, acct, now: this.host.now() });
      if (result && "threadId" in result && result.threadId != null) await this.host.store.syncRecords.bindThread(acct, r.kind, r.key, result.threadId);
    } catch (error) {
      if (!(error instanceof InvalidRecord)) throw error;
      this.host.log("warn", `records sync: a ${r.kind} record couldn't be applied`, error.name);
    }
  }

  /** a prune of the waiting records, once, shortly (a burst of them is one; plan 320 §6's acts wait here too) */
  pruneSoon(): void {
    if (this.stopped || this.pruneTimer) return;
    this.pruneTimer = setTimeout(() => {
      this.pruneTimer = null;
      this.chain = this.chain.then(() => this.prune()).catch((error: unknown) => this.host.log("warn", "records sync: waiting records couldn't be pruned", error instanceof Error ? error.name : error));
    }, PRUNE_AFTER_MS);
    (this.pruneTimer as { unref?: () => void }).unref?.();
  }

  /** §5.2a: waiting records past 30 days go, then the oldest past 10,000, in slices; then the kinds' own (plan 420) */
  async prune(): Promise<void> {
    const engine = () => (this.stopped ? null : this.host.engine());
    for (const prune of [(acct: string, limit: number) => this.host.store.syncRecords.pruneWaiting(acct, { now: this.host.now(), limit }), ...this.ownPrunes]) {
      for (;;) {
        const e = engine();
        if (!e) return;
        if (!(await prune(e.acct, PRUNE_SLICE)).more) break;
        await this.host.yieldTurn();
      }
    }
  }
}
