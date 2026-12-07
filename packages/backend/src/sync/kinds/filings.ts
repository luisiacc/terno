import type { AddedBy, BatchSlice, FilterSync, MailStore, ModelDelta, SyncChange } from "@terno/store";
import { DONE_KIND } from "@terno/store";
import { accountKey, InvalidRecord, type KindAdapter, type LocalValue } from "../kinds";
import type { RecordsEngine } from "../engine";
import { BULK_SLICE } from "../../slicer";
import type { SyncThreads } from "../threads";

/**
 * Plan 321 §2–§3, a thread's categories on every device (thread records, ungated, plan 320 §5.2a's identity):
 * - `threadCats`: the thread's whole set after a person's act (a drag, Move to…, a right-click add or remove, accepting a
 *   suggestion, a bulk add, "Everything from X → Out of C", an undo, an MCP agent's filing), what the act removed, and how
 *   it was made. Applied through `reconcileThread`, which trains as the local act did.
 * - `decision`: the categorizer's or the AI's filing; ignored wherever the thread has a `threadCats`, whatever the clocks;
 *   35 days. Never plans or cancels a forward (§5).
 * - `reject`: the categories the person rejected a suggestion of for the thread (the negative example); 120 days.
 * - `done`: a filter's mailbox actions ran on a message (§5); nothing to apply, read at ingest from the mirror; 35 days.
 *
 * A thread with any of these isn't an AI candidate (§3): the device that saw it first decided.
 */

export const THREAD_CATS_KIND = "threadCats";
export const DECISION_KIND = "decision";
export const REJECT_KIND = "reject";
export { DONE_KIND };

const DAY = 86_400_000;
export const DECISION_TTL_MS = 35 * DAY;
export const REJECT_TTL_MS = 120 * DAY;
export const DONE_TTL_MS = 35 * DAY;
/** the first upload's page of threads a person filed */
const UPLOAD_PAGE = 500;
/** accounts read once for a burst of bodies */
const ACCOUNTS_FRESH_MS = 1_000;
/** sync_state: the first upload's last cursors, key to thread id (a restart resumes there) */
const UPLOAD_AT_KEY = "filings:uploadAt";

const PERSON: readonly AddedBy[] = ["user", "agent", "suggestion", "bulk"];

export interface ThreadCatsValue {
  /** the thread's categories after the act (`sync_id`s) */
  cats: string[];
  /** what the act took it out of */
  removed: string[];
  made: AddedBy;
  undo?: boolean;
  /** the act was on this one conversation (a forward may go, plan 116) */
  one?: boolean;
  at: number;
}

export interface DecisionValue {
  cats: string[];
  at: number;
}

export interface RejectValue {
  cats: string[];
  at: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const time = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const ids = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string") && v.length <= 600;
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join("\u0000") === [...b].sort().join("\u0000");

export function readThreadCats(raw: unknown): ThreadCatsValue | null {
  if (!isObj(raw) || !ids(raw.cats) || !ids(raw.removed) || !time(raw.at)) return null;
  const made = PERSON.includes(raw.made as AddedBy) ? (raw.made as AddedBy) : null;
  if (!made) return null;
  return { cats: raw.cats, removed: raw.removed, made, ...(raw.undo === true && { undo: true }), ...(raw.one === true && { one: true }), at: raw.at };
}

export const readCatsAt = (raw: unknown): DecisionValue | null => (isObj(raw) && ids(raw.cats) && time(raw.at) ? { cats: raw.cats, at: raw.at } : null);

export interface FilingsHost {
  store: Pick<MailStore, "categories" | "categorize" | "syncRecords" | "accounts">;
  engine(): RecordsEngine | null;
  threads: SyncThreads;
  now(): number;
  yieldTurn(): Promise<void>;
  /** a thread's categories changed by another device's record: the categorizer's RAM, the lists */
  applied(threadId: number, deltas: readonly ModelDelta[]): void;
  /** a person's filing applied from another device added it to categories: the home plans their forwards (§5) */
  filed(threadId: number, o: { one: boolean; agent: boolean; /** the categories it added there */ categoryIds: readonly number[] }): void;
  log(level: "info" | "warn", message: string, extra?: unknown): void;
}

/** threads remembered as waiting for categories, at most (past it, a category's arrival looks through the records) */
const WAITING_THREADS_MAX = 50_000;
/** sync_state: the categories records named while they weren't here (a restart forgets which threads: they're looked for) */
const WAITING_KEY = "filings:waitingCats";
const WAITING_IDS_MAX = 1_000;
/** the kinds a thread's categories fold from */
const FOLDED = [THREAD_CATS_KIND, DECISION_KIND, REJECT_KIND];

/**
 * Categories a Terno account's records named that weren't here when they applied (the code review's A10, G10), its own
 * (G10a: another account signed in here starts afresh): a category arriving refolds just those threads, newest record first.
 */
interface Waiting {
  acct: string;
  /** each category's threads, as this run applied them (null: too many) */
  threads: Map<string, Set<number> | null>;
  count: number;
  /** the ids kept in sync_state, as last read or written */
  saved: Set<string>;
  /** the ids an earlier run kept: their threads before the restart are found in the records (A11) */
  before: Set<string>;
}

export class FilingsSync {
  private waits: Waiting | null = null;
  private refolds: Promise<void> = Promise.resolve();
  /** threads a person's record applied to lately (a page's mirror rows are written after its slice), by when */
  private readonly personal = new Map<number, number>();
  /** the first upload's walk: the last key of each page handed out lately, to the thread id it reached (kept, G7) */
  private readonly uploadAt = new Map<string, number>();

  constructor(private readonly host: FilingsHost) {}

  private async syncIds(): Promise<{ syncOf: Map<number, string>; idOf: Map<string, number> }> {
    let list = await this.host.store.categories.list();
    if (list.some((c) => !c.syncId)) {
      for (let i = 0; i < 20 && (await this.host.store.categories.fillSyncIds(500)).more; i++);
      list = await this.host.store.categories.list();
    }
    return { syncOf: new Map(list.map((c) => [c.id, c.syncId!])), idOf: new Map(list.map((c) => [c.syncId!, c.id])) };
  }

  private written(change: SyncChange | null): void {
    if (change) this.host.engine()?.changed();
  }

  // ───────────────────────────── a person's acts, recorded ─────────────────────────────

  /** `threadCats` for these threads as they'll be after the act, for the act's own store unit */
  private async sets(items: readonly { threadId: number; set: readonly number[]; removed: readonly number[]; made: AddedBy; undo?: boolean }[], one: boolean): Promise<SyncChange | null> {
    if (!this.host.engine() || !items.length) return null;
    const { syncOf } = await this.syncIds();
    const at = this.host.now();
    const name = (list: readonly number[]) => list.flatMap((id) => syncOf.get(id) ?? []);
    return this.host.threads.threadChange(
      THREAD_CATS_KIND,
      items.map((i) => ({ threadId: i.threadId, value: { cats: name(i.set), removed: name(i.removed), made: PERSON.includes(i.made) ? i.made : "user", ...(i.undo && { undo: true }), ...(one && { one: true }), at } satisfies ThreadCatsValue })),
    );
  }

  /**
   * A person's add of these threads to a category (a filter's or the machine's isn't recorded: every device files alike).
   * `one`: the act was on one conversation (the caller's count: a slice of one from a bulk add isn't, A6); by default, these.
   */
  async add(a: Parameters<MailStore["categories"]["add"]>[0], o: { one?: boolean } = {}) {
    const person = PERSON.includes(a.addedBy);
    let change: SyncChange | null = null;
    if (person && this.host.engine()) {
      const current = await this.memberships(a.threadIds);
      change = await this.sets(a.threadIds.filter((t) => !current.get(t)?.includes(a.categoryId)).map((t) => ({ threadId: t, set: [...(current.get(t) ?? []), a.categoryId], removed: [], made: a.addedBy })), o.one ?? a.threadIds.length === 1);
    }
    const r = await this.host.store.categories.add(a, change);
    if (r.added.length) this.written(change);
    return r;
  }

  /** a person's removal (or an undo of their add) */
  async remove(r: Parameters<MailStore["categories"]["remove"]>[0]) {
    let change: SyncChange | null = null;
    if (this.host.engine()) {
      const current = await this.memberships(r.threadIds);
      change = await this.sets(r.threadIds.filter((t) => current.get(t)?.includes(r.categoryId)).map((t) => ({ threadId: t, set: (current.get(t) ?? []).filter((c) => c !== r.categoryId), removed: [r.categoryId], made: "user", undo: r.reason === "undo" })), r.threadIds.length === 1);
    }
    const out = await this.host.store.categories.remove(r, change);
    if (out.removed.length) this.written(change);
    return out;
  }

  /** a batch's next slice (a move, its undo, an add's undo), with what it leaves each thread in */
  async slice<T>(batchId: number, threadIds: readonly number[], run: (sync: SyncChange | null) => Promise<T>): Promise<T> {
    let change: SyncChange | null = null;
    if (this.host.engine()) {
      const preview: readonly BatchSlice[] = await this.host.store.categories.slicePreview(batchId, threadIds);
      // one conversation or several by the act's own count, kept with the batch (a drag's last slice of one isn't one, A6)
      change = await this.sets(preview.map((p) => ({ threadId: p.threadId, set: p.set, removed: p.removed, made: p.addedBy, undo: p.undo })), preview.some((p) => p.one));
    }
    const out = await run(change);
    this.written(change);
    return out;
  }

  /** "No, it isn't": the person rejected a suggestion */
  async reject(threadId: number, categoryId: number, now: number): Promise<ModelDelta[]> {
    let change: SyncChange | null = null;
    const engine = this.host.engine();
    if (engine) {
      const { syncOf } = await this.syncIds();
      const sync = syncOf.get(categoryId);
      const ref = sync ? await this.host.threads.threadRef(threadId) : null;
      const had = ref ? await engine.current(REJECT_KIND, ref.keys[0]!) : null;
      const before = had && !had.deleted ? (readCatsAt(parse(had.value))?.cats ?? []) : [];
      if (sync) change = await this.host.threads.threadChange(REJECT_KIND, [{ threadId, value: { cats: [...new Set([...before, sync])], at: now } satisfies RejectValue }]);
    }
    const deltas = await this.host.store.categorize.reject(threadId, categoryId, now, change);
    this.written(change);
    return deltas;
  }

  /**
   * The machine filed these threads (the categorizer at ingest, the AI): their `decision` records, written after the
   * filing's own unit (ingest never waits on records; a decision lost in a crash is decided again where the mail is).
   */
  async decided(threadIds: readonly number[]): Promise<void> {
    if (!this.host.engine() || !threadIds.length) return;
    const { syncOf } = await this.syncIds();
    const current = await this.host.store.categories.memberships(threadIds);
    const at = this.host.now();
    const items = [...new Set(threadIds)].map((threadId) => ({ threadId, value: { cats: current.filter((m) => m.threadId === threadId && m.addedBy === "auto").flatMap((m) => syncOf.get(m.categoryId) ?? []), at } satisfies DecisionValue }));
    const change = await this.host.threads.threadChange(DECISION_KIND, items);
    if (!change) return;
    await this.host.store.syncRecords.writeLocal(change);
    this.written(change);
  }

  private async memberships(threadIds: readonly number[]): Promise<Map<number, number[]>> {
    const out = new Map<number, number[]>();
    for (const m of await this.host.store.categories.memberships(threadIds)) out.set(m.threadId, [...(out.get(m.threadId) ?? []), m.categoryId]);
    return out;
  }

  /** §3: a thread with any synced filing record isn't the AI's to categorize (the device that saw it first decided) */
  async decidedElsewhere(threadId: number): Promise<boolean> {
    const engine = this.host.engine();
    if (!engine) return false;
    return (await this.host.store.syncRecords.byThread(engine.acct, threadId)).some((r) => r.kind === THREAD_CATS_KIND || r.kind === DECISION_KIND || r.kind === REJECT_KIND);
  }

  // ───────────────────────────── §5: done records at ingest ─────────────────────────────

  /** what a syncing device's ingest, bodies and filters.apply act by (null: not syncing, so as today) */
  async filterSync(): Promise<FilterSync | null> {
    const engine = this.host.engine();
    if (!engine) return null;
    const make = await engine.recordMaker(DONE_KIND);
    if (!make) return null;
    const accounts = await this.accountKeys();
    const at = this.host.now();
    return {
      acct: engine.acct,
      accounts,
      done: (writes) => {
        const change = make(writes.map((w) => ({ key: w.key, holds: w.holds, value: { at } })));
        // pushed after the unit commits (the engine's push waits its debounce; one rolled back pushes nothing)
        if (change) engine.changed();
        return change;
      },
    };
  }

  /** the accounts' keys, read once for a burst (every body's setBody asks; G14) */
  private accountsRead: { at: number; list: Promise<Map<number, { kind: string; key: string }>> } | null = null;
  private accountKeys(): Promise<Map<number, { kind: string; key: string }>> {
    // (the process's own clock: a cache's age, not a record's time)
    const now = performance.now();
    if (!this.accountsRead || now - this.accountsRead.at > ACCOUNTS_FRESH_MS) {
      const list = this.host.store.accounts.list().then((all) => new Map(all.map((a) => [a.id, { kind: a.kind as string, key: accountKey(a) }])));
      this.accountsRead = { at: now, list };
      list.catch(() => (this.accountsRead = null));
    }
    return this.accountsRead.list;
  }

  // ───────────────────────────── applying another device's ─────────────────────────────

  /** a category arrived: the threads whose records named it while it wasn't here fold again (queued, in slices) */
  categoryArrived(syncId: string): Promise<void> {
    const run = this.refolds.then(() => this.refold(syncId));
    this.refolds = run.catch((error: unknown) => this.host.log("warn", "records sync: waiting filings couldn't be applied", error instanceof Error ? error.name : error));
    return this.refolds;
  }

  /** what a record named that isn't here: remembered with its thread, and the category's id kept across a restart */
  private async waitFor(missing: readonly string[], threadId: number): Promise<void> {
    const engine = this.host.engine();
    if (!missing.length || !engine) return;
    const w = await this.waitingOf(engine.acct);
    for (const id of missing) {
      const threads = w.threads.has(id) ? w.threads.get(id)! : new Set<number>();
      if (threads && !threads.has(threadId)) {
        if (w.count < WAITING_THREADS_MAX) {
          threads.add(threadId);
          w.count++;
        } else {
          w.count -= threads.size;
          w.threads.set(id, null);
        }
      }
      if (!w.threads.has(id)) w.threads.set(id, threads);
    }
    if (missing.every((id) => w.saved.has(id))) return;
    for (const id of missing) w.saved.add(id);
    // a category deleted elsewhere never arrives: the oldest ids go past the cap (their threads are only looked for)
    w.saved = new Set([...w.saved].slice(-WAITING_IDS_MAX));
    await this.host.store.syncRecords.state.set(engine.acct, [{ k: WAITING_KEY, v: JSON.stringify([...w.saved]) }]);
  }

  /** the account's waiting categories: read once from sync_state, then kept with every write */
  private async waitingOf(acct: string): Promise<Waiting> {
    if (this.waits?.acct === acct) return this.waits;
    const list = parse((await this.host.store.syncRecords.state.get(acct, WAITING_KEY)) ?? "[]");
    const ids = Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
    // read meanwhile by another caller: theirs stands
    if (this.waits?.acct !== acct) this.waits = { acct, threads: new Map(), count: 0, saved: new Set(ids), before: new Set(ids) };
    return this.waits;
  }

  /**
   * The threads waiting for this category fold again through the newest-first fold (each thread's newest record of each
   * kind, never one key's after another's), a slice at a time. Ones a restart forgot are found in the records first.
   */
  private async refold(syncId: string): Promise<void> {
    const engine = this.host.engine();
    if (!engine) return;
    const w = await this.waitingOf(engine.acct);
    const known = w.threads.get(syncId);
    if (known === undefined && !w.saved.has(syncId)) return;
    w.threads.delete(syncId);
    if (known) w.count -= known.size;
    // A11: what this run applied is all of it only for a category first missed in this run; one an earlier run kept has
    // threads only its records name now
    const threads = known && !w.before.has(syncId) ? known : new Set([...(known ?? []), ...(await this.namingThreads(engine.acct, syncId))]);
    w.before.delete(syncId);
    // a turn between slices of the slicer's budget (a thread's fold is a read, and a write when it changed)
    let slice = performance.now();
    for (const threadId of threads) {
      if (this.host.engine() !== engine) return;
      await this.host.threads.refold(FOLDED, threadId);
      // half the budget: one fold that writes can take most of the other half
      if (performance.now() - slice >= BULK_SLICE.targetMs / 2) {
        await this.host.yieldTurn();
        slice = performance.now();
      }
    }
    if (w.saved.delete(syncId)) await this.host.store.syncRecords.state.set(engine.acct, [{ k: WAITING_KEY, v: JSON.stringify([...w.saved]) }]);
  }

  /** the local threads whose filing records name this category (a restart forgot them), a page at a time */
  private async namingThreads(acct: string, syncId: string): Promise<Set<number>> {
    const out = new Set<number>();
    for (const kind of FOLDED) {
      let after: string | null = null;
      for (;;) {
        const page = await this.host.store.syncRecords.listByKind(acct, kind, after, 500);
        for (const r of page) {
          if (r.deleted || r.threadId == null) continue;
          const v = parse(r.value) as { cats?: unknown; removed?: unknown } | null;
          if ((Array.isArray(v?.cats) && v.cats.includes(syncId)) || (Array.isArray(v?.removed) && v.removed.includes(syncId))) out.add(r.threadId);
        }
        // a turn after every page, the last too (the refold that follows starts a slice of its own)
        await this.host.yieldTurn();
        if (page.length < 500) break;
        after = page.at(-1)!.key;
      }
    }
    return out;
  }

  private async applyThreadCats(threadId: number, v: ThreadCatsValue): Promise<void> {
    if (this.personal.size > 10_000) this.personal.clear();
    this.personal.set(threadId, performance.now());
    const { idOf } = await this.syncIds();
    const local = (list: readonly string[]) => list.flatMap((s) => idOf.get(s) ?? []);
    await this.waitFor([...v.cats, ...v.removed].filter((s) => !idOf.has(s)), threadId);
    const r = await this.host.store.categories.reconcileThread({ threadId, set: local(v.cats), removed: local(v.removed), addedBy: v.made, undo: v.undo, keepFiltersAfter: v.at, now: this.host.now() });
    this.host.applied(threadId, r.deltas);
    // §5: the home plans a category's forward for it as for a local filing (never for an undo)
    if (r.added.length && !v.undo) this.host.filed(threadId, { one: v.one === true, agent: v.made === "agent", categoryIds: r.added });
  }

  private async applyDecision(threadId: number, v: DecisionValue): Promise<void> {
    const engine = this.host.engine();
    // the person's word beats the machine's, whatever the clocks (applied this page, or kept in the mirror)
    if (performance.now() - (this.personal.get(threadId) ?? -Infinity) < 60_000) return;
    if (engine && (await this.host.store.syncRecords.byThread(engine.acct, threadId)).some((r) => r.kind === THREAD_CATS_KIND && !r.deleted)) return;
    const { idOf } = await this.syncIds();
    await this.waitFor(v.cats.filter((s) => !idOf.has(s)), threadId);
    const r = await this.host.store.categories.reconcileThread({ threadId, set: v.cats.flatMap((s) => idOf.get(s) ?? []), removed: [], addedBy: "auto", keepFiltersAfter: v.at, now: this.host.now() });
    // a machine's filing never plans or cancels a forward here (§5)
    this.host.applied(threadId, r.deltas);
  }

  adapters(): KindAdapter[] {
    const threads = this.host.threads;
    const sets = async (threadId: number) => {
      const { syncOf } = await this.syncIds();
      return (await this.host.store.categories.memberships([threadId])).map((m) => ({ cat: syncOf.get(m.categoryId), by: m.addedBy }));
    };
    const threadCats = threads.threadKind<ThreadCatsValue>({
      kind: THREAD_CATS_KIND,
      mark: 2,
      read: readThreadCats,
      isClear: () => false,
      current: async (threadId) => {
        const cats = (await sets(threadId)).flatMap((m) => m.cat ?? []);
        return { cats, removed: [], made: "user", at: 0 };
      },
      // a removal still teaches "not this" where it was never filed: applied whenever it names one
      same: (a, b) => !!a && !!b && sameSet(a.cats, b.cats) && b.removed.length === 0,
      apply: async (threadId, v) => this.applyThreadCats(threadId, v),
    });
    // the first upload: every thread a person filed here, in pages
    threadCats.localValues = async (after, limit) => this.localThreadCats(after, Math.min(limit, UPLOAD_PAGE));
    const decision = threads.threadKind<DecisionValue>({
      kind: DECISION_KIND,
      mark: 1,
      ttlMs: DECISION_TTL_MS,
      read: readCatsAt,
      isClear: () => false,
      current: async (threadId) => ({ cats: (await sets(threadId)).filter((m) => m.by === "auto").flatMap((m) => m.cat ?? []), at: 0 }),
      same: (a, b) => !!a && !!b && sameSet(a.cats, b.cats),
      apply: async (threadId, v) => this.applyDecision(threadId, v),
    });
    const reject = threads.threadKind<RejectValue>({
      kind: REJECT_KIND,
      mark: 2,
      ttlMs: REJECT_TTL_MS,
      read: readCatsAt,
      isClear: () => false,
      // what's rejected here isn't kept apart from the examples: applying again rewrites the same ones
      current: async () => null,
      same: () => false,
      apply: async (threadId, v) => {
        const { idOf } = await this.syncIds();
        // a rejection that came before its category applies when it arrives (A10)
        await this.waitFor(v.cats.filter((s) => !idOf.has(s)), threadId);
        const deltas: ModelDelta[] = [];
        for (const s of v.cats) {
          const id = idOf.get(s);
          if (id !== undefined) deltas.push(...(await this.host.store.categorize.reject(threadId, id, v.at)));
        }
        this.host.applied(threadId, deltas);
      },
    });
    const done: KindAdapter = {
      kind: DONE_KIND,
      family: null,
      ttlMs: DONE_TTL_MS,
      // nothing to apply: ingest reads the mirror's
      applyRemote: async (c) => {
        if (!c.deleted && !isObj(parse(c.value))) throw new InvalidRecord();
      },
    };
    return [threadCats, decision, reject, done];
  }

  /**
   * The threads a person filed here, a page at a time, as `threadCats` values. Their keys are made from each thread's
   * identity, so the walk is by thread id: a page ends at a whole thread (`limit` values or a few past it), and the key
   * it ends on stands for the thread id it reached (`uploadAt`, and the last two in sync_state, so the engine's upload,
   * which keeps its own last key, resumes after a restart; G7), so memory holds one page however many threads are filed
   * (the cap is 200,000). A cursor known nowhere starts over: what went up already is skipped, never the rest.
   */
  private async localThreadCats(after: string | null, limit: number): Promise<LocalValue[]> {
    let at = after === null ? 0 : (this.uploadAt.get(after) ?? (await this.savedUploadAt(after)) ?? 0);
    const { syncOf } = await this.syncIds();
    const out: LocalValue[] = [];
    const now = this.host.now();
    while (out.length < limit) {
      const threads = await this.personFiled(at, limit);
      if (!threads.length) break;
      const members = await this.memberships(threads);
      for (const threadId of threads) {
        at = threadId;
        const ref = await this.host.threads.threadRef(threadId);
        if (!ref) continue;
        const value = JSON.stringify({ cats: (members.get(threadId) ?? []).flatMap((c) => syncOf.get(c) ?? []), removed: [], made: "user", at: now } satisfies ThreadCatsValue);
        for (const key of ref.keys) out.push({ key, value, holds: ref.account, anchors: ref.anchors, threadId });
        if (out.length >= limit) break;
      }
      await this.host.yieldTurn();
      if (threads.length < limit) break;
    }
    // a cursor per page handed out: kept for the walks under way (a first join's may run beside the upload), and the last
    // two where a restart finds them (the engine resumes after the page it committed, the one before the last at worst)
    if (out.length) {
      const key = out.at(-1)!.key;
      this.uploadAt.set(key, at);
      while (this.uploadAt.size > 16) this.uploadAt.delete(this.uploadAt.keys().next().value!);
      const engine = this.host.engine();
      if (engine) {
        const kept = [...this.uploadAt].slice(-2);
        await this.host.store.syncRecords.state.set(engine.acct, [{ k: UPLOAD_AT_KEY, v: JSON.stringify(kept) }]);
      }
    }
    return out;
  }

  private async savedUploadAt(after: string): Promise<number | undefined> {
    const engine = this.host.engine();
    const kept = parse((engine && (await this.host.store.syncRecords.state.get(engine.acct, UPLOAD_AT_KEY))) || "[]");
    const hit = Array.isArray(kept) ? kept.find((e): e is [string, number] => Array.isArray(e) && e[0] === after && typeof e[1] === "number") : undefined;
    return hit?.[1];
  }

  /** threads with a filing of a person's, by id after `after` */
  private async personFiled(after: number, limit: number): Promise<number[]> {
    return this.host.store.categories.personFiled(after, limit);
  }
}

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
