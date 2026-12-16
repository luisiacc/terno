import { AiError, deliveryOf, newPriority, SUMMARY_PROMPT_VERSION, summaryBudget, summaryPrompt, type AiTasks, type RequestPriority, type SummaryReader, type ThreadText } from "@terno/ai";
import { addressKey, readingWords, withoutQuotes, wordsIn, type AiErrorKind, type AiProviderId, type AiSummarizeResult, type AiSummariesStatus, type AiSummary, type AiSummaryRead } from "@terno/core";
export { withoutQuotes };
import { captureError } from "@terno/core/diag";
import { RpcError, type AppSettings } from "@terno/core/rpc";
import { DEFAULT_LOCALE, isLocaleId, L, type LocaleId } from "@terno/i18n";
import { NEW_MAIL_MS, SUMMARY_MAX_ROWS, summaryBlocked, type AiSummaryRow, type MailStore, type SummarySources, type SummarySourceMessage } from "@terno/store";
import { DailyLimitError, MonthlyLimitError } from "./ai-limiter";
import { isPassing, ReaderRetry } from "./ai-retry";
import { toRpcError } from "./ai-service";
import { UI_LOCALE_KEY } from "./forwarding";
import { sinceBoundary, storedSince } from "./summary-since";
import { localIdentity } from "./prompt-identity";

const PAGE = 50;
/** A thread with less new text than this keeps its text: a summary of three lines is longer than the mail (a machine's by its reading, plan 269). */
const MIN_WORDS = 60;
const WORD_READ_CHARS = 4000;

/** What's sent: plan 132 §4.3, in rough tokens of 4 characters. */
const CHARS_PER_TOKEN = 4;
const NEWEST_TOKENS = 4000;
const OTHER_TOKENS = 400;
const OTHERS = 12;
/** the rest of a long conversation, from, date and snippet: a thread of a thousand can't send a thousand */
const REST = 40;
/** the last message's quotes too, up to this: when it's the reader's, what it quotes can be the only copy here */
const LAST_TOKENS = 1500;
/** a window smaller than this keeps every message's own words before anyone's quotes */
const ROOM_FOR_QUOTES = 32_000;
/** a quoted reply is mostly quote: read enough of it to have 400 tokens left */
const QUOTED_READ_FACTOR = 4;

export interface SummaryHost {
  readonly store: MailStore;
  now(): number;
  settings(): Promise<AppSettings>;
  /** plan 157: the switch, and AI being there at all: off, nothing is marked, queued or sent */
  runs(settings: AppSettings): boolean;
  /** plan 211: the account's "Use AI" switch (the gate: a lookup) */
  allowed(accountId: number): boolean;
  forTask(o: { foreground: boolean }): Promise<AiTasks>;
  /** plan 320 §4.6: the addresses prompts call the reader's own (every device's accounts); absent: this device's */
  promptIdentity?(): Promise<ReadonlySet<string>>;
  begin(requestId: string, clientId: string): { signal: AbortSignal; release: () => void };
  /** tells open readers, never MCP */
  ready(threadId: number): void;
  log(level: "info" | "warn" | "error", message: string, extra?: unknown): void;
}

const day = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const nameOf = (m: SummarySourceMessage) => (m.fromName ? `${m.fromName} <${m.fromEmail}>` : m.fromEmail);

/**
 * Serialized, a small window can still be too full: tags, addresses and every snippet count. What goes first is what
 * says least: the oldest headers, then the oldest of the others, and only then the newest message's own words.
 */
function fit(subject: string, thread: ThreadText[], newestAt: number, room: number, reader: SummaryReader, compact: boolean): { subject: string; thread: ThreadText[] } {
  if (room === Infinity) return { subject, thread };
  // a subject can't take the whole window from the words it heads
  const head = subject.slice(0, Math.floor(room / 8));
  let kept = thread;
  let newest = kept[newestAt]!;
  const size = () => summaryPrompt({ subject: head, thread: kept, reader, compact }).length;
  while (size() > room && kept.length > 1) {
    const at = kept[0] === newest ? 1 : 0;
    kept = kept.filter((_, i) => i !== at);
  }
  // the names go before the words: where the reader was on it stays (`readerOn`), and a card about nothing helps nobody
  if (size() > room) {
    newest = { ...newest, to: undefined, cc: undefined };
    kept = [newest];
  }
  const over = size() - room;
  if (over > 0) {
    newest = { ...newest, text: newest.text.slice(0, Math.max(0, newest.text.length - over)) };
    kept = [newest];
  }
  return { subject: head, thread: kept };
}

/**
 * Plan 320 §4.6: the prompts' own set: mail from any mailbox of the account's devices is the reader's own, as it is on
 * the device that holds it, so two devices ask alike.
 */
export function withIdentity(sources: SummarySources, identity: ReadonlySet<string>): SummarySources {
  const theirs = (m: SummarySources["messages"][number]) => !m.own && identity.has(addressKey(m.fromEmail));
  if (!sources.messages.some(theirs) && [...identity].every((a) => sources.ownEmails.includes(a))) return sources;
  return { ...sources, ownEmails: [...new Set([...sources.ownEmails, ...identity])], messages: sources.messages.map((m) => (theirs(m) ? { ...m, own: true } : m)) };
}

/** Who's reading: the thread's account, under the name their own mail or their correspondents use for it. */
function readerOf(sources: SummarySources, own: ReadonlySet<string>): SummaryReader {
  const named = sources.messages.find((m) => m.own && m.fromName)?.fromName ?? sources.messages.flatMap((m) => [...m.to, ...m.cc]).find((r) => r.name && own.has(r.email.trim().toLowerCase()))?.name ?? "";
  return { name: named, email: sources.accountEmail };
}

/** What goes to the model, and which message each label stands for. */
async function assemble(store: MailStore, sources: SummarySources, contextTokens: number | null, since: number | null): Promise<{ subject: string; thread: ThreadText[]; reader: SummaryReader; labels: Map<string, number>; compact: boolean; lean: boolean; since: number | null }> {
  const messages = sources.messages.filter((m) => !m.trash && !m.spam);
  // an alias shows up as the address their own mail came from
  const own = new Set([...sources.ownEmails, ...sources.messages.filter((m) => m.own).map((m) => m.fromEmail.trim().toLowerCase())]);
  const reader = readerOf(sources, own);
  const newest = [...messages].reverse().find((m) => !m.own) ?? messages[messages.length - 1]!;
  const others = messages.filter((m) => m !== newest).slice(-OTHERS);
  // a small window: the newest message first, the others share what's left (plan 133 §1.3's way of sizing down)
  // plan 279: the since's words count whenever one may be asked; a whole-only fallback then has room to spare. A window
  // the since alone would make compact sends the whole summary's full prompt instead (Astra review 11)
  const plain = summaryBudget(contextTokens);
  const withSince = since === null ? plain : summaryBudget(contextTokens, true);
  if (withSince.compact && !plain.compact) since = null;
  const { promptChars: room, compact, lean } = since === null ? plain : withSince;
  const newestLimit = Math.min(NEWEST_TOKENS * CHARS_PER_TOKEN, Math.floor(room * 0.6));
  const otherLimit = Math.min(OTHER_TOKENS * CHARS_PER_TOKEN, Math.floor((room * 0.3) / Math.max(1, others.length)));
  const last = messages[messages.length - 1]!;
  const lastLimit = Math.min(LAST_TOKENS * CHARS_PER_TOKEN, Math.floor(room * 0.2));
  const texts = await store.aiSummaries.text([
    { messageId: newest.id, limit: newestLimit },
    ...others.map((m) => ({ messageId: m.id, limit: m === last ? newestLimit : otherLimit * QUOTED_READ_FACTOR })),
  ]);
  const rest = new Set(messages.filter((m) => m !== newest && !others.includes(m)).slice(-REST).map((m) => m.id));
  const chosen = messages.filter((m) => m === newest || others.includes(m) || rest.has(m.id));
  const from = since === null ? -1 : messages.findIndex((m) => m.id === since);
  const drafted = chosen.map((m): ThreadText => {
    const stored = texts.get(m.id);
    const authored = stored == null ? null : withoutQuotes(stored).slice(0, otherLimit);
    // their own words come first, whatever the quote's size; what it quotes follows in the room left
    const text = m === newest ? stored : stored == null ? null : m === last && room >= ROOM_FOR_QUOTES && stored !== authored ? `${authored}\n\n${stored.slice(0, lastLimit)}` : authored;
    const isNew = from >= 0 && messages.indexOf(m) >= from;
    return { label: `m${m.id}`, from: nameOf(m), ...deliveryOf(m, own), date: day(m.date), own: m.own, text: text || m.snippet, ...(isNew ? { isNew } : {}) };
  });
  const { subject, thread: cut } = fit(sources.subject, drafted, chosen.indexOf(newest), room, reader, compact);
  // plan 279 (Codex review 6): asked of what's actually sent: the first new message and something before it, or none
  const first = cut.findIndex((t) => t.isNew);
  const asked = !compact && first > 0 && cut[first]!.label === `m${since}`;
  const fitted = asked ? cut : cut.map((t) => ({ ...t, isNew: undefined }));
  const labels = new Map<string, number>();
  // labelled last: what's dropped leaves no gap in what the model can cite
  const thread = fitted.map((t, i): ThreadText => {
    const label = `m${i + 1}`;
    labels.set(label, Number(t.label.slice(1)));
    return { ...t, label };
  });
  return { subject, thread, reader, labels, compact, lean, since: asked ? since : null };
}

async function sha256(text: string): Promise<string> {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * What a row reads as, for the reader. Plan 279: a since naming a message the conversation no longer has (trashed, gone)
 * isn't shown, and neither is a malformed one.
 */
function viewOf(row: AiSummaryRow, sources: SummarySources): AiSummary | null {
  if (!row.bodyJson || !row.provider || !row.model || row.generatedAt === null) return null;
  try {
    const body = JSON.parse(row.bodyJson) as Pick<AiSummary, "summary" | "items"> & { since?: { from?: unknown; text?: unknown } };
    const from = body.since?.from, text = body.since?.text;
    // an empty text still says where the new mail starts: its rows go first (Codex code review 5)
    const there = typeof from === "number" && typeof text === "string" && sources.messages.some((m) => m.id === from && !m.trash && !m.spam);
    return { threadId: row.threadId, summary: body.summary, items: body.items, ...(there ? { since: { from: from as number, text: text as string } } : {}), provider: row.provider as AiProviderId, model: row.model, generatedAt: row.generatedAt };
  } catch {
    return null;
  }
}

type Run = { outcome: "written" | "moved" | "blocked" | "gone"; summary?: AiSummary };
/** A request on a thread, with where what's new starts for it: another request joins it only at the same boundary (Codex review 3). */
/** `promote`: a background run a person asked for meanwhile goes as theirs (plan 300); absent on a person's own run */
type Running = { run: Promise<Run>; since: number | null; promote?: () => void };
interface RunOptions {
  foreground: boolean;
  signal: AbortSignal;
  ai?: AiTasks;
  again?: boolean;
  /** plan 279: where what's new starts, from `sinceBoundary` (null: no since asked) */
  since: number | null;
  /** plan 300: the background run's priority, raised when a person asks for this conversation meanwhile */
  priority?: RequestPriority;
}

/**
 * Plan 132: makes a thread's summary, as new mail arrives (a durable queue, drained through the limiter, oldest first,
 * only when something wakes it: no timers on an empty queue) or when the user asks (§7, ahead of the queue and outside
 * its ceilings). Every failure kind has a transition (revision 4):
 *
 * - runnable rows go in order, and a pass over the queue is one keyset walk, so what can't run yet can't stall the rest
 * - waiting for a body: stays pending, skipped; a body arriving wakes the worker
 * - `rate_limited`, `unavailable`, `timeout` (plan 362, `ReaderRetry`): no attempt spent and never failed for it; it waits
 *   on its own and the pass goes on, or the provider waits and the pass ends
 * - `invalid_output`, `refused`, `unsupported`: failed at once
 * - `auth`, `not_configured`, `blocked`: paused, no attempt spent, until settings change
 * - the day's or month's limit: stopped, no attempt spent, until the next day's first wake-up or settings change
 * - `cancelled`: stays runnable, no attempt spent
 */
export class SummaryWorker {
  private active = false;
  private stopped = false;
  private running = false;
  private again = false;
  private generation = new AbortController();
  /** aborts everything in flight when the data is cleared, requests by hand included */
  private cleared = new AbortController();
  private paused: AiSummariesStatus["blockedBy"] = null;
  /** the day a limit stopped it: the next day's first wake-up looks again */
  private limited: { day: string; because: NonNullable<AiSummariesStatus["blockedBy"]> } | null = null;
  /** plan 362: what waits out a provider's failure, and the one timer that comes back for it */
  private readonly retry = new ReaderRetry({ now: () => this.host.now(), wake: () => this.wake() });
  private prunedDay: string | null = null;
  /** requests in flight, by thread: a request on the same thread joins instead of paying twice */
  private readonly inflight = new Map<number, Running>();
  /** plan 211: each run with its account, so that account's "Use AI" going off stops it at the provider */
  private readonly runs = new Set<{ accountId: number; controller: AbortController }>();

  constructor(private readonly host: SummaryHost) {}

  /** ingest's one boolean: nothing is marked or queued unless this is on */
  get isActive(): boolean {
    return this.active && !this.stopped;
  }

  /** a live timer waiting on a provider (null on an empty queue); for tests */
  get timer(): ReturnType<typeof setTimeout> | null {
    return this.retry.armed;
  }

  async start(): Promise<void> {
    this.active = this.host.runs(await this.host.settings());
    if (this.stopped) return;
    if (this.active) this.wake();
    // what a quit left queued can't wait for AI to come back: that would send mail from before it
    else void this.host.store.aiSummaries.dropPending().catch(() => {});
  }

  stop(): void {
    this.stopped = true;
    this.generation.abort();
    this.retry.clear();
  }

  /**
   * Something changed that may let queued work run: new mail, a body. A no-op when off or stopped, and while a provider
   * that failed is left alone (plan 362: a burst of mail can't hammer it). `network`: it's reachable again: that wait is over.
   */
  wake(o: { network?: boolean } = {}): void {
    if (!this.isActive || this.paused) return;
    if (o.network) this.retry.release();
    if (this.retry.holding) return;
    if (this.limited) {
      if (this.limited.day === day(this.host.now())) return;
      this.limited = null;
    }
    void this.drain().catch((error: unknown) => {
      captureError(error, { code: "ai.failed" });
      this.host.log("warn", "summaries stopped", error instanceof Error ? error.message : error);
    });
  }

  /** Plan 211: the account's AI went off: what's running on its mail stops (by hand too), and its queued rows go when reached. */
  accountOff(accountId: number): void {
    for (const r of this.runs) if (r.accountId === accountId) r.controller.abort();
    this.wake();
  }

  /** Settings changed: a key or a provider may unblock it; off, or AI gone, drops the queue and what's running. */
  settingsChanged(settings: AppSettings): void {
    const on = this.host.runs(settings);
    const off = this.active && !on;
    this.active = on;
    this.paused = null;
    this.limited = null;
    this.retry.clear();
    if (off) {
      this.generation.abort();
      this.generation = new AbortController();
      void this.host.store.aiSummaries.dropPending().catch(() => {});
      return;
    }
    this.wake();
  }

  async status(): Promise<AiSummariesStatus> {
    const [pending, failure] = await Promise.all([this.host.store.aiSummaries.pendingCount(), this.host.store.aiSummaries.lastFailure()]);
    return { pending, blockedBy: this.paused ?? this.limited?.because ?? null, lastError: (failure?.kind as AiErrorKind | undefined) ?? null };
  }

  private async drain(): Promise<void> {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.again = false;
        await this.bounds();
        await this.pass(this.generation);
        // a wake during a failing call waits out the provider like any other (plan 362, Codex review 6)
      } while (this.again && this.isActive && !this.paused && !this.limited && !this.retry.holding);
    } finally {
      this.running = false;
    }
  }

  /** Once a day, in a background slice: what's past its moment goes, and the table stays within its size. */
  private async bounds(): Promise<void> {
    const today = day(this.host.now());
    if (this.prunedDay === today) return;
    this.prunedDay = today;
    await this.host.store.newMail.prune(this.host.now());
    await this.host.store.aiSummaries.prune(this.host.now(), SUMMARY_MAX_ROWS);
  }

  /** One keyset walk of the queue, stopping early when the provider can't take more. */
  private async pass(generation: AbortController): Promise<void> {
    try {
      await this.walk(generation);
    } finally {
      // plan 362: rows left waiting out a failure come back when the first may go
      this.retry.ended();
    }
  }

  private async walk(generation: AbortController): Promise<void> {
    let after: { createdAt: number; threadId: number } | null = null;
    for (;;) {
      const page: AiSummaryRow[] = await this.host.store.aiSummaries.pending(after, PAGE);
      if (!page.length) return;
      for (const row of page) {
        if (generation !== this.generation || !this.isActive) return;
        after = { createdAt: row.createdAt, threadId: row.threadId };
        if (this.inflight.has(row.threadId) || this.retry.waiting(row.threadId)) continue;
        if ((await this.consider(row, generation)) === "stop") return;
      }
    }
  }

  private async consider(row: AiSummaryRow, generation: AbortController): Promise<"next" | "stop"> {
    const { store } = this.host;
    const settings = await this.host.settings();
    if (!this.host.runs(settings)) return "stop";
    const sources = await store.aiSummaries.sources(row.threadId);
    // a cascade took the row with the thread
    if (!sources) return "next";
    // plan 211: an account the AI may not read: nothing queued of it is ever sent (turned back on, new mail is)
    if (!this.host.allowed(sources.accountId)) {
      await store.aiSummaries.drop(row.threadId, row.throughMessageId);
      return "next";
    }
    // plan 261: a verification code is no reading: its arrival asks for no summary (by hand still makes one)
    const marks = sources.messages.filter((m) => m.markedAt !== null && !m.trash && !m.spam && !m.code);
    const floor = Math.max(this.host.now() - NEW_MAIL_MS, settings.summaries.enabledAt ?? 0);
    if (summaryBlocked(sources) || !sources.inInbox || sources.tab > 0 || !marks.some((m) => m.markedAt! >= floor)) {
      await store.aiSummaries.drop(row.threadId, row.throughMessageId);
      return "next";
    }
    // it never fetches a body by itself beyond what sync does: a body arriving wakes it
    if (marks.some((m) => m.bodyState !== "full" && !m.bodyUnavailable)) return "next";
    const texts = await store.aiSummaries.text(marks.map((m) => ({ messageId: m.id, limit: WORD_READ_CHARS })));
    // plan 269: a machine's mail counts what a person reads in it, never its template, links and footer
    const words = marks.reduce((n, m) => {
      const own = withoutQuotes(texts.get(m.id) ?? "");
      return n + (m.person ? wordsIn(own) : readingWords(own));
    }, 0);
    // plan 279 (Fable review 5): a short reply from a person in a conversation that had a summary is what changed
    // ("Let's do Thursday instead"): it's summarized, and a courtesy reply gets an empty since
    // (a fresh mark only: an expired one left behind by a failure waives nothing: Codex code review 8)
    if (words < MIN_WORDS && !(row.bodyJson !== null && marks.some((m) => m.person === true && m.markedAt! >= floor))) {
      await store.aiSummaries.drop(row.threadId, row.throughMessageId);
      return "next";
    }
    const { signal, release } = this.host.begin(`summary-worker:${row.threadId}`, "summary-worker");
    try {
      const since = sinceBoundary(sources.messages, { floor, snapshot: null, stored: storedSince(row.bodyJson) });
      // plan 300: a person asking for this one meanwhile raises it (never a second request, never a race to write)
      const priority = newPriority();
      const { running, joined } = this.single(row.threadId, since, () => this.run(sources, row, { foreground: false, signal: AbortSignal.any([signal, generation.signal]), since, priority }), () => priority.promote());
      // someone asked by hand while this looked: theirs is this thread's request, and its result lands on the row
      if (joined) return "next";
      const run = await running.run;
      if (run.outcome === "blocked") await store.aiSummaries.drop(row.threadId, row.throughMessageId);
      // a newer message or a change of its sources: the row is still queued, behind this pass
      if (run.outcome === "moved") this.again = true;
      return "next";
    } catch (error) {
      return this.failed(row, error);
    } finally {
      release();
    }
  }

  private async failed(row: AiSummaryRow, error: unknown): Promise<"next" | "stop"> {
    const { store } = this.host;
    if (error instanceof DailyLimitError || error instanceof MonthlyLimitError) {
      const limit = error instanceof DailyLimitError ? "daily" : "monthly";
      this.limited = { day: day(this.host.now()), because: { kind: error.kind, message: error.message, ...(error.i18n ? { i18n: error.i18n } : {}), limit } };
      this.host.log("info", "summaries stopped at a limit", { limit });
      return "stop";
    }
    if (!(error instanceof AiError)) captureError(error, { code: "ai.failed" });
    const kind: AiErrorKind = error instanceof AiError ? error.kind : "unavailable";
    this.host.log("info", "summary failed", { aiKind: kind });
    switch (kind) {
      case "cancelled":
        return "stop";
      case "auth":
      case "not_configured":
      case "blocked":
      // plan 298: Terno AI's guard: nothing until its date (the pause's end wakes it, as a setting does)
      case "paused": {
        const i18n = error instanceof AiError ? error.i18n : undefined;
        this.paused = { kind, message: error instanceof Error ? error.message : String(error), ...(i18n ? { i18n } : {}) };
        return "stop";
      }
      case "invalid_output":
      case "refused":
      case "unsupported":
        await store.aiSummaries.fail(row.threadId, kind, this.host.now());
        return "next";
      case "rate_limited":
      case "unavailable":
      case "timeout":
        return this.retry.failed(row.threadId, error);
    }
  }

  /** One request a thread at a time. Looks and takes the place with nothing awaited between, so two can't both pay. */
  private single(threadId: number, since: number | null, work: () => Promise<Run>, promote?: () => void): { running: Running; joined: boolean } {
    const already = this.inflight.get(threadId);
    if (already) return { running: already, joined: true };
    const running: Running = {
      since,
      ...(promote ? { promote } : {}),
      run: work().finally(() => {
        if (this.inflight.get(threadId) === running) this.inflight.delete(threadId);
      }),
    };
    this.inflight.set(threadId, running);
    return { running, joined: false };
  }

  /** Settings → Storage → Clear AI data: nothing in flight may bring back what was just cleared. */
  async clear(): Promise<void> {
    this.cleared.abort();
    this.cleared = new AbortController();
    this.generation.abort();
    this.generation = new AbortController();
    await this.host.store.aiSummaries.clear();
  }

  /** Assemble, reuse or ask, then write: the write re-checks everything the request took time over. */
  private async run(sources: SummarySources, row: AiSummaryRow | null, o: RunOptions): Promise<Run> {
    const { store } = this.host;
    // before anything it writes was read: a clear after this point makes the write refuse itself
    const clearGeneration = store.aiSummaries.clearGeneration();
    const off = { accountId: sources.accountId, controller: new AbortController() };
    this.runs.add(off);
    try {
      return await this.runFor(sources, row, { ...o, signal: AbortSignal.any([o.signal, off.controller.signal]) }, clearGeneration);
    } finally {
      this.runs.delete(off);
    }
  }

  private async runFor(sources: SummarySources, row: AiSummaryRow | null, o: RunOptions, clearGeneration: number): Promise<Run> {
    const { store } = this.host;
    const signal = AbortSignal.any([o.signal, this.cleared.signal]);
    const ai = o.ai ?? (await this.host.forTask({ foreground: o.foreground }));
    const identity = await (this.host.promptIdentity?.() ?? localIdentity(store));
    const { subject, thread, reader, labels, compact, lean, since } = await assemble(store, withIdentity(sources, identity), ai.contextTokens, o.since);
    // the shorter prompt is another prompt: a window that grows asks again (plan 202). Plan 279 (Codex review 5): which
    // messages were sent, by id, and where what's new starts: relabelled m1, m2, the same words from other messages
    // would reuse rows and a since naming messages that aren't there
    const contentHash = await sha256(JSON.stringify({ subject, thread, reader, compact, lean, ids: [...labels.values()], since }));
    const language = await this.readerLanguage();
    const base = { threadId: sources.threadId, stamp: sources.stamp, expectThrough: row?.throughMessageId ?? null, now: this.host.now(), clearGeneration };
    if (!o.again && reusable(row, { contentHash, language, ai })) {
      const outcome = await store.aiSummaries.finish({ ...base, reuse: true });
      if (outcome === "written") this.host.ready(sources.threadId);
      return { outcome, summary: outcome === "written" ? (viewOf(row!, sources) ?? undefined) : undefined };
    }
    // plan 211: the last look before anything leaves (the limiter may have held it)
    if (signal.aborted || !this.host.allowed(sources.accountId)) throw new AiError(L("errors.ai.cancelled"), "cancelled");
    const result = await ai.summarize({ subject, thread, reader, language, today: day(this.host.now()), outputTokens: summaryBudget(ai.contextTokens).outputTokens, compact, lean }, signal, o.priority);
    // the provider answered (plan 362), by hand too: one that ends an outage lets what waited go
    if (this.retry.answered(sources.threadId)) this.wake();
    // a late answer after a cancel, a clear, or the setting going off: nothing is written
    if (signal.aborted) throw new AiError(L("errors.ai.cancelled"), "cancelled");
    const items = result.items.flatMap((item) => {
      const messageId = labels.get(item.message);
      // plan 279's panel: its day and whether replying does it, as validated
      return messageId === undefined ? [] : [{ kind: item.kind, text: item.text, messageId, ...(item.due ? { due: item.due } : {}), ...(item.byReply === false ? { byReply: false } : {}) }];
    });
    // plan 279: kept whenever asked: where it starts orders the rows even when nothing changed (an empty text: the card
    // shows the whole summary alone), and what it read lets a later run tell newer mail from it
    const changed = since !== null ? { from: since, through: Math.max(...labels.values()), text: result.since ?? "" } : null;
    const bodyJson = JSON.stringify({ summary: result.summary, items, ...(changed ? { since: changed } : {}) });
    const outcome = await store.aiSummaries.finish({ ...base, now: this.host.now(), contentHash, promptVersion: SUMMARY_PROMPT_VERSION, language, model: ai.model, provider: ai.providerId, endpoint: ai.endpoint, bodyJson });
    if (outcome !== "written") {
      // a clear won the race: to the one who asked, that's a cancel, not a thread gone
      if (signal.aborted) throw new AiError(L("errors.ai.cancelled"), "cancelled");
      return { outcome };
    }
    this.host.ready(sources.threadId);
    return { outcome, summary: { threadId: sources.threadId, summary: result.summary, items, ...(changed ? { since: { from: changed.from, text: changed.text } } : {}), provider: ai.providerId, model: ai.model, generatedAt: base.now } };
  }

  /** What an open reader shows. Reading is never gated; spam and trash show nothing, and bring it back with Not spam. */
  async read(threadId: number): Promise<AiSummaryRead> {
    const row = await this.host.store.aiSummaries.get(threadId);
    if (!row) return { state: "none" };
    const sources = await this.host.store.aiSummaries.sources(threadId);
    // plan 211: an account with AI off shows none (kept until Clear AI data: turned back on, it's there again)
    if (!sources || summaryBlocked(sources) || !this.host.allowed(sources.accountId)) return { state: "none" };
    // plan 279's panel: the new mail's summary couldn't be made: said, with Try again, while that mail is unread
    if (row.state === "failed" && sources.messages.some((m) => !m.own && !m.read && !m.trash && !m.spam)) return { state: "failed" };
    if (!row.bodyJson) return { state: "none" };
    if (row.state !== "ready" || row.sourceStamp !== sources.stamp) return { state: "stale" };
    const summary = viewOf(row, sources);
    return summary ? { state: "ready", summary } : { state: "none" };
  }

  /**
   * §7: a summary by hand. Its limits are spam and trash, and the user's word on where it goes. Plan 242: `again` (Dev
   * mode's, checked by the handler) never takes what's stored, nor a run it joins, which may have.
   */
  async request(threadId: number, requestId: string, clientId: string, o: { again?: boolean; since?: number } = {}): Promise<AiSummarizeResult> {
    const { store } = this.host;
    const { signal, release } = this.host.begin(requestId, clientId);
    try {
      for (let tries = 0; ; tries++) {
        const sources = await store.aiSummaries.sources(threadId);
        if (!sources) throw new RpcError("NOT_FOUND", L("errors.threadGone"));
        if (summaryBlocked(sources) || !sources.messages.some((m) => !m.trash)) throw new RpcError("BAD_REQUEST", L("errors.ai.summaryBlocked"));
        if (!this.host.allowed(sources.accountId)) throw new RpcError("BAD_REQUEST", L("errors.ai.accountOff"));
        // the reader is already fetching what's open: it asks again when the text arrives
        const included = sources.messages.filter((m) => !m.trash);
        const newest = [...included].reverse().find((m) => !m.own) ?? included[included.length - 1]!;
        if (newest.bodyState === "none" && !newest.bodyUnavailable) return { status: "waitingBody" };

        // plan 279: where what's new starts, with what the reader saw unread in this showing (the dwell has read it since)
        const row = await store.aiSummaries.get(threadId);
        const since = sinceBoundary(sources.messages, { floor: await this.floor(), snapshot: o.since ?? null, stored: storedSince(row?.bodyJson ?? null) });
        // the worker is on this thread right now: its answer is this answer, when it's about the same new mail (Codex
        // review 3); otherwise it ends first, and this one asks with its own
        const running = this.inflight.get(threadId);
        if (running) {
          // plan 300: the worker's run of it may still be waiting its turn: it goes now, as this request (never for one
          // already cancelled: review #5)
          if (signal.aborted) throw new AiError(L("errors.ai.cancelled"), "cancelled");
          running.promote?.();
          const joined = await Promise.race([running.run.catch(() => null), aborted(signal)]);
          if (!o.again && running.since === since && joined?.outcome === "written" && joined.summary) return { status: "ready", summary: joined.summary };
          continue;
        }

        const ai = await this.host.forTask({ foreground: true });
        const { running: mine, joined } = this.single(threadId, since, () => this.run(sources, row, { foreground: true, signal, ai, again: o.again, since }));
        // another caller got there during the awaits above: same as finding it running at the top
        if (joined) {
          if (signal.aborted) throw new AiError(L("errors.ai.cancelled"), "cancelled");
          mine.promote?.();
          const settled = await Promise.race([mine.run.catch(() => null), aborted(signal)]);
          if (!o.again && mine.since === since && settled?.outcome === "written" && settled.summary) return { status: "ready", summary: settled.summary };
          continue;
        }
        const run = await mine.run.catch((error: unknown) => {
          // plan 362 (Codex code review 3): the worker skipped this thread while this request held it, so a passing failure
          // here is the queued row's too: it waits, and the one timer comes back for it
          if (isPassing(error)) this.retry.failed(threadId, error);
          throw error;
        });
        if (run.outcome === "written" && run.summary) return { status: "ready", summary: run.summary };
        if (run.outcome === "gone") throw new RpcError("NOT_FOUND", L("errors.threadGone"));
        if (run.outcome === "blocked") throw new RpcError("BAD_REQUEST", L("errors.ai.summaryBlocked"));
        // the conversation moved under the request: once more with what's there now, not forever
        if (tries >= 2) throw new AiError(L("errors.ai.summaryMoved"), "unavailable");
      }
    } catch (error) {
      throw toRpcError(error);
    } finally {
      release();
    }
  }

  /** Plan 279: a mark older than this, or from before summaries were on, says nothing about what's new (`consider`'s floor). */
  private async floor(): Promise<number> {
    return Math.max(this.host.now() - NEW_MAIL_MS, (await this.host.settings()).summaries.enabledAt ?? 0);
  }

  /** The setting, or while that follows the system, what the window said: the backend can't see the system's. */
  async readerLanguage(): Promise<LocaleId> {
    const { language } = await this.host.settings();
    if (isLocaleId(language)) return language;
    const ui = await this.host.store.settings.get<string | null>(UI_LOCALE_KEY, null);
    return isLocaleId(ui) ? ui : DEFAULT_LOCALE;
  }
}

/** The same text, prompt and language on the same execution target (revision 5: the endpoint counts as much as the model). */
function reusable(row: AiSummaryRow | null, now: { contentHash: string; language: string; ai: AiTasks }): boolean {
  return !!row?.bodyJson && row.contentHash === now.contentHash && row.promptVersion === SUMMARY_PROMPT_VERSION && row.language === now.language && row.model === now.ai.model && row.provider === now.ai.providerId && row.endpoint === now.ai.endpoint;
}

function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    const fail = () => reject(new AiError(L("errors.ai.cancelled"), "cancelled"));
    if (signal.aborted) fail();
    else signal.addEventListener("abort", fail, { once: true });
  });
}
