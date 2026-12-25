import { CategorizerModel, decodeFeatures, FEATURES_V } from "@terno/core";
import { captureError } from "@terno/core/diag";
import type { ExampleKey, MailStore, ModelDelta, Platform, SuggestionKey } from "@terno/store";
import { readAutoCategorize } from "./settings";

export interface CategorizerHost {
  readonly store: MailStore;
  readonly platform: Platform;
  now(): number;
  runSliced<T>(items: readonly T[], initialSize: number, work: (chunk: T[]) => void | Promise<void>): Promise<void>;
  log(level: "info" | "warn" | "error", message: string, extra?: unknown): void;
  notifyChanged(threadIds: Iterable<number>, views?: boolean): void;
}

const DAY = 86_400_000;
/** decay is recomputed (and the background refreshed) at most this often */
const REBUILD_EVERY_MS = 7 * DAY;
const BACKFILL_MIN = 200;
/** a rebuild yields after this much work */
const SLICE_MS = 8;
/** quiet time after the last backfill slice before the background is rebuilt */
const BACKFILL_SETTLE_MS = 20_000;
/** pending suggestions looked at again per store command (plan 325) */
export const RECHECK_SLICE = 50;

function scanned(d: ModelDelta, readTo: ExampleKey | "all" | null): boolean {
  if (d.op !== "train" && d.op !== "untrain") return true;
  if (readTo === "all") return true;
  if (readTo === null) return false;
  return d.key[0] < readTo[0] || (d.key[0] === readTo[0] && d.key[1] <= readTo[1]);
}

function applyDelta(m: CategorizerModel, d: ModelDelta): void {
  switch (d.op) {
    case "train":
      m.train(d.example);
      break;
    case "untrain":
      m.untrain(d.example);
      break;
    case "unbackground":
      m.removeBackground(d.threadId);
      break;
    case "background":
      m.addBackground(d.threadId, d.features);
      break;
  }
}

/** Whether applying this delta moves what a save writes. Training always does: the examples it is saved with moved, even if the model skips it. */
function changes(m: CategorizerModel, d: ModelDelta): boolean {
  switch (d.op) {
    case "train":
    case "untrain":
      return true;
    case "unbackground":
      return m.hasBackground(d.threadId);
    case "background":
      return !m.hasBackground(d.threadId);
  }
}

/**
 * Owns the in-memory model. The database is the source of truth: every
 * change is written by a store command first, and its ModelDeltas are
 * applied here only after that transaction committed. Until a model is
 * ready (first start, stale snapshot) classification is simply skipped.
 */
export class Categorizer {
  private current: CategorizerModel | null = null;
  private rebuilding: Promise<void> | null = null;
  /** deltas committed while a rebuild was scanning, with how far the scan had read; replayed onto the new model */
  private pending: { delta: ModelDelta; readTo: ExampleKey | "all" | null }[] | null = null;
  /** last example key the running rebuild has read */
  private readTo: ExampleKey | "all" | null = null;
  private dirty = false;
  /** deltas came that changed nothing here: persist only asks whether the saved model is still the one to adopt (plan 546) */
  private savedInDoubt = false;
  private examples = 0;
  /** old mail that arrived since the last build (its background counts are missing) */
  private backfilled = 0;
  private backfillTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Plan 325: the pending suggestions that want a re-check: every one ("all"), or per category all its rows (null) or
   * those of some senders (their model keys). And the run doing it.
   */
  private recheckWanted: Map<number, Set<number> | null> | "all" | null = null;
  private rechecking: Promise<void> | null = null;
  /** categories a "no" re-checked for its sender only: the rest of their rows are looked at when idle */
  private owed = new Set<number>();
  /**
   * The model in RAM has had every pending suggestion checked against it. False while a full pass is owed (a rebuild,
   * categorizing turned on again, a pass that failed): no snapshot is saved, and the one on disk is dropped, so a quit
   * before it ends rebuilds and checks again on the next start.
   */
  private checkedAll = true;

  constructor(private readonly host: CategorizerHost) {}

  get model(): CategorizerModel | null {
    return this.current;
  }

  get ready(): boolean {
    return this.current !== null;
  }

  /** Moves when the training set may have: what's derived from examples knows it's stale (plan 134). */
  get examplesVersion(): number {
    return this.examples;
  }

  /** Startup: adopt the persisted snapshot if it still matches the training set. */
  async load(): Promise<boolean> {
    const { snapshot: snap, fingerprint } = await this.host.store.categorize.loadSnapshot();
    if (!snap || snap.featuresV !== FEATURES_V || snap.fingerprint !== fingerprint) return false;
    const m = CategorizerModel.deserialize(snap.blob);
    if (!m) return false;
    this.current = m;
    return true;
  }

  /** Deltas a store command returned, i.e. after it committed. */
  apply(deltas: readonly ModelDelta[]): void {
    if (deltas.length === 0) return;
    if (deltas.some((d) => d.op === "train" || d.op === "untrain")) this.examples++;
    if (this.pending) for (const delta of deltas) this.pending.push({ delta, readTo: this.readTo });
    const m = this.current;
    if (!m) return;
    for (const d of deltas) {
      if (changes(m, d)) this.dirty = true;
      else this.savedInDoubt = true;
      applyDelta(m, d);
    }
    // plan 325: "not this category" (a rejection, a removal, a move): that sender's other suggestions there at once (a
    // veto may now hold), the category's other rows when idle (the model moved a little for all of them)
    const told = new Map<number, number[]>();
    for (const d of deltas) {
      if (d.op !== "train" || d.example.label >= 0) continue;
      told.set(d.example.categoryId, [...(told.get(d.example.categoryId) ?? []), decodeFeatures(d.example.features).sender]);
    }
    for (const [categoryId, senders] of told) {
      this.owed.add(categoryId);
      void this.recheck([categoryId], senders);
    }
  }

  /**
   * Plan 325: the pending suggestions of these categories (null: all of them; `senders`: only those senders' rows)
   * looked at again with the model of now, in the background, a slice at a time. One run at a time: what's asked
   * meanwhile joins the next round.
   */
  recheck(categoryIds: Iterable<number> | null, senders?: readonly number[]): Promise<void> {
    if (categoryIds === null) {
      this.recheckWanted = "all";
      this.owe();
    } else if (this.recheckWanted !== "all") {
      const wanted = this.recheckWanted ?? new Map<number, Set<number> | null>();
      for (const id of categoryIds) {
        const had = wanted.get(id);
        // a whole category (wanted now or before) covers any sender of it
        wanted.set(id, !senders || had === null ? null : new Set([...(had ?? []), ...senders]));
      }
      this.recheckWanted = wanted;
    }
    this.rechecking ??= this.runRechecks().finally(() => {
      this.rechecking = null;
      // asked for between the last round and here
      if (this.recheckWanted) void this.recheck([]);
    });
    return this.rechecking;
  }

  private async runRechecks(): Promise<void> {
    const store = this.host.store;
    try {
      while (this.recheckWanted) {
        const wanted = this.recheckWanted;
        this.recheckWanted = null;
        const m = this.current;
        // no model yet: its build ends with a re-check of everything
        if (!m || !store.isOpen) return;
        const categories: [number, Set<number> | null][] = wanted === "all" ? (await store.categories.list()).map((c) => [c.id, null]) : [...wanted];
        let done = true;
        for (const [categoryId, senders] of categories) {
          let after: SuggestionKey | null = null;
          for (;;) {
            const keys: SuggestionKey[] = await store.categorize.suggestionKeys({ categoryId, after, limit: RECHECK_SLICE });
            // every store command is a slice: SQLite's run synchronously, so many small categories mustn't add up to one
            await this.host.platform.yield();
            if (keys.length === 0) break;
            after = keys[keys.length - 1]!;
            const mode = await readAutoCategorize(store);
            if (!store.isOpen) return;
            // the model a rebuild swapped in (even during those reads) decides, from the start: never the one it replaced
            if (this.current !== m) {
              this.recheckWanted = "all";
              done = false;
              break;
            }
            // turned off meanwhile: what's waiting stays as it is; turning it on again checks everything
            if (mode === "off") {
              this.checkedAll = true;
              return;
            }
            // checked again inside the store command: IndexedDB may queue it behind a rebuild's swap
            const r = await store.categorize.recheckSuggestions({
              pairs: keys,
              now: this.host.now(),
              mode,
              model: m,
              valid: () => this.current === m,
              ...(senders ? { senders: [...senders] } : {}),
            });
            const changed = [...r.withdrawn, ...r.refreshed];
            if (changed.length) this.host.notifyChanged(changed, false);
            if (r.stale) {
              this.recheckWanted = "all";
              done = false;
              break;
            }
            await this.host.platform.yield();
            if (keys.length < RECHECK_SLICE) break;
          }
          if (!done) break;
        }
        if (done && wanted === "all" && this.current === m) {
          this.checkedAll = true;
          this.owed.clear();
        }
      }
    } catch (error) {
      // the work is lost with this run: a full pass is owed (idle retries it; a quit first rebuilds on the next start)
      this.owe();
      if (store.isOpen) {
        captureError(error, { code: "categorize.recheck_failed" });
        this.host.log("warn", "categorizer recheck failed", error instanceof Error ? error.message : error);
      }
    }
  }

  /** A full pass is owed from now: nothing saved meanwhile, and the saved model can't stand in for it on the next start. */
  private owe(): void {
    if (!this.checkedAll) return;
    this.checkedAll = false;
    const store = this.host.store;
    if (store.isOpen) void store.categorize.dropSnapshot().catch(() => {});
  }

  /**
   * Old mail arrived (initial sync, backfill). Featurizing it for the
   * background inside every import slice would cost a tenth of ingestion
   * throughput, so the background catches up in one sliced rebuild once
   * the import settles.
   */
  noteBackfill(n: number): void {
    if (n === 0 || !this.current) return;
    this.backfilled += n;
    if (this.backfilled < Math.max(BACKFILL_MIN, this.current.backgroundSize * 0.05)) return;
    if (this.backfillTimer) clearTimeout(this.backfillTimer);
    this.backfillTimer = setTimeout(() => {
      this.backfillTimer = null;
      if (!this.host.store.isOpen) return;
      this.backfilled = 0;
      void this.rebuild();
    }, BACKFILL_SETTLE_MS);
    this.backfillTimer.unref?.();
  }

  stop(): void {
    if (this.backfillTimer) clearTimeout(this.backfillTimer);
  }

  dropCategory(categoryId: number): void {
    this.examples++;
    this.current?.dropCategory(categoryId);
    this.dirty = true;
  }

  /** Rebuild in one go, without yielding (seeding, tests). */
  async rebuildNow(): Promise<CategorizerModel> {
    const store = this.host.store;
    while ((await store.categorize.backfillExamples(2000)) > 0);
    const now = this.host.now();
    const m = new CategorizerModel({ decayRef: now });
    for (const ex of await store.categorize.examples()) m.train(ex);
    for (const [id, set] of await store.categorize.threadFeatures(await store.categorize.backgroundCandidates(now))) m.addBackground(id, set.encoded);
    this.current = m;
    this.dirty = true;
    return m;
  }

  /**
   * Rebuild in slices (decay, fresh background). Writes keep landing on the
   * current model meanwhile and are replayed onto the new one before it is
   * swapped in, so nothing committed during the scan is lost.
   */
  rebuild(): Promise<void> {
    if (this.rebuilding) return this.rebuilding;
    const run = (async () => {
      const store = this.host.store;
      try {
        for (;;) {
          const n = await store.categorize.backfillExamples(500);
          if (n === 0) break;
          await this.host.platform.yield();
          await store.settle?.();
        }
        this.pending = [];
        this.readTo = null;
        let cursor: ExampleKey | null = null;
        const now = this.host.now();
        const m = new CategorizerModel({ decayRef: now });
        // the training set in key order, a bounded slice at a time
        for (;;) {
          const started = performance.now();
          let page: Awaited<ReturnType<MailStore["categorize"]["examplesPage"]>> = [];
          do {
            page = await store.categorize.examplesPage(cursor, 250);
            for (const { example } of page) m.train(example);
            if (page.length) this.readTo = cursor = page[page.length - 1]!.key;
          } while (page.length === 250 && performance.now() - started < SLICE_MS);
          if (page.length < 250) break;
          await this.host.platform.yield();
        }
        this.readTo = "all";
        await this.host.runSliced(await store.categorize.backgroundCandidates(now), 100, async (chunk) => {
          for (const [id, set] of await store.categorize.threadFeatures(chunk)) m.addBackground(id, set.encoded);
        });
        // a write to a row the scan had not reached yet is already in the pages it read later
        for (const { delta, readTo } of this.pending) if (scanned(delta, readTo)) applyDelta(m, delta);
        this.current = m;
        this.dirty = true;
        this.pending = null;
        this.owe();
        await this.suggestBackfill(m);
        // plan 325: what's waiting was decided by the old model (and an update's new scoring)
        void this.recheck(null);
      } catch (error) {
        if (store.isOpen) {
          captureError(error, { code: "categorize.rebuild_failed" });
          this.host.log("warn", "categorizer rebuild failed", error instanceof Error ? error.message : error);
        }
      } finally {
        this.pending = null;
        this.readTo = null;
        this.rebuilding = null;
      }
    })();
    this.rebuilding = run;
    return run;
  }

  /** Old inbox mail that arrived as backfill gets its (never automatic) suggestions here, in slices. */
  private async suggestBackfill(m: CategorizerModel): Promise<void> {
    const store = this.host.store;
    const ids = await store.categorize.backfillCandidates(this.host.now());
    await this.host.runSliced(ids, 50, async (chunk) => {
      if (this.current !== m || !store.isOpen) return;
      const r = await store.categorize.suggestBackfill({ threadIds: chunk, now: this.host.now(), mode: await readAutoCategorize(store), model: m });
      if (r.touched.length) this.host.notifyChanged(r.touched, false);
    });
  }

  /** The next start would adopt the saved model. Examples deleted with their mail, and a dropped snapshot, send no delta. */
  private async savedHolds(): Promise<boolean> {
    const { snapshot, fingerprint } = await this.host.store.categorize.loadSnapshot();
    return snapshot?.fingerprint === fingerprint;
  }

  async persist(): Promise<void> {
    if (this.savedInDoubt) {
      this.savedInDoubt = false;
      // a read that fails is a no: saved again, which is tried until it works
      if (!this.dirty && !(await this.savedHolds().catch(() => false))) this.dirty = true;
    }
    const m = this.current;
    // a re-check still to come (feedback just given, a rebuild's pass): no snapshot yet, so a quit before it ends finds
    // the training set ahead of the saved model on the next start, rebuilds, and checks everything again
    if (!m || !this.dirty || this.rebuilding || !this.checkedAll || this.rechecking || this.recheckWanted) return;
    this.dirty = false;
    try {
      await this.host.store.categorize.saveSnapshot({ featuresV: FEATURES_V, builtAt: m.decayRef, blob: m.serialize() });
    } catch (error) {
      this.dirty = true;
      throw error;
    }
  }

  /** Background upkeep: mature auto decisions, refresh decay weekly, persist. */
  async idle(): Promise<void> {
    await this.host.store.categorize.matureDecisions(this.host.now());
    const m = this.current;
    if (!m || this.host.now() - m.decayRef > REBUILD_EVERY_MS) await this.rebuild();
    // plan 325: a full pass a failure owes, else the categories a "no" re-checked for one sender only
    else if (!this.checkedAll) await this.recheck(null);
    else if (this.owed.size) {
      const owed = [...this.owed];
      this.owed.clear();
      await this.recheck(owed);
    }
    await this.persist();
  }
}
