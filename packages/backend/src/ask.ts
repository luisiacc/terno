import { AiError, ASK_PROMPT_VERSION, askBudget, askHeaderChars, answerPrompt, fitAskPrompt, fitPlanEarlier, type AiTasks, type AskMaterial, type AskMoreOffer, type AskMoreRequest } from "@terno/ai";
import {
  ASK_QUESTION_MAX,
  ASK_SOURCES_MAX,
  ASK_TURN_QUERIES_MAX,
  ASK_TURNS_MAX,
  askReachOf,
  askOperandsMissing,
  askSpecifics,
  hasUnlinkedSentence,
  askStreamText,
  routeAskInput,
  languageName,
  questionLanguage,
  resolveCitations,
  validAskQueries,
  withoutStrayCitations,
  withoutWorking,
  type AiAskResult,
  type AiErrorKind,
  type AskCheck,
  type AskOlderOffer,
  type AskFind,
  type AskPlanQuery,
  type AskReach,
  type AskSourceRef,
  type AskSourceView,
  type AskTurn,
  type AskTurnStatus,
  type ResolvedSearch,
} from "@terno/core";
import { captureError } from "@terno/core/diag";
import { RpcError, type ParsedParamsOf } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import type { ProviderQuery } from "@terno/mail";
import { ASK_MAX_CHARS, ASK_MESSAGES_MAX, type AskConversationCopy, type AskSource } from "@terno/store";
import { linksIn } from "@terno/richtext/links";
import { toRpcError } from "./ai-service";
import type { BackendCore as Backend } from "./core";
import { readGeneral, readSettings } from "./settings";
import { destinationOf, scrubbed } from "./voice-learner";

/**
 * Plan 141: from a question to an answer. At most 2 planning calls and 1 answer a question, plus 1 answer after a click
 * on Search older mail. Plan 369: the answer may ask once for more (every match, or another search), so at most 3
 * planning calls and 2 answers. What it sends is the question, then the text of the matching mail; older mail goes only to the
 * user's own servers, and only on a click. Nothing here, and nothing this file logs, carries mail: only kinds and counts.
 */

const THREADS_PER_QUERY = 40;
/** plan 369: reading every match */
const ALL_THREADS_PER_QUERY = 400;
const EARLIER_TURNS = 3;
const EARLIER_ANSWER_CHARS = 1000;
/** plan 446: the earlier turns' sources a task may point at ("reply to her") */
const CITED_MAX = 12;
const OLDER_LIMIT = 50;
/** Deletes kept for Undo, in memory: a restart ends them, as it does a snackbar. */
const UNDO_KEPT = 5;
const STREAM_EVERY_MS = 30;

type AskParams = ParsedParamsOf<"ai.ask">;
type OlderParams = ParsedParamsOf<"ai.askOlder">;

/**
 * Plan 382 (Astra's review, 2): a space's Ask (the accounts it was asked in; null: every account). Only they're named to
 * the planner, searched, looked in for older mail and recalled as earlier turns.
 */
type AskScope = ReadonlySet<number> | null;
const scopeOf = (accounts: readonly number[] | undefined): AskScope => (accounts ? new Set(accounts) : null);
const inScope = (scope: AskScope, accountId: number): boolean => scope === null || scope.has(accountId);
/** a turn drew on nothing outside the scope (what it read, not only what it cited) */
const turnInScope = (scope: AskScope, t: Pick<AskTurn, "accountIds" | "sources">): boolean => scope === null || [...(t.accountIds ?? []), ...t.sources.map((s) => s.accountId)].every((id) => scope.has(id));

interface Asking {
  accounts: Set<number>;
  /** plan 382: the accounts outside its space, never searched (none: every account) */
  outside: number[];
  /** plan 211: the accounts named to the planner (not what the answer drew on, which `accounts` keeps for the history) */
  named: Set<number>;
  controller: AbortController;
  /** an account or conversation it depends on went: nothing it finishes is kept */
  dead: boolean;
  conversationId: number | null;
}

const dayFormats = new Map<string, Intl.DateTimeFormat | null>();

/** Plan 369 (Codex review): one formatter a zone, not one a message: 600 of them held the event loop ~28 ms. */
function dayFormat(timezone: string): Intl.DateTimeFormat | null {
  let format = dayFormats.get(timezone);
  if (format === undefined) {
    try {
      format = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
    } catch {
      format = null;
    }
    if (dayFormats.size >= 16) dayFormats.clear();
    dayFormats.set(timezone, format);
  }
  return format;
}

const dayIn = (ms: number, timezone: string): string => dayFormat(timezone)?.format(ms) ?? new Date(ms).toISOString().slice(0, 10);

/** Up to what a provider's search can use of a plan: only real values, as Ask's own validation left them. */
function providerQueryOf(plan: AskPlanQuery, search: ResolvedSearch): ProviderQuery {
  return {
    terms: search.query.terms.filter((t) => t.field === "text").map((t) => t.value),
    ...(search.query.anyOf.length ? { anyOf: search.query.anyOf.map((g) => g.map((t) => t.value)) } : {}),
    ...(plan.from ? { from: plan.from } : {}),
    ...(plan.to ? { to: plan.to } : {}),
    ...(plan.subject ? { subject: plan.subject } : {}),
    ...(search.query.after !== undefined ? { after: search.query.after } : {}),
    ...(search.query.before !== undefined ? { before: search.query.before } : {}),
    ...(search.query.hasAttachment ? { hasAttachment: true } : {}),
  };
}

/** Text as it comes, sent at most every ~30 ms; `flush` is synchronous, so nothing can overtake the final answer. */
function coalescer(send: (text: string) => void): { push(text: string): void; flush(): void } {
  let held = "";
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!held) return;
    const text = held;
    held = "";
    last = performance.now();
    send(text);
  };
  return {
    flush,
    push(text) {
      held += text;
      const wait = STREAM_EVERY_MS - (performance.now() - last);
      if (wait <= 0) flush();
      else timer ??= setTimeout(flush, wait);
    },
  };
}

/** Each message's words as the reader sees them, with a label to cite. */
/** A sender as the answer reads it. */
const fromOf = (m: { fromName: string; fromEmail: string }) => (m.fromName ? `${m.fromName} <${m.fromEmail}>` : m.fromEmail);

function materialOf(messages: readonly AskSource[], timezone: string): { material: AskMaterial[]; labels: Map<string, number> } {
  const labels = new Map<string, number>();
  const material = messages.map((m, i) => {
    const label = `m${i + 1}`;
    labels.set(label, i);
    return { label, from: fromOf(m), date: dayIn(m.date, timezone), subject: m.subject, own: m.own, text: m.text, ...(m.part ? { part: true } : {}) };
  });
  return { material, labels };
}

const refOf = (m: AskSource): AskSourceRef => ({ messageId: m.messageId, threadId: m.threadId, accountId: m.accountId, fromName: m.fromName, fromEmail: m.fromEmail, subject: m.subject, date: m.date });

/** What a turn's words may honestly come from: the text sent, and each message's own header. */
const authorized = (material: readonly AskMaterial[]): string[] => material.flatMap((m) => [m.text, m.from, m.subject, m.date]);

/** what follows a link at the end of a stretch of an email read in part (`GAP`, or the passage's end), where a cut may have left half of it */
const AT_CUT = /^[^\s…]*\s*(?:…|$)/;

/**
 * Plan 499: the web links in the mail an answer read that it may quote, as they stand there (`linksIn`, the composer's and
 * the reader's own reading). The answer's words are drawn as a link only where they spell one of these exactly, so one
 * the model made up, or that carries anything the mail's didn't, is words whatever it looks like. One that ends where a
 * passage was cut is looked for in the `whole` email (Codex review: half an address is another address).
 */
async function quotedLinks(answer: string, material: readonly AskMaterial[], whole: (m: AskMaterial) => Promise<string | null>): Promise<string[]> {
  if (!/https?:|www\./i.test(answer)) return [];
  const found = new Set<string>();
  for (const m of material) {
    let full: Set<string> | null = null;
    for (const { href, end } of linksIn(m.text)) {
      if (found.has(href) || !/^https?:/i.test(href) || !answer.includes(href.replace(/^https?:\/\//i, ""))) continue;
      if (m.part && AT_CUT.test(m.text.slice(end, end + 50))) {
        full ??= new Set(linksIn((await whole(m)) ?? "").map((l) => l.href));
        if (!full.has(href)) continue;
      }
      found.add(href);
    }
  }
  return [...found];
}

/** What a reading is: the threads in rank order, the searches that found them, and whether a search stopped at its limit. */
interface Reading {
  threadIds: number[];
  searches: ResolvedSearch[];
  queries: AskPlanQuery[];
  capped: boolean;
  reach: AskReach;
  /** plan 453: what the answer is, so the right part of each email is read; null: the search's words and shapes decide */
  find?: AskFind | null;
}

/** What an answer has shown so far, and the sources its numbers point at. */
interface Streamed {
  text: string;
  sources: AskSourceRef[];
}

/** Plan 369: what the answer asked for, as a second reading; null: nothing more to read. */
type MoreReading = (request: AskMoreRequest, now: Reading) => Promise<Reading | null>;

export class AskService {
  private readonly asking = new Set<Asking>();
  private readonly undo = new Map<number, AskConversationCopy>();

  constructor(private readonly b: Backend) {}

  private underWay(accounts: Iterable<number>, conversationId: number | null): Asking {
    const entry: Asking = { accounts: new Set(accounts), outside: [], named: new Set(), controller: new AbortController(), dead: false, conversationId };
    this.asking.add(entry);
    return entry;
  }

  /** Where the answer goes: checked again before anything is sent, so a provider changed meanwhile gets nothing (revision 2). */
  async target(): Promise<{ ai: AiTasks; planner: AiTasks; destination: string }> {
    const ai = await this.b.aiService.forTask("ask", { foreground: true });
    const planner = await this.b.aiService.forTask("askPlan", { foreground: true });
    const destination = destinationOf(ai);
    // i18n-ignore: our own bug if it happens: planning and answering are one destination
    if (destinationOf(planner) !== destination) throw new AiError("Planning and answering must go to one place", "blocked");
    return { ai, planner, destination };
  }

  /** Before each dispatch: Settings may have moved since the last one. */
  private async stillThere(destination: string, signal: AbortSignal): Promise<void> {
    if (signal.aborted) throw new AiError(L("errors.ai.cancelled"), "cancelled");
    const now = await this.b.aiService.forTask("ask", { foreground: true });
    if (destinationOf(now) !== destination) throw new AiError(L("errors.ai.cancelled"), "cancelled");
  }

  /**
   * The local search: up to 40 threads a query (400 reading every match), merged by reciprocal rank with a small lift
   * for what's recent. `capped`: a search stopped at its limit or couldn't answer in full, so more may match than these.
   */
  private async search(searches: readonly ResolvedSearch[], entry: Asking, reach: AskReach = "best"): Promise<{ ids: number[]; capped: boolean }> {
    const score = new Map<number, number>();
    const now = this.b.now();
    let capped = false;
    // plan 211: an account the AI may not read is never searched, whatever the plan named; plan 382: nor one outside the space
    const off = [...this.b.gate.aiOff, ...entry.outside];
    for (const plain of searches) {
      const search = off.length ? { ...plain, excludeAccountIds: [...new Set([...plain.excludeAccountIds, ...off])] } : plain;
      const page = await this.b.store.threads.search({ search, limit: reach === "all" ? ALL_THREADS_PER_QUERY : THREADS_PER_QUERY });
      capped ||= page.nextCursor !== null || !page.complete;
      page.items.forEach((t, rank) => {
        // from here on it depends on that account: before anything of its mail is read or sent
        entry.accounts.add(t.accountId);
        const ageDays = Math.max(0, now - t.lastDate) / 86_400_000;
        score.set(t.id, (score.get(t.id) ?? 0) + 1 / (60 + rank) + 0.002 * Math.exp(-ageDays / 365));
      });
    }
    return { ids: [...score.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]).map(([id]) => id), capped };
  }

  async ask(p: AskParams, clientId: string): Promise<AiAskResult> {
    const { store } = this.b;
    const { signal: asked, release } = this.b.aiService.begin(p.requestId, clientId);
    // before anything it writes was read: a clear after this point makes the write refuse itself
    const clearGeneration = store.ask.history.clearGeneration();
    const question = p.question.trim().slice(0, ASK_QUESTION_MAX);
    const entry = this.underWay([], p.conversationId ?? null);
    const signal = AbortSignal.any([asked, entry.controller.signal]);
    const scope = scopeOf(p.accounts);
    try {
      const all = await store.accounts.list();
      entry.outside = all.filter((a) => !inScope(scope, a.id)).map((a) => a.id);
      const settings = await readSettings(store);
      if (!settings.ask.enabled) throw new AiError(L("errors.ai.askOff"), "not_configured");
      const { ai, planner, destination } = await this.target();
      let earlier: { question: string; answer: string }[] = [];
      let before: string[] = [];
      // plan 446: what earlier turns cited, by the ids a task's planner sees (headers only): "reply to her" names one
      const cited = new Map<string, AskSourceRef>();
      if (p.conversationId !== undefined) {
        const count = await store.ask.history.turnCount(p.conversationId);
        if (count === null) throw new RpcError("NOT_FOUND", L("errors.ai.askGone"));
        if (count >= ASK_TURNS_MAX) throw new RpcError("BAD_REQUEST", L("errors.ai.askTooLong"));
        for (const id of await store.ask.history.accountsOf(p.conversationId)) entry.accounts.add(id);
        const turns = await store.ask.history.turns(p.conversationId);
        const allowed = this.allowedTurns(turns, scope).slice(-EARLIER_TURNS);
        earlier = allowed.map((t) => ({ question: t.question, answer: (t.answer ?? "").slice(0, EARLIER_ANSWER_CHARS) }));
        before = turns.map((t) => t.question);
        for (const s of allowed.flatMap((t) => t.sources).slice(-CITED_MAX)) if (![...cited.values()].some((c) => c.messageId === s.messageId)) cited.set(`c${cited.size + 1}`, s);
      }
      // plan 446 §1: where planning starts, decided here with no network; a client that can't show tasks never gets one
      const route = routeAskInput(question, { tasks: p.tasks === true, followUp: p.conversationId !== undefined });
      const now = this.b.now();
      const today = dayIn(now, p.timezone);
      // plan 211: only the accounts the AI may read, by name and address; each one's switch going off stops the plan; plan
      // 382: only the space's
      const named = all.filter((a) => this.b.gate.ai(a.id) && inScope(scope, a.id));
      for (const a of named) entry.named.add(a.id);
      const planInput = {
        question,
        today,
        timezone: p.timezone,
        accounts: named.map((a) => ({ name: a.displayName, address: a.email })),
        categories: (await store.categories.list()).map((c) => c.name),
        ...(earlier.length ? { earlier: fitPlanEarlier(earlier, planner.contextTokens) } : {}),
      };
      await this.stillThere(destination, signal);
      // plan 446: a task says what it's doing itself, step by step
      if (route !== "task") this.b.server.emitTo(clientId, "aiAsk", { requestId: p.requestId, phase: "searching" });
      let queries: AskPlanQuery[] = [];
      // plan 369 (Codex review): how much it read goes with every turn kept, found or not, stopped or failed
      let reach: AskReach = "best";
      const stream: Streamed = { text: "", sources: [] };
      const write = (status: AskTurnStatus, body: { answer: string | null; sources: readonly AskSourceRef[]; checks: AskCheck }) =>
        this.keep({ conversationId: p.conversationId ?? null, question, status, queries, reach, ai, clearGeneration, entry, ...body });
      try {
        // plan 446 §1: a task's exits are decided once; a question exit is planned again with today's prompt, as a question
        const task = () => this.b.tasks.run({ requestId: p.requestId, clientId, sentence: question, timezone: p.timezone, today, scope, signal, conversationId: p.conversationId ?? null, earlier, cited });
        let asQuestion = false;
        if (route === "task") {
          const r = await task();
          if (r.status !== "question") return r;
          asQuestion = true;
        }
        let plan = await planner.planAsk(route === "threeWay" && !asQuestion ? { ...planInput, threeWay: true } : planInput, signal);
        if (plan.kind === "task") {
          const r = await task();
          if (r.status !== "question") return r;
          await this.stillThere(destination, signal);
          plan = await planner.planAsk(planInput, signal);
          asQuestion = true;
        }
        // plan 143: nothing ran and nothing's kept: the sentence's own planning and preview take it from here (one hop: a
        // task that said "question" is answered as one, whatever the planner says now)
        if (plan.kind === "command" && !asQuestion) return { status: "command" };
        let valid = validAskQueries(plan.queries, now);
        queries = valid.map((v) => v.plan);
        // plan 369: how much of what matches to read, as the planner judged the question
        reach = askReachOf(plan.reach);
        let find: AskFind | null = plan.find;
        if (!valid.length) {
          const turn = await write("failed", { answer: null, sources: [], checks: { unlinked: false, unsupported: [] } });
          return { status: "failed", turn, error: { kind: "invalid_output", message: L("errors.ai.askNoPlan").message, i18n: { key: "errors.ai.askNoPlan" } }, older: await this.offer(valid.map((v) => v.plan), now, scope) };
        }
        let found = await this.search(valid.map((v) => v.search), entry, reach);
        if (!found.ids.length) {
          // one more plan, told it found nothing: at most two before an answer
          await this.stillThere(destination, signal);
          const widened = await planner.planAsk({ ...planInput, foundNothing: queries }, signal);
          const wider = validAskQueries(widened.queries, now);
          // plan 453: what the answer is doesn't change with the search; a widened plan's own word goes first
          find = widened.find ?? find;
          if (wider.length) {
            valid = wider;
            queries = wider.map((v) => v.plan);
            found = await this.search(valid.map((v) => v.search), entry, reach);
          }
        }
        if (!found.ids.length) {
          const turn = await write("not_found", { answer: null, sources: [], checks: { unlinked: false, unsupported: [] } });
          return { status: "done", turn, incomplete: false, older: await this.offer(queries, now, scope) };
        }
        // plan 369: the answer may ask once for every match, or for another search with words it suggests
        const more: MoreReading = async (request, reading) => {
          if (request.kind === "all") {
            if (reading.reach === "all") return null;
            const every = await this.search(reading.searches, entry, "all");
            return { ...reading, threadIds: every.ids, capped: every.capped, reach: "all" };
          }
          // revision 9: the words are data; the question stays the question, and a command back is no search
          await this.stillThere(destination, signal);
          const again = await planner.planAsk({ ...planInput, lookFor: { hint: request.hint, tried: reading.queries } }, signal);
          if (again.kind === "command") return null;
          const next = validAskQueries(again.queries, now);
          // plan 453 (Codex review): words that say better where the fact is, or a plan that now reads every match, read
          // what was found again, at that depth, when the new search finds nothing of its own
          const nextFind = again.find ?? reading.find ?? null;
          const nextReach: AskReach = reading.reach === "all" || askReachOf(again.reach) === "all" ? "all" : "best";
          const promoted = nextReach === "all" && reading.reach !== "all";
          const hit = next.length ? await this.search(next.map((v) => v.search), entry, nextReach) : { ids: [], capped: false };
          // Codex review: promoted to every match, the first searches are read to the same depth, not left at their best few
          const before = promoted ? await this.search(reading.searches, entry, "all") : { ids: reading.threadIds, capped: reading.capped };
          if (!hit.ids.length) {
            if (!promoted && JSON.stringify(nextFind) === JSON.stringify(reading.find ?? null)) return null;
            return { ...reading, threadIds: before.ids, capped: before.capped, reach: nextReach, find: nextFind };
          }
          // what the new search found leads; what the first found stays in reach
          return { threadIds: [...new Set([...hit.ids, ...before.ids])], searches: [...next.map((v) => v.search), ...reading.searches], queries: [...next.map((v) => v.plan), ...reading.queries], capped: hit.capped || before.capped, reach: nextReach, find: nextFind };
        };
        const reading: Reading = { threadIds: found.ids, searches: valid.map((v) => v.search), queries, capped: found.capped, reach, find };
        return await this.answer({ p, clientId, signal, ai, destination, entry, reading, first: [], earlier, before, today, question, clearGeneration, stream, older: () => this.offer(queries, now, scope), more, onReading: (r) => ((queries = r.queries), (reach = r.reach)) });
      } catch (error) {
        return await this.failed(error, { signal, entry, stream, write, ai, queries, now, scope });
      }
    } catch (error) {
      if (!(error instanceof RpcError || error instanceof AiError)) captureError(scrubbed(error), { code: "ai.failed" });
      throw toRpcError(error instanceof RpcError || error instanceof AiError ? error : new AiError(L("errors.ai.askFailed"), "unavailable"));
    } finally {
      this.asking.delete(entry);
      release();
    }
  }

  /** A stop keeps what's written so far, as `stopped`; one with nothing yet writes nothing. A failure is kept, with its kind. */
  private async failed(error: unknown, o: { signal: AbortSignal; entry: Asking; stream: Streamed; write: (status: AskTurnStatus, body: { answer: string | null; sources: readonly AskSourceRef[]; checks: AskCheck }) => Promise<AskTurn | null>; ai: AiTasks; queries: AskPlanQuery[]; now: number; scope: AskScope }): Promise<AiAskResult> {
    const clean: AiError | RpcError = error instanceof RpcError || error instanceof AiError ? error : (captureError(scrubbed(error), { code: "ai.failed" }), new AiError(L("errors.ai.askFailed"), "unavailable"));
    if (o.signal.aborted || (clean instanceof AiError && clean.kind === "cancelled")) {
      if (o.stream.text && !o.entry.dead) {
        // Codex review (plan 369): what was shown keeps what its numbers point at
        const turn = await o.write("stopped", { answer: o.stream.text, sources: o.stream.sources, checks: { unlinked: true, unsupported: [] } });
        if (turn) return { status: "done", turn, incomplete: false, older: await this.offer(o.queries, o.now, o.scope) };
      }
      throw new AiError(L("errors.ai.cancelled"), "cancelled");
    }
    if (clean instanceof RpcError) throw clean;
    const turn = o.entry.dead ? null : await o.write("failed", { answer: o.stream.text || null, sources: o.stream.sources, checks: { unlinked: false, unsupported: [] } });
    return { status: "failed", turn, error: { kind: clean.kind as AiErrorKind, message: clean.message, ...(clean.i18n ? { i18n: clean.i18n } : {}) }, older: { kind: "none" } };
  }

  /**
   * What the answer is written in, named outright: this question's language; when it doesn't say ("Isabella?"), the
   * newest question before it in the conversation that does, however far back (`before`, oldest first); else the app's.
   * Read here, with no model: a model told only "the question's language" answers an English question in Spanish when
   * the mail is Spanish.
   */
  private async answerLanguage(question: string, before: readonly string[]): Promise<string> {
    const asked = [question, ...[...before].reverse()].map(questionLanguage).find(Boolean);
    const code = asked || (await this.b.summaries.readerLanguage());
    return languageName(code) ?? code;
  }

  /** From passages to a checked, kept answer; once, from a second reading when the answer asks for more (plan 369). */
  private async answer(o: {
    p: { requestId: string; conversationId?: number; timezone: string };
    clientId: string;
    signal: AbortSignal;
    ai: AiTasks;
    destination: string;
    entry: Asking;
    reading: Reading;
    first: readonly number[];
    earlier: readonly { question: string; answer: string }[];
    /** every question before this one in its conversation, oldest first */
    before: readonly string[];
    today: string;
    question: string;
    clearGeneration: number;
    /** what's shown so far, and what its numbers point at: a stop keeps both */
    stream: Streamed;
    older: () => Promise<AskOlderOffer>;
    /** this answer is a new one on the turn a question already has: a follow-up can't take the place */
    conversationIdOverride?: number;
    /** what the answer may ask for; none: it answers (a second round, or Search older mail) */
    more?: MoreReading;
    /** the second reading, for what's kept and for Search older mail: its searches and how much it read */
    onReading?: (reading: Reading) => void;
    /** a second round: the page says what it reads */
    round?: number;
  }): Promise<AiAskResult> {
    const { store } = this.b;
    const { ai, signal, question, today, earlier, reading } = o;
    const all = reading.reach === "all";
    const language = await this.answerLanguage(question, o.before);
    const found = { count: reading.threadIds.length, capped: reading.capped };
    const fixedChars = answerPrompt({ question, language, today, material: [], earlier, found }).length;
    const budget = askBudget(ai.contextTokens, fixedChars, reading.reach, ai.providerId);
    // a long reading says so while it reads: every match, or the second round
    const onReading = all || o.round ? (count: number) => this.b.server.emitTo(o.clientId, "aiAsk", { requestId: o.p.requestId, reading: count }) : undefined;
    const passages = await store.ask.passages({ threadIds: reading.threadIds, queries: reading.searches, first: o.first, maxMessages: all ? budget.maxMessages : Math.min(ASK_MESSAGES_MAX, budget.maxMessages), maxChars: all ? budget.passageChars : Math.min(ASK_MAX_CHARS, budget.passageChars), reach: reading.reach, headerChars: (m) => askHeaderChars({ from: fromOf(m), subject: m.subject, own: m.own }), find: reading.find ?? null, signal, ...(onReading ? { onReading } : {}) });
    if (signal.aborted) throw new AiError(L("errors.ai.cancelled"), "cancelled");
    for (const m of passages.messages) o.entry.accounts.add(m.accountId);
    // plan 211: an account whose AI went off since the search: nothing of it leaves
    if (passages.messages.some((m) => !this.b.gate.ai(m.accountId))) throw new AiError(L("errors.ai.cancelled"), "cancelled");
    const drafted = materialOf(passages.messages, o.p.timezone);
    // plan 369 revision 1: a search that stopped at its limit, or matches not read, mean more match
    const read = passages.omitted === true || reading.capped;
    // revision 10: what may be asked for, once: every match when this wasn't, another search always
    const offer: AskMoreOffer | undefined = o.more ? { all: !all && read, search: true } : undefined;
    const fitted = fitAskPrompt({ question, language, today, material: drafted.material, earlier, moreMatch: read, found, ...(offer ? { offer } : {}) }, budget.promptChars);
    if (!fitted) throw new AiError(L("errors.ai.askTooSmall"), "unsupported");
    const { material } = fitted;
    const moreMatch = read || fitted.material.length < drafted.material.length;
    const labels = new Map(material.map((m, i) => [m.label, i]));
    const conversationId = o.conversationIdOverride ?? o.p.conversationId ?? null;
    const empty = { unlinked: false, unsupported: [] };
    if (!material.length) {
      const turn = await this.keep({ conversationId, question, status: "not_found", answer: null, sources: [], checks: empty, queries: reading.queries, reach: reading.reach, ai, clearGeneration: o.clearGeneration, entry: o.entry });
      return { status: "done", turn, incomplete: passages.incomplete, older: await o.older() };
    }
    await this.stillThere(o.destination, signal);
    const emit = coalescer((text) => this.b.server.emitTo(o.clientId, "aiAsk", { requestId: o.p.requestId, text }));
    let raw = "";
    let sent = "";
    const result = await ai.answerFromMail(
      { question, language, today, material, found, moreMatch, ...(offer ? { offer } : {}), ...(fitted.earlier.length ? { earlier: fitted.earlier } : {}) },
      {
        signal,
        maxTokens: budget.outputTokens,
        effort: "low",
        onDelta: (delta) => {
          // a late answer after a stop isn't what was stopped at
          if (signal.aborted) return;
          raw += delta;
          // a citation still arriving waits for its end
          // Codex review (plan 369): capped as the kept answer is, so a number never shows and then goes
          const shown = askStreamText(raw, labels, ASK_SOURCES_MAX);
          o.stream.text = shown.text;
          o.stream.sources = shown.cited.map((i) => refOf(passages.messages[i]!));
          if (shown.text.length > sent.length) {
            emit.push(shown.text.slice(sent.length));
            sent = shown.text;
          }
        },
      },
    );
    emit.flush();
    if (signal.aborted) throw new AiError(L("errors.ai.cancelled"), "cancelled");
    // only what was offered: the filter takes nothing else as a request (Codex review)
    if (result.more && o.more && offer && (result.more.kind === "all" ? offer.all : offer.search) && !raw.trim()) {
      // nothing was shown: the second reading is the answer, and it asks for nothing more
      await this.stillThere(o.destination, signal);
      const next = await o.more(result.more, reading);
      if (signal.aborted) throw new AiError(L("errors.ai.cancelled"), "cancelled");
      if (next) o.onReading?.(next);
      const { more: _more, ...rest } = o;
      return this.answer({ ...rest, reading: next ?? reading, round: 1 });
    }
    const cited = resolveCitations(result.text, labels, ASK_SOURCES_MAX);
    // plan 369: ids counted aloud aren't kept; what streamed is replaced by the turn
    const resolved = { ...cited, text: withoutWorking(cited.text) };
    const answered = result.status === "not_found" ? "not_found" : result.status === "partial" || result.stop === "length" ? "partial" : "answered";
    // plan 369 revision 7: an amount that names its message is looked for there
    const bySource = new Map(material.map((m) => [m.label, [m.text, m.from, m.subject, m.date].join("\n")]));
    // a bracketed number the model wrote past its sources links nothing (Codex review)
    const checks: AskCheck = { unlinked: answered !== "not_found" && (resolved.dropped > 0 || hasUnlinkedSentence(withoutStrayCitations(resolved.text, resolved.cited.length))), unsupported: answered === "not_found" ? [] : [...askSpecifics(resolved.text, [...authorized(material), String(reading.threadIds.length), ...result.calculations.map((c) => c.result)], resolved.cited.length), ...askOperandsMissing(result.calculations.flatMap((c) => c.operands), authorized(material), bySource)] };
    const links = answered === "not_found" ? [] : await quotedLinks(resolved.text, material, async (m) => {
      const { messageId, threadId } = passages.messages[labels.get(m.label)!]!;
      return (await store.threads.get(threadId))?.messages.find((x) => x.id === messageId)?.bodyText ?? null;
    });
    if (links.length) checks.links = links;
    // a count's and a sum's messages are its sources, cited in words or not
    const counted = result.calculations.flatMap((c) => c.labels).flatMap((label) => labels.get(label) ?? []);
    const sources = answered === "not_found" ? [] : [...new Set([...resolved.cited, ...counted])].map((i) => refOf(passages.messages[i]!));
    // with no sources, a citation left in the words points at nothing
    const words = answered === "not_found" ? resolved.text.replace(/\s*\[\d+\]/g, "") : resolved.text;
    const turn = await this.keep({ conversationId, question, status: answered, answer: words || null, sources, checks, queries: reading.queries, reach: reading.reach, ai, clearGeneration: o.clearGeneration, entry: o.entry });
    return { status: "done", turn, incomplete: passages.incomplete, older: await o.older() };
  }

  /** Written only while nothing it depends on went: null when it was deleted, cleared or its account removed. */
  private async keep(o: { conversationId: number | null; question: string; status: AskTurnStatus; answer: string | null; sources: readonly AskSourceRef[]; checks: AskCheck; queries: AskPlanQuery[]; reach?: AskReach; ai: AiTasks; clearGeneration: number; entry: Asking }): Promise<AskTurn | null> {
    if (o.entry.dead) return null;
    const { store } = this.b;
    const now = this.b.now();
    const written = await store.ask.history.add({ conversationId: o.conversationId, kind: "question", question: o.question, answer: o.answer, status: o.status, sources: o.sources, queries: o.queries, checks: o.checks, accountIds: [...o.entry.accounts], model: o.ai.model, provider: o.ai.providerId, promptVersion: ASK_PROMPT_VERSION, ...(o.reach ? { reach: o.reach } : {}), now, clearGeneration: o.clearGeneration });
    if (!written) return null;
    o.entry.conversationId = written.conversationId;
    return (await store.ask.history.turns(written.conversationId)).find((t) => t.id === written.turnId) ?? null;
  }

  /**
   * Whether older mail is worth offering (revision 8). There's no "all" window: an account's coverage is what its window
   * reached once its first sync is done. A pending backfill says it's still downloading; an empty result never counts.
   */
  private async offer(queries: readonly AskPlanQuery[], now: number, scope: AskScope = null): Promise<AskOlderOffer> {
    const { store } = this.b;
    // plan 382: a space's older mail is its accounts'
    const accounts = (await store.accounts.list()).filter((a) => inScope(scope, a.id));
    if (!accounts.length) return { kind: "none" };
    if (accounts.some((a) => (a.backfillSince ?? null) !== null)) return { kind: "downloading" };
    const general = (await readGeneral(store)).syncWindowDays;
    const covered = accounts.map((a) => (a.syncState.lastSyncAt === null ? now : now - (a.syncWindowDays ?? general) * 86_400_000));
    const since = Math.min(...covered);
    const valid = validAskQueries([...queries], now, ASK_TURN_QUERIES_MAX);
    const after = valid.length && valid.every((v) => v.search.query.after !== undefined) ? Math.min(...valid.map((v) => v.search.query.after!)) : null;
    // the question only asks about a time this Mac already holds in full
    if (after !== null && covered.every((start) => after >= start)) return { kind: "none" };
    if (!this.b.connectivity.online) return { kind: "offline", since };
    return { kind: "offer", since };
  }

  /** Plan 141 §3: on a click, the user's own servers look further back; what they find is kept as normal mail. */
  async older(p: OlderParams, clientId: string): Promise<AiAskResult> {
    const { store } = this.b;
    const { signal: asked, release } = this.b.aiService.begin(p.requestId, clientId);
    const clearGeneration = store.ask.history.clearGeneration();
    const entry = this.underWay(await store.ask.history.accountsOf(p.conversationId), p.conversationId);
    const signal = AbortSignal.any([asked, entry.controller.signal]);
    const stream: Streamed = { text: "", sources: [] };
    let reach: AskReach = "best";
    const scope = scopeOf(p.accounts);
    try {
      entry.outside = (await store.accounts.list()).filter((a) => !inScope(scope, a.id)).map((a) => a.id);
      const turns = await store.ask.history.turns(p.conversationId);
      const turn = turns.find((t) => t.id === p.turnId);
      if (!turn) throw new RpcError("NOT_FOUND", L("errors.ai.askGone"));
      if (turns.length >= ASK_TURNS_MAX) throw new RpcError("BAD_REQUEST", L("errors.ai.askTooLong"));
      const settings = await readSettings(store);
      if (!settings.ask.enabled) throw new AiError(L("errors.ai.askOff"), "not_configured");
      // Codex review (plan 369): a turn's searches may hold words from its mail (a second round's hint): one whose account's
      // AI went off since never sends them to another server
      if (!this.allowedTurns([turn]).length) throw new AiError(L("errors.ai.askAccountOff"), "not_configured");
      // plan 382: in a space, a turn that drew on mail outside it is never searched again from there
      if (!this.allowedTurns([turn], scope).length) throw new AiError(L("errors.ai.askOutsideSpace"), "not_configured");
      const { ai, destination } = await this.target();
      const now = this.b.now();
      // both rounds' searches, each as it was checked
      const valid = validAskQueries(turn.queries, now, ASK_TURN_QUERIES_MAX);
      if (!valid.length) throw new AiError(L("errors.ai.askNoPlan"), "invalid_output");
      const progress = (done: number, total: number) => this.b.server.emitTo(clientId, "aiAsk", { requestId: p.requestId, older: { done, total } });
      const fetched = await this.fetchOlder(valid.map((v) => providerQueryOf(v.plan, v.search)), entry, signal, progress);
      if (signal.aborted) throw new AiError(L("errors.ai.cancelled"), "cancelled");
      // plan 369 revision 8: as much as the turn read, and what the servers just fetched first
      reach = askReachOf(turn.reach);
      const local = await this.search(valid.map((v) => v.search), entry, reach);
      const threadIds = local.ids;
      const earlier = this.allowedTurns(turns, scope).slice(-EARLIER_TURNS).filter((t) => t.id !== turn.id).map((t) => ({ question: t.question, answer: (t.answer ?? "").slice(0, EARLIER_ANSWER_CHARS) }));
      // the questions asked before this one: its language may be theirs, however far back
      const before = turns.slice(0, turns.indexOf(turn)).map((t) => t.question);
      if (!threadIds.length && !fetched.ids.length) {
        const kept = await this.keep({ conversationId: p.conversationId, question: turn.question, status: "not_found", answer: null, sources: [], checks: { unlinked: false, unsupported: [] }, queries: turn.queries, reach, ai, clearGeneration, entry });
        return { status: "done", turn: kept, incomplete: false, older: { kind: "none" }, olderFound: 0, olderPartial: fetched.partial };
      }
      // Codex review: a server that stopped short, failed, or found more than was fetched means more match than were read
      const reading: Reading = { threadIds, searches: valid.map((v) => v.search), queries: turn.queries, capped: local.capped || fetched.partial || fetched.more, reach };
      const answer = await this.answer({ p: { requestId: p.requestId, conversationId: p.conversationId, timezone: p.timezone }, clientId, signal, ai, destination, entry, reading, first: fetched.ids, earlier, before, today: dayIn(now, p.timezone), question: turn.question, clearGeneration, stream, older: async () => ({ kind: "none" }) });
      return answer.status === "done" ? { ...answer, olderFound: fetched.ids.length, olderPartial: fetched.partial } : answer;
    } catch (error) {
      if (signal.aborted || (error instanceof AiError && error.kind === "cancelled")) {
        if (stream.text && !entry.dead) {
          const ai = await this.b.aiService.forTask("ask", { foreground: true }).catch(() => null);
          const turn = ai && (await this.keep({ conversationId: p.conversationId, question: (await store.ask.history.turns(p.conversationId)).find((t) => t.id === p.turnId)?.question ?? "", status: "stopped", answer: stream.text, sources: stream.sources, checks: { unlinked: true, unsupported: [] }, queries: [], reach, ai, clearGeneration, entry }));
          if (turn) return { status: "done", turn, incomplete: false, older: { kind: "none" } };
        }
        throw toRpcError(new AiError(L("errors.ai.cancelled"), "cancelled"));
      }
      if (!(error instanceof RpcError || error instanceof AiError)) captureError(scrubbed(error), { code: "ai.failed" });
      throw toRpcError(error instanceof RpcError || error instanceof AiError ? error : new AiError(L("errors.ai.askFailed"), "unavailable"));
    } finally {
      this.asking.delete(entry);
      release();
    }
  }

  /** Each account in its own slot, one at a time; the newest 50 across them; `partial` when a server's search stopped short. */
  private async fetchOlder(queries: ProviderQuery[], entry: Asking, signal: AbortSignal, progress: (done: number, total: number) => void): Promise<{ ids: number[]; partial: boolean; more: boolean }> {
    const { store } = this.b;
    const accounts = await store.accounts.list();
    const general = (await readGeneral(store)).syncWindowDays;
    const now = this.b.now();
    let partial = false;
    const found: { accountId: number; hit: import("@terno/mail").ProviderHit }[] = [];
    for (const account of accounts) {
      if (signal.aborted) break;
      // plan 211: what it would find there could never be read; plan 382: a space looks only in its accounts
      if (!this.b.gate.ai(account.id) || entry.outside.includes(account.id)) continue;
      const before = now - (account.syncWindowDays ?? general) * 86_400_000;
      // nothing older than this account's window can match what the plan's dates allow
      if (queries.every((q) => q.after !== undefined && q.after >= before)) continue;
      try {
        const r = await this.b.runForAccount(account.id, (provider) => provider.search?.({ queries, before, limit: OLDER_LIMIT, signal }) ?? Promise.resolve({ hits: [], partial: false }));
        partial ||= r.partial;
        for (const hit of r.hits) found.push({ accountId: account.id, hit });
      } catch (error) {
        if (signal.aborted) throw new AiError(L("errors.ai.cancelled"), "cancelled");
        // one server's failure doesn't lose what the others have: it's said, as what wasn't searched
        partial = true;
        this.b.log("info", "ask: a server's search failed", { error: error instanceof Error ? error.name : "error" });
      }
    }
    const newest = found.sort((a, b) => b.hit.date - a.hit.date).slice(0, OLDER_LIMIT);
    // a server's own limit reached, or the newest 50 of more across them: more match than are fetched
    const more = found.length > newest.length || found.length >= OLDER_LIMIT;
    progress(0, newest.length);
    const ids: number[] = [];
    let done = 0;
    for (const account of accounts) {
      const hits = newest.filter((h) => h.accountId === account.id).map((h) => h.hit);
      if (!hits.length) continue;
      entry.accounts.add(account.id);
      if (signal.aborted) break;
      try {
        await this.b.fetchHitsForAccount(account.id, hits, signal, (inserted) => {
          ids.push(...inserted);
          done += inserted.length;
          progress(Math.min(done, newest.length), newest.length);
        });
      } catch (error) {
        if (signal.aborted) throw new AiError(L("errors.ai.cancelled"), "cancelled");
        partial = true;
        this.b.log("info", "ask: a server's mail couldn't be fetched", { error: error instanceof Error ? error.name : "error" });
      }
    }
    return { ids: [...new Set(ids)], partial, more };
  }

  // ─── §5: Previous AI questions ───────────────────────────────────────────

  /** Plan 382 (Astra's review, 2): in a space (`accounts`), only the conversations that drew on nothing outside it. */
  async history(accounts?: readonly number[]) {
    const list = await this.b.store.ask.history.list();
    const scope = scopeOf(accounts);
    if (scope === null) return list;
    const kept = [];
    for (const c of list) if ((await this.b.store.ask.history.accountsOf(c.id)).every((id) => scope.has(id))) kept.push(c);
    return kept;
  }

  /** A saved conversation: no request. Each source is looked up as it's shown, since the mail may have gone or moved. */
  async conversation(conversationId: number): Promise<{ turns: AskTurn[]; sources: Record<number, AskSourceView>; older: AskOlderOffer } | null> {
    const { store } = this.b;
    const count = await store.ask.history.turnCount(conversationId);
    if (count === null) return null;
    const turns = await store.ask.history.turns(conversationId);
    const last = turns.at(-1);
    return { turns, sources: await this.sourceViews(turns.flatMap((t) => t.sources.map((s) => s.messageId))), older: last && last.queries.length ? await this.offer(last.queries, this.b.now()) : { kind: "none" } };
  }

  async sourceViews(ids: readonly number[]): Promise<Record<number, AskSourceView>> {
    const states = await this.b.store.ask.sourceStates(ids);
    return Object.fromEntries(ids.map((id) => [id, states.get(id) ?? { state: "gone" as const }]));
  }

  async remove(conversationId: number): Promise<void> {
    for (const entry of this.asking) {
      if (entry.conversationId !== conversationId) continue;
      entry.dead = true;
      entry.controller.abort();
    }
    const copy = await this.b.store.ask.history.remove(conversationId);
    if (!copy) return;
    this.undo.set(conversationId, copy);
    while (this.undo.size > UNDO_KEPT) this.undo.delete(this.undo.keys().next().value!);
    this.gone([conversationId]);
  }

  async restore(conversationId: number): Promise<void> {
    const copy = this.undo.get(conversationId);
    if (!copy) return;
    this.undo.delete(conversationId);
    await this.b.store.ask.history.restore(copy);
  }

  /** Settings → Storage → Clear AI data: nothing in flight may bring back what was just cleared. */
  async clear(): Promise<void> {
    for (const entry of this.asking) {
      entry.dead = true;
      entry.controller.abort();
    }
    this.undo.clear();
    await this.b.store.ask.history.clear();
    this.gone(null);
  }

  /**
   * Plan 211: an earlier turn that drew on an account whose AI is off isn't sent again as context (it quotes that mail);
   * the conversation keeps it, and it's sent again once the account's AI is back on.
   */
  private allowedTurns(turns: readonly AskTurn[], scope: AskScope = null): AskTurn[] {
    // what it drew on, not only what it cited: a stopped or failed answer cites nothing; plan 382: in a space, only its own
    return turns.filter((t) => [...(t.accountIds ?? []), ...t.sources.map((s) => s.accountId)].every((id) => this.b.gate.ai(id)) && turnInScope(scope, t));
  }

  /** Plan 211: the account's AI went off: what's asking on its mail stops (what it already answered stays). */
  accountOff(accountId: number): void {
    for (const entry of this.asking) if (entry.accounts.has(accountId) || entry.named.has(accountId)) entry.controller.abort();
  }

  /** Its answers quote that mail: what drew on it goes, and what's asking on it stops (revision 3). */
  async accountRemoved(accountId: number): Promise<void> {
    for (const entry of this.asking) {
      if (!entry.accounts.has(accountId)) continue;
      entry.dead = true;
      entry.controller.abort();
    }
    for (const [id, copy] of this.undo) if (copy.rows.some((r) => (JSON.parse(r.account_ids_json ?? "[]") as number[]).includes(accountId))) this.undo.delete(id);
    this.gone(await this.b.store.ask.history.removeForAccount(accountId));
  }

  /** Every window, never MCP: nothing shown outlives what it quotes. */
  private gone(conversationIds: number[] | null): void {
    if (conversationIds === null || conversationIds.length) this.b.server.emit("aiAskGone", { conversationIds }, { origins: ["renderer", "dev"] });
  }

  /** It went off: what's running stops. */
  settingsChanged(enabled: boolean): void {
    if (enabled) return;
    for (const entry of this.asking) entry.controller.abort();
  }
}

