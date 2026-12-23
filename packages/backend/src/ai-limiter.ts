import { AiError, type AwayPass, costAt, estimateInputTokens, priceOf, UNKNOWN_CLOUD_PRICE, worstCaseUsd, type CompletionRequest, type ModelPrice, type ModelTransport, type RequestPriority, type StreamEvent, type Usage } from "@terno/ai";
import { L } from "@terno/i18n";
import type { AiTaskName } from "@terno/core";
import type { AiUsageReport } from "@terno/core/rpc";
import type { MailStore } from "@terno/store";

/** A background task's share of the provider, across all of them. */
const BACKGROUND_PER_MINUTE = 20;
/**
 * Plan 239 (the owner: "lets completely remove these daily limits … make it something very big"): no task has a daily
 * budget; every background task reads all it's given. What's left is a guard against a fault (a loop asking the same mail
 * again and again), the same for each task and far past anything a mailbox does on purpose. Money's limit is the user's
 * own monthly ceiling (Settings → AI).
 */
export const DAILY_GUARD = { requests: 10_000, inputTokens: 100_000_000 } as const;
/** What runs by itself: what the guard and the monthly ceiling apply to. */
export const BACKGROUND_TASKS: readonly BackgroundTask[] = ["summary", "categorize", "voice", "followup", "reply", "digest", "dated", "scheduling"];
/** How much background work may wait for a permit, so a burst can't pile up in memory. */
const MAX_WAITING = 64;

export type BackgroundTask = "summary" | "categorize" | "voice" | "followup" | "reply" | "digest" | "dated" | "scheduling";
export type LimiterTask = AiTaskName | "filter" | "voice" | "intent" | "reply" | "fileAsk" | "scheduling";

interface Tally {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  usd: number;
  /** how many of these requests' charges are estimates: an unknown price, or usage nobody reported */
  estimated?: number;
}

/**
 * By day (YYYY-MM-DD, local time) and task. Bounded: a month and a bit. `byHand`: a person's own request for what is
 * otherwise background work (a summary asked for): it counts as spent, never toward that work's ceilings.
 */
type UsageBook = Record<string, Partial<Record<LimiterTask | "byHand", Tally>>>;

const BOOK_KEY = "ai:usage";
const KEEP_DAYS = 40;
const FREE: ModelPrice = { input: 0, output: 0 };

export class DailyLimitError extends AiError {
  constructor() {
    super(L("errors.ai.dailyLimit"), "rate_limited");
    this.name = "DailyLimitError";
  }
}

export class MonthlyLimitError extends AiError {
  constructor() {
    super(L("errors.ai.monthlyLimit"), "rate_limited");
    this.name = "MonthlyLimitError";
  }
}

const emptyTally = (): Tally => ({ requests: 0, inputTokens: 0, outputTokens: 0, usd: 0 });

function dayOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

interface Waiter {
  grant: () => void;
  foreground: boolean;
  preempt?: () => void;
}

/** The request holding the local model: a background one can be stopped for a person's (plan 300). */
interface Holder {
  foreground: boolean;
  /** stops it so it can go again later; absent: it can't be (a person's, or a stream that has handed text on) */
  preempt?: () => void;
}

/** What a request is charged before it goes, kept unless the provider reports what really happened. */
interface Reservation {
  day: string;
  task: LimiterTask | "byHand";
  inputTokens: number;
  outputTokens: number;
  usd: number;
  estimated: boolean;
}

interface WrapOptions {
  task: LimiterTask;
  model: string;
  local: boolean;
  foreground: boolean;
  /** plan 144 revision 1: nobody asked for each one, so it's charged and limited as background, but someone is reading: it doesn't queue behind the rest */
  ahead?: boolean;
}

/** A request that may go: what to settle afterward (none when a person's request couldn't even read the book), and its local slot. */
interface Admitted {
  reservation: Reservation | null;
  release: () => void;
}

export interface AiLimiterHost {
  readonly store: Pick<MailStore, "settings">;
  now(): number;
  /** the monthly ceiling on background AI in US dollars; 0: none */
  monthlyLimitUsd(): Promise<number>;
  /** plan 144 revision 3: what's prepared on its own is read again at the last moment, after any wait: it aborts whatever no longer holds */
  beforeAhead?(task: LimiterTask): Promise<void>;
  /** plan 298: where the book is kept; Terno AI's requests have their own, outside the user's spend and ceiling */
  bookKey?: string;
  /**
   * plan 381: the phone's place (a background task's model call waits while it's away, and looks again at the last moment
   * before it leaves); absent: never away
   */
  front?: { readonly away: boolean; wait(signal: AbortSignal, pass?: AwayPass): Promise<void> };
}

const cancelledError = (error: unknown): boolean => error instanceof AiError && error.kind === "cancelled";

/**
 * A wait that ends because its signal did ends as a cancellation the workers know (review #4: a key revoked while a
 * request waits was a raw AbortError, read as the provider failing, and spent an attempt).
 */
const stoppedBy = (signal: AbortSignal): AiError => (signal.reason instanceof AiError ? signal.reason : new AiError(L("errors.ai.cancelled"), "cancelled"));

/** A model on this machine costs nothing; a cloud model nobody priced is counted dear rather than free. */
function priceFor(model: string, local: boolean): { price: ModelPrice; known: boolean } {
  if (local) return { price: FREE, known: true };
  const price = priceOf(model);
  return price ? { price, known: true } : { price: UNKNOWN_CLOUD_PRICE, known: false };
}

/** A server that says it used nothing has told us nothing: the worst case stands, as if it hadn't said. */
const reported = (usage: Usage | undefined): usage is Usage => !!usage && usage.inputTokens + usage.outputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0) > 0;

/**
 * Every request to a provider passes here. It keeps background work within its
 * share, keeps a local model to one request at a time (foreground first), and
 * counts what was spent, so the daily guard or the monthly ceiling can stop work nobody is
 * watching. A person's own request is never refused, only counted.
 *
 * The count is a reservation: a request is charged its worst case, durably,
 * before it leaves, and the charge becomes what it really cost only if the
 * provider says. So concurrent requests can't share one remaining allowance,
 * and a lost response, a failure or a crash mid-request stays counted.
 */
export class AiLimiter {
  private readonly sent: number[] = [];
  private readonly localQueue: Waiter[] = [];
  private localBusy = false;
  private holder: Holder | null = null;
  private waitingBackground = 0;
  private book: UsageBook | null = null;
  private loading: Promise<UsageBook> | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(private readonly host: AiLimiterHost) {}

  wrap(transport: ModelTransport, o: WrapOptions): ModelTransport {
    const counted = o.foreground && (BACKGROUND_TASKS as readonly string[]).includes(o.task) ? "byHand" : o.task;
    const wrapped: ModelTransport = {
      ...transport,
      complete: async (req) => {
        // plan 300: background work on a local model gives way to a person's request and goes again after it
        for (let again = false; ; again = true) {
          const turn = this.preemptible(o, req);
          let admitted: Admitted;
          try {
            admitted = await this.admit(o, counted, turn.req, turn.preempt, again);
          } catch (error) {
            // stopped after it got the model but before it went: it goes again too (a storage failure doesn't: review #6)
            if (turn.preempted() && cancelledError(error)) continue;
            throw error;
          }
          const { reservation, release } = admitted;
          try {
            // stopped while its use was being written down: it never reached the model, so it isn't counted (review #1)
            if (turn.preempted()) {
              this.forget(reservation);
              continue;
            }
            // an answer that came back whole is kept even if the stop came as it did (a stopped call rejects)
            const completion = await transport.complete(turn.req);
            this.settle(reservation, o, completion.usage);
            return completion;
          } catch (error) {
            // each send to the model counts, the one stopped too (the daily guard counts what reached it)
            if (!turn.preempted()) throw error;
          } finally {
            release();
          }
        }
      },
    };
    if (transport.stream) {
      const inner = transport.stream.bind(transport);
      const admit = (req: CompletionRequest, preempt: (() => void) | undefined, again: boolean) => this.admit(o, counted, req, preempt, again);
      const settle = (reservation: Reservation | null, usage: Usage | undefined) => this.settle(reservation, o, usage);
      const forget = (reservation: Reservation | null) => this.forget(reservation);
      const preemptible = (req: CompletionRequest) => this.preemptible(o, req);
      wrapped.stream = async function* (req: CompletionRequest): AsyncGenerator<StreamEvent> {
        for (let again = false; ; again = true) {
          const turn = preemptible(req);
          let admitted: Admitted;
          try {
            admitted = await admit(turn.req, turn.preempt, again);
          } catch (error) {
            if (turn.preempted() && cancelledError(error)) continue;
            throw error;
          }
          const { reservation, release } = admitted;
          if (turn.preempted()) {
            forget(reservation);
            release();
            continue;
          }
          let usage: Usage | undefined;
          let handed = false;
          let stopped = false;
          try {
            for await (const event of inner(turn.req)) {
              // stopped before anything was handed on: closed here, and it goes again (review #2: an SDK may end quietly)
              if (!handed && turn.preempted()) {
                stopped = true;
                break;
              }
              if (event.type === "done") usage = event.usage;
              // what's been handed on can't be taken back: from here it runs to its end
              if (!handed) turn.settled();
              handed = true;
              yield event;
            }
            if (stopped || (!handed && turn.preempted())) continue;
            return;
          } catch (error) {
            if (handed || !turn.preempted()) throw error;
          } finally {
            // once per try, however it ended, a consumer closing early after `done` included (review #7)
            settle(reservation, usage);
            release();
          }
        }
      };
    }
    return wrapped;
  }

  /**
   * Plan 300: a background request on a local model gets a stop of its own, which a person's request may pull while
   * this one holds the model; anything else goes as it came.
   */
  private preemptible(o: WrapOptions, req: CompletionRequest): { req: CompletionRequest; preempt?: () => void; preempted: () => boolean; settled: () => void } {
    if (!o.local || o.foreground || o.ahead || req.priority?.promoted) return { req, preempted: () => false, settled: () => {} };
    const stop = new AbortController();
    let open = true;
    return {
      req: { ...req, signal: AbortSignal.any([req.signal, stop.signal]) },
      preempt: () => {
        if (open && !req.priority?.promoted) stop.abort(new AiError(L("errors.ai.cancelled"), "cancelled"));
      },
      // stopped by a person's request, not by whoever asked for this one
      preempted: () => stop.signal.aborted && !req.signal.aborted,
      settled: () => {
        open = false;
      },
    };
  }

  /** A try stopped before it reached the model: it isn't counted (its next try is). */
  private forget(reservation: Reservation | null): void {
    if (!reservation || !this.book) return;
    this.unreserve(this.book, reservation);
    void this.persist().catch(() => {});
  }

  /**
   * Background work is refused early when it can't fit, waits its turn, and is
   * asked again after waiting, since the book moved meanwhile. The last check
   * and the charge happen with no await between them.
   */
  private async admit(o: WrapOptions, counted: LimiterTask | "byHand", req: CompletionRequest, preempt?: () => void, again = false): Promise<Admitted> {
    for (;;) {
      const admitted = await this.admitOnce(o, counted, req, preempt, again);
      // plan 381 (Astra's review, 7): the phone went behind while this waited for its minute, the local model or its last
      // look: it never left, so it isn't counted and gives its slot back, and goes once the phone is in front again
      // (plan 540: one with a wake's pass goes from behind, counted here, as it leaves)
      if (o.foreground || !this.host.front?.away || req.priority?.away?.take()) return admitted;
      this.forget(admitted.reservation);
      admitted.release();
      again = true;
    }
  }

  private async admitOnce(o: WrapOptions, counted: LimiterTask | "byHand", req: CompletionRequest, preempt: (() => void) | undefined, again: boolean): Promise<Admitted> {
    const { price } = priceFor(o.model, o.local);
    const worst = { inputTokens: estimateInputTokens(req), outputTokens: req.maxTokens, usd: worstCaseUsd(price, req) };
    const task = o.task as BackgroundTask;
    if (!o.foreground) {
      // plan 381: a phone behind other apps calls no model; the work goes once it's back in front
      if (this.host.front) await this.host.front.wait(req.signal, req.priority?.away).catch(() => { throw stoppedBy(req.signal); });
      const book = await this.bookFor(false);
      this.checkCeilings(book!, task, worst, await this.host.monthlyLimitUsd());
      // (a preempted request going again already had its share: Codex critique #2)
      if (!o.ahead && !again) await this.takeMinuteSlot(req.signal, req.priority);
    }
    const release = o.local ? await this.takeLocal(o.foreground || o.ahead === true, req.signal, preempt, req.priority) : () => {};
    try {
      if (o.ahead || o.task === "digest" || o.task === "dated" || o.task === "followup") await this.host.beforeAhead?.(o.task);
      if (req.signal.aborted) throw new AiError(L("errors.ai.cancelled"), "cancelled");
      const book = await this.bookFor(o.foreground);
      if (!o.foreground) this.checkCeilings(book!, task, worst, await this.host.monthlyLimitUsd());
      if (!book) return { reservation: null, release };
      const reservation = this.reserve(book, counted, worst, !o.local);
      // written before anything leaves, so a crash mid-request stays counted
      await this.persist().catch(() => {
        if (o.foreground) return;
        this.unreserve(book, reservation);
        throw this.notSaved();
      });
      return { reservation, release };
    } catch (error) {
      release();
      throw error;
    }
  }

  private notSaved(): AiError {
    return new AiError(L("errors.ai.usageNotSaved"), "unavailable");
  }

  /** A person's request goes even when the book can't be read; background work can't be held to a ceiling it can't see. */
  private async bookFor(foreground: boolean): Promise<UsageBook | null> {
    try {
      return await this.load();
    } catch {
      if (foreground) return null;
      throw this.notSaved();
    }
  }

  private checkCeilings(book: UsageBook, task: BackgroundTask, worst: Pick<Reservation, "inputTokens" | "usd">, ceiling: number): void {
    const today = book[dayOf(this.host.now())]?.[task] ?? emptyTally();
    if (today.requests + 1 > DAILY_GUARD.requests || today.inputTokens + worst.inputTokens > DAILY_GUARD.inputTokens) throw new DailyLimitError();
    if (ceiling > 0 && this.monthBackgroundUsd(book) + worst.usd > ceiling) throw new MonthlyLimitError();
  }

  private reserve(book: UsageBook, task: LimiterTask | "byHand", worst: Pick<Reservation, "inputTokens" | "outputTokens" | "usd">, estimated: boolean): Reservation {
    const day = dayOf(this.host.now());
    const tally = ((book[day] ??= {})[task] ??= emptyTally());
    tally.requests++;
    tally.inputTokens += worst.inputTokens;
    tally.outputTokens += worst.outputTokens;
    tally.usd += worst.usd;
    if (estimated) tally.estimated = (tally.estimated ?? 0) + 1;
    const days = Object.keys(book).sort();
    while (days.length > KEEP_DAYS) delete book[days.shift()!];
    return { day, task, ...worst, estimated };
  }

  /** It never left: nothing was spent. */
  private unreserve(book: UsageBook, r: Reservation): void {
    const tally = book[r.day]?.[r.task];
    if (!tally) return;
    tally.requests = Math.max(0, tally.requests - 1);
    this.adjust(tally, -r.inputTokens, -r.outputTokens, -r.usd);
    if (r.estimated) tally.estimated = Math.max(0, (tally.estimated ?? 0) - 1);
  }

  private adjust(tally: Tally, inputTokens: number, outputTokens: number, usd: number): void {
    tally.inputTokens = Math.max(0, tally.inputTokens + inputTokens);
    tally.outputTokens = Math.max(0, tally.outputTokens + outputTokens);
    tally.usd = Math.max(0, tally.usd + usd);
  }

  /** The provider said what happened: the reservation becomes that. With nothing reported, the worst case stands. */
  private settle(r: Reservation | null, o: WrapOptions, usage: Usage | undefined): void {
    if (!r || !reported(usage)) return;
    const tally = this.book?.[r.day]?.[r.task];
    if (!tally) return;
    const { price, known } = priceFor(o.model, o.local);
    this.adjust(tally, usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0) - r.inputTokens, usage.outputTokens - r.outputTokens, costAt(price, usage) - r.usd);
    if (r.estimated && known) tally.estimated = Math.max(0, (tally.estimated ?? 0) - 1);
    // a failed write leaves the worst case on disk, which errs the safe way
    void this.persist().catch(() => {});
  }

  /** Waits for a slot in the minute. */
  private async takeMinuteSlot(signal: AbortSignal, priority?: RequestPriority): Promise<void> {
    // plan 300: a person asked for it now: no share of the minute to wait for
    if (priority?.promoted) return;
    if (this.waitingBackground >= MAX_WAITING) throw new AiError(L("errors.ai.rateLimited", { provider: "Terno" }), "rate_limited");
    this.waitingBackground++;
    try {
      for (;;) {
        if (signal.aborted) throw stoppedBy(signal);
        if (priority?.promoted) return;
        const now = this.host.now();
        while (this.sent.length && now - this.sent[0]! >= 60_000) this.sent.shift();
        if (this.sent.length < BACKGROUND_PER_MINUTE) {
          this.sent.push(now);
          return;
        }
        await this.sleep(Math.max(50, 60_000 - (now - this.sent[0]!)), signal, priority);
      }
    } finally {
      this.waitingBackground--;
    }
  }

  private sleep(ms: number, signal: AbortSignal, priority?: RequestPriority): Promise<void> {
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        offPromote?.();
        reject(stoppedBy(signal));
      };
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        offPromote?.();
        resolve();
      }, ms);
      // plan 300: raised while it sleeps: it wakes now
      const offPromote = priority?.onPromote(() => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        resolve();
      });
      (timer as { unref?: () => void }).unref?.();
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  private async takeLocal(foreground: boolean, signal: AbortSignal, preempt?: () => void, priority?: RequestPriority): Promise<() => void> {
    if (signal.aborted) throw stoppedBy(signal);
    // plan 300: promoted, it's a person's: never stopped, never behind background work
    const mine = (): boolean => foreground || priority?.promoted === true;
    const stopHolder = () => {
      if (this.holder && !this.holder.foreground) this.holder.preempt?.();
    };
    if (this.localBusy) {
      // plan 300: a person doesn't wait for background work: it stops, and goes again behind them
      if (mine()) stopHolder();
      await new Promise<void>((resolve, reject) => {
        const waiter: Waiter = {
          foreground: mine(),
          preempt,
          grant: () => {
            signal.removeEventListener("abort", onAbort);
            offPromote?.();
            resolve();
          },
        };
        const ahead = (w: Waiter) => {
          // behind other foreground work, ahead of the background
          const at = this.localQueue.findIndex((x) => !x.foreground);
          if (at < 0) this.localQueue.push(w);
          else this.localQueue.splice(at, 0, w);
        };
        // raised while it waits: it moves up, and the background request holding the model gives way
        const offPromote = waiter.foreground ? undefined : priority?.onPromote(() => {
          const at = this.localQueue.indexOf(waiter);
          if (at < 0) return;
          this.localQueue.splice(at, 1);
          waiter.foreground = true;
          waiter.preempt = undefined;
          ahead(waiter);
          stopHolder();
        });
        const onAbort = () => {
          offPromote?.();
          const at = this.localQueue.indexOf(waiter);
          if (at >= 0) this.localQueue.splice(at, 1);
          reject(stoppedBy(signal));
        };
        signal.addEventListener("abort", onAbort, { once: true });
        if (waiter.foreground) ahead(waiter);
        else this.localQueue.push(waiter);
      });
    }
    this.localBusy = true;
    // handed the model by release() (which named it holder already), or taking it free
    const current = this.holder;
    const holder: Holder = current && current.preempt === preempt ? current : { foreground: mine(), preempt };
    if (mine()) {
      holder.foreground = true;
      holder.preempt = undefined;
    }
    this.holder = holder;
    // promoted while it runs: it can't be stopped from then on
    const offRunning = holder.foreground ? undefined : priority?.onPromote(() => {
      holder.foreground = true;
      holder.preempt = undefined;
    });
    let released = false;
    return () => {
      if (released) return;
      released = true;
      offRunning?.();
      this.localBusy = false;
      if (this.holder === holder) this.holder = null;
      const next = this.localQueue.shift();
      if (next) {
        this.localBusy = true;
        // it holds the model from now: a person arriving before it runs can still stop it
        this.holder = { foreground: next.foreground, preempt: next.preempt };
        next.grant();
      }
    };
  }


  /** One read however many ask at once: a second copy of the book would lose what the first has charged. */
  private load(): Promise<UsageBook> {
    if (this.book) return Promise.resolve(this.book);
    this.loading ??= this.host.store.settings.get<UsageBook>(this.host.bookKey ?? BOOK_KEY, {}).then(
      (book) => {
        this.loading = null;
        return (this.book = book);
      },
      (error: unknown) => {
        this.loading = null;
        throw error;
      },
    );
    return this.loading;
  }

  /** The whole book as it is when its turn comes, so an awaited write holds every charge made before it. */
  private persist(): Promise<void> {
    const write = this.writing.then(() => this.host.store.settings.set(this.host.bookKey ?? BOOK_KEY, this.book));
    this.writing = write.catch(() => {});
    return write;
  }

  private monthBackgroundUsd(book: UsageBook): number {
    const month = dayOf(this.host.now()).slice(0, 7);
    let usd = 0;
    for (const [day, tasks] of Object.entries(book)) {
      if (!day.startsWith(month)) continue;
      // whatever runs by itself: the registry above, so a new background task can't spend past the ceiling unseen
      for (const task of BACKGROUND_TASKS) usd += tasks[task]?.usd ?? 0;
    }
    return usd;
  }

  async report(): Promise<AiUsageReport> {
    const book = await this.load();
    const today = dayOf(this.host.now());
    const month = today.slice(0, 7);
    const report: AiUsageReport = { today: { requests: 0, usd: 0 }, month: { requests: 0, usd: 0 }, monthBackgroundUsd: this.monthBackgroundUsd(book), monthAsk: { requests: 0, usd: 0 }, estimated: false };
    for (const [day, tasks] of Object.entries(book)) {
      if (day.startsWith(month) && tasks.ask) {
        report.monthAsk.requests += tasks.ask.requests;
        report.monthAsk.usd += tasks.ask.usd;
      }
      for (const tally of Object.values(tasks)) {
        if (day === today) {
          report.today.requests += tally.requests;
          report.today.usd += tally.usd;
        }
        if (day.startsWith(month)) {
          report.month.requests += tally.requests;
          report.month.usd += tally.usd;
          if ((tally.estimated ?? 0) > 0) report.estimated = true;
        }
      }
    }
    return report;
  }
}
