import type { AddedBy, BatchSlice, FilterSync, MailStore, ModelDelta, SyncChange } from "@terno/store";
import { DONE_KIND } from "@terno/store";
import { accountKey, InvalidRecord, type KindAdapter, type LocalValue } from "../kinds";
import type { RecordsEngine } from "../engine";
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

export class FilingsSync {
  /** categories a record named that weren't here when it applied: a category arriving refolds what waits for it */
  private pending = false;
  private refolding: Promise<void> | null = null;
  /** threads a person's record applied to lately (a page's mirror rows are written after its slice), by when */
  private readonly personal = new Map<number, number>();
  /** the first upload's walk: the last key of each page handed out, to the thread id it reached */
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

  /** a person's add of these threads to a category (a filter's or the machine's isn't recorded: every device files alike) */
  async add(a: Parameters<MailStore["categories"]["add"]>[0]) {
    const person = PERSON.includes(a.addedBy);
    let change: SyncChange | null = null;
    if (person && this.host.engine()) {
      const current = await this.memberships(a.threadIds);
      change = await this.sets(a.threadIds.filter((t) => !current.get(t)?.includes(a.categoryId)).map((t) => ({ threadId: t, set: [...(current.get(t) ?? []), a.categoryId], removed: [], made: a.addedBy })), a.threadIds.length === 1);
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
      change = await this.sets(preview.map((p) => ({ threadId: p.threadId, set: p.set, removed: p.removed, made: p.addedBy, undo: p.undo })), preview.length === 1);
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
    const accounts = new Map((await this.host.store.accounts.list()).map((a) => [a.id, { kind: a.kind as string, key: accountKey(a) }]));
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

  // ───────────────────────────── applying another device's ─────────────────────────────

  /** a category arrived: thread records that named it while it wasn't here apply again (in slices, once) */
  categoryArrived(): void {
    if (!this.pending || this.refolding) return;
    this.pending = false;
    this.refolding = this.refold().finally(() => (this.refolding = null));
    this.refolding.catch((error: unknown) => this.host.log("warn", "records sync: waiting filings couldn't be applied", error instanceof Error ? error.name : error));
  }

  private async refold(): Promise<void> {
    const engine = this.host.engine();
    if (!engine) return;
    for (const kind of [THREAD_CATS_KIND, DECISION_KIND]) {
      let after: string | null = null;
      for (;;) {
        const page = await this.host.store.syncRecords.listByKind(engine.acct, kind, after, 200);
        for (const r of page) {
          if (r.deleted || r.threadId === null || r.threadId === undefined) continue;
          await this.applyFolded(kind, r.threadId, r.value);
        }
        if (page.length < 200) break;
        after = page.at(-1)!.key;
      }
    }
  }

  private async applyFolded(kind: string, threadId: number, raw: string): Promise<void> {
    if (kind === THREAD_CATS_KIND) {
      const v = readThreadCats(parse(raw));
      if (v) await this.applyThreadCats(threadId, v);
    } else {
      const v = readCatsAt(parse(raw));
      if (v) await this.applyDecision(threadId, v);
    }
  }

  private async applyThreadCats(threadId: number, v: ThreadCatsValue): Promise<void> {
    if (this.personal.size > 10_000) this.personal.clear();
    this.personal.set(threadId, performance.now());
    const { idOf } = await this.syncIds();
    const local = (list: readonly string[]) => list.flatMap((s) => idOf.get(s) ?? []);
    if ([...v.cats, ...v.removed].some((s) => !idOf.has(s))) this.pending = true;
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
    if (v.cats.some((s) => !idOf.has(s))) this.pending = true;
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
   * it ends on stands for the thread id it reached (`uploadAt`), so memory holds one page however many threads are filed
   * (the cap is 200,000). A cursor this Mac doesn't know (a restart midway) starts over: what went up already is skipped.
   */
  private async localThreadCats(after: string | null, limit: number): Promise<LocalValue[]> {
    let at = after === null ? 0 : this.uploadAt.get(after);
    if (after === null) this.uploadAt.clear();
    if (at === undefined) return [];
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
        for (const key of ref.keys) out.push({ key, value, holds: ref.account, anchors: ref.anchors });
        if (out.length >= limit) break;
      }
      await this.host.yieldTurn();
      if (threads.length < limit) break;
    }
    // a cursor per page handed out (the engine walks one upload at a time)
    if (out.length) this.uploadAt.set(out.at(-1)!.key, at);
    return out;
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
