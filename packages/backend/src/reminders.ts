import { REMINDERS_MAX, reminderNotice, type MailNotice, type Reminder } from "@terno/core";
import { captureError } from "@terno/core/diag";
import type { RemindersSnapshot } from "@terno/core/rpc";
import type { MailStore, SyncChange } from "@terno/store";

/**
 * Plan 87's reminders, on the backend: one timer for the soonest one that
 * isn't due yet (none without reminders: idle stays idle), a snapshot to the
 * windows whenever what they show changed (set, cleared, due, answered,
 * merged away), the sweep that ends a "noReply" reminder once someone
 * answered, and one notification when reminders come due (once each, across
 * restarts: the moment it last said so is kept).
 */

/** setTimeout's longest delay; a later reminder re-arms when it runs out */
const MAX_DELAY = 2 ** 31 - 1;
/** after a change touched a reminded thread, at most one look a second (an ingest burst) */
const TOUCH_EVERY_MS = 1000;
/** reminders said up to here (a setting: a restart doesn't say them again) */
export const NOTIFIED_KEY = "reminders:notifiedUpTo";
/** one that came due longer ago than this (Terno was closed for days) is on the Inbox's top, not announced */
const NOTIFY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Plan 348: each reminder set or cleared writes its `reminder` record with it (null while this Mac doesn't sync). */
export interface RemindersSync {
  set(rows: readonly Reminder[]): Promise<SyncChange | null>;
  cleared(threadIds: readonly number[]): Promise<SyncChange | null>;
  written(change: SyncChange | null): void;
}

export interface RemindersHost {
  readonly store: MailStore;
  now(): number;
  emit(snapshot: RemindersSnapshot): void;
  /** reminders that came due: the system notification (attention decides if notifications are on) */
  notify(notice: MailNotice): void;
  /** slices with a turn between them (the slicer's budget) */
  runBudgeted<T>(items: readonly T[], work: (chunk: T[]) => void | Promise<void>): Promise<void>;
  log(level: "info" | "warn" | "error", message: string, extra?: unknown): void;
  sync?: RemindersSync;
}

export class Reminders {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private touchTimer: ReturnType<typeof setTimeout> | null = null;
  /** the threads with a reminder, as of the last look (a change to one of them looks again) */
  private ids = new Set<number>();
  /** what the windows were last sent */
  private sent = "";
  private running: Promise<RemindersSnapshot> | null = null;
  private queued: Promise<RemindersSnapshot> | null = null;
  private armedAt: number | null = null;
  /** the last moment reminders were announced up to (loaded at the first look) */
  private notifiedUpTo: number | null = null;
  private stopped = false;

  constructor(private readonly host: RemindersHost) {}

  /** The reminders now (answered ones ended first); the windows hear of it if it changed, and the timer follows. */
  refresh(): Promise<RemindersSnapshot> {
    // one look at a time; asked during one, the answer is the next look's (the one running may have read before the change)
    if (this.running) {
      this.queued ??= this.running.catch(() => undefined).then(() => {
        this.queued = null;
        return this.refresh();
      });
      return this.queued;
    }
    const run = this.look().finally(() => {
      if (this.running === run) this.running = null;
    });
    this.running = run;
    return run;
  }

  /** when the timer runs next (null: none armed); for tests */
  get nextAt(): number | null {
    return this.armedAt;
  }

  /**
   * Mail changed: while there are reminders, a look (throttled to one a
   * second). Not only for the threads that have one: a merge announces its
   * survivor, an account's removal no thread at all, and either may have
   * taken a reminder with it.
   */
  touched(): void {
    if (this.stopped || this.ids.size === 0 || this.touchTimer) return;
    this.touchTimer = setTimeout(() => {
      this.touchTimer = null;
      if (!this.stopped) void this.refresh();
    }, TOUCH_EVERY_MS);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.touchTimer) clearTimeout(this.touchTimer);
    this.timer = this.touchTimer = null;
    this.armedAt = null;
  }

  /** Sets one reminder on these threads (all or none). */
  /** Plan 446: `ifAbsent`, only threads with no reminder now (Ask's are create-only: they never replace one). */
  async set(threadIds: readonly number[], dueAt: number, kind: Reminder["kind"], o: { ifAbsent?: boolean; signal?: AbortSignal } = {}): Promise<{ rows: Reminder[]; replaced: Reminder[] } | null> {
    const setAt = this.host.now();
    const rows = threadIds.map((threadId) => ({ threadId, dueAt, kind, setAt }));
    const sync = (await this.host.sync?.set(rows)) ?? null;
    // plan 446: a Stop up to here writes nothing (the caller says so); the write itself is one step
    if (o.signal?.aborted) return null;
    const r = await this.host.store.reminders.put(rows, REMINDERS_MAX, { sync, ...(o.ifAbsent ? { ifAbsent: true } : {}) });
    if (!r.ok) return null;
    if (r.put.length) this.host.sync?.written(sync);
    void this.refresh();
    const put = new Set(r.put);
    return { rows: rows.filter((x) => put.has(x.threadId)), replaced: r.replaced };
  }

  /** Only these rows, if still exactly these (and due, with `dueOnly`): an open ends the reminder it saw, never a replacement. */
  async clearExact(rows: readonly Reminder[], dueOnly: boolean): Promise<Reminder[]> {
    const now = this.host.now();
    return this.clearRows(rows.filter((r) => !dueOnly || r.dueAt <= now));
  }

  async clear(threadIds: readonly number[], dueOnly: boolean): Promise<Reminder[]> {
    const dueBy = dueOnly ? this.host.now() : undefined;
    return this.clearThreads(threadIds, dueBy);
  }

  /** these exactly (unless replaced since), their records with them */
  private async clearRows(rows: readonly Reminder[]): Promise<Reminder[]> {
    if (!rows.length) return [];
    const sync = (await this.host.sync?.cleared(rows.map((r) => r.threadId))) ?? null;
    const cleared = await this.host.store.reminders.deleteExact(rows, sync);
    if (cleared.length) {
      this.host.sync?.written(sync);
      void this.refresh();
    }
    return cleared;
  }

  /** these threads' reminders (due by then, with `dueBy`), their records with them: the ones there now are recorded */
  private async clearThreads(threadIds: readonly number[], dueBy?: number): Promise<Reminder[]> {
    const asked = new Set(threadIds);
    const there = this.host.sync ? (await this.host.store.reminders.list()).filter((r) => asked.has(r.threadId) && (dueBy === undefined || r.dueAt <= dueBy)) : [];
    const sync = there.length ? ((await this.host.sync?.cleared(there.map((r) => r.threadId))) ?? null) : null;
    const cleared = await this.host.store.reminders.delete(threadIds, { ...(dueBy !== undefined ? { dueBy } : {}), sync });
    if (cleared.length) {
      this.host.sync?.written(sync);
      void this.refresh();
    }
    return cleared;
  }

  /**
   * Plan 348: another device set this reminder or cleared it (null), in remote mode: nothing recorded. `full`: past the
   * cap, nothing set.
   */
  async applySynced(threadId: number, reminder: Reminder | null): Promise<"ok" | "full"> {
    if (reminder === null) {
      if ((await this.host.store.reminders.delete([threadId])).length) void this.refresh();
      return "ok";
    }
    const r = await this.host.store.reminders.put([reminder], REMINDERS_MAX);
    if (!r.ok) return "full";
    if (r.put.length) void this.refresh();
    return "ok";
  }

  /**
   * Undo: what was set goes (unless replaced since), and what it replaced or
   * cleared comes back where nothing was set since (a newer reminder wins).
   * Over the cap: refused, nothing put back.
   */
  async restore(drop: readonly Reminder[], put: readonly Reminder[]): Promise<boolean> {
    if (drop.length) await this.clearRows(drop);
    let ok = true;
    if (put.length) {
      // only where nothing was set since: those are the ones put back, and recorded
      const set = this.host.sync ? new Set((await this.host.store.reminders.list()).map((r) => r.threadId)) : new Set<number>();
      const sync = (await this.host.sync?.set(put.filter((r) => !set.has(r.threadId)))) ?? null;
      const r = await this.host.store.reminders.put(put, REMINDERS_MAX, { ifAbsent: true, sync });
      ok = r.ok;
      if (r.ok && r.put.length) this.host.sync?.written(sync);
    }
    void this.refresh();
    return ok;
  }

  /** Due reminders of these threads end (they were archived, trashed or marked as spam). */
  async endDue(threadIds: readonly number[]): Promise<Reminder[]> {
    if (this.ids.size === 0 || !threadIds.some((id) => this.ids.has(id))) return [];
    return this.clearThreads(threadIds, this.host.now());
  }

  private async look(): Promise<RemindersSnapshot> {
    const store = this.host.store;
    let list = await store.reminders.list();
    // answered "noReply" ones end, in slices (a long conversation reads its messages); unless replaced meanwhile
    const noReply = list.filter((r) => r.kind === "noReply");
    if (noReply.length) {
      const answered = new Set<number>();
      await this.host.runBudgeted(noReply, async (chunk) => {
        for (const id of await store.reminders.answered(chunk)) answered.add(id);
      });
      if (answered.size) {
        const done = noReply.filter((r) => answered.has(r.threadId));
        // (recorded: a fold on another device never brings an answered one back)
        const sync = (await this.host.sync?.cleared(done.map((r) => r.threadId))) ?? null;
        const gone = await store.reminders.deleteExact(done, sync);
        if (gone.length) this.host.sync?.written(sync);
        const ended = new Set(gone.map((r) => r.threadId));
        list = list.filter((r) => !ended.has(r.threadId));
      }
    }
    const now = this.host.now();
    await this.announce(list, now);
    const snapshot: RemindersSnapshot = { reminders: list.map((r) => ({ ...r, due: r.dueAt <= now })) };
    this.ids = new Set(list.map((r) => r.threadId));
    if (this.stopped) return snapshot;
    this.arm(list, now);
    const text = JSON.stringify(snapshot);
    if (text !== this.sent) {
      this.sent = text;
      this.host.emit(snapshot);
    }
    return snapshot;
  }

  /** The ones that came due since the last announcement (and within a day), in one notice; the moment is kept first. */
  private async announce(list: readonly Reminder[], now: number): Promise<void> {
    const store = this.host.store;
    this.notifiedUpTo ??= await store.settings.get<number>(NOTIFIED_KEY, 0);
    const since = this.notifiedUpTo;
    const fresh = list.filter((r) => r.dueAt <= now && r.dueAt > since && r.dueAt > now - NOTIFY_WINDOW_MS);
    if (fresh.length === 0 || this.stopped) return;
    this.notifiedUpTo = now;
    await store.settings.set(NOTIFIED_KEY, now);
    const at = new Map(fresh.map((r) => [r.threadId, r.dueAt]));
    const rows = (await store.threads.summaries([...at.keys()]))
      .filter((t) => !t.inTrash && !t.inSpam)
      .map((t) => ({ threadId: t.id, dueAt: at.get(t.id)!, fromName: t.fromName, fromEmail: t.fromEmail, subject: t.subject }));
    const notice = reminderNotice(rows, `reminder-${now.toString(36)}`);
    if (notice && !this.stopped) this.host.notify(notice);
  }

  /** One timer, for the soonest reminder that isn't due yet. */
  private arm(list: readonly Reminder[], now: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.armedAt = null;
    let next = Infinity;
    for (const r of list) if (r.dueAt > now && r.dueAt < next) next = r.dueAt;
    if (next === Infinity) return;
    this.armedAt = next;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.armedAt = null;
      if (this.stopped) return;
      this.refresh().catch((error: unknown) => {
        captureError(error, { code: "reminders.failed" });
        this.host.log("warn", "reminders couldn't be read", error instanceof Error ? error.message : error);
      });
    }, Math.min(MAX_DELAY, next - now));
    // never keeps a quitting process alive
    (this.timer as { unref?: () => void }).unref?.();
  }
}
