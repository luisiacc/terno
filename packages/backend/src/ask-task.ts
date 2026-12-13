import { AiError, type AiTasks, type TaskTurn } from "@terno/ai";
import { buildAskSearch, fastPath, isFullEmail, parseWhen, WRITING_REFERENCES_MAX, type AiAskResult, type AskChoice, type AskSourceRef, type AskTaskHandoff, type AskTaskPhase, type Span, type TaskPlan, type TaskRefusal } from "@terno/core";
import { RpcError, type ParsedParamsOf } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import { LOOP_REQUESTS, LOOP_TURNS, subjectKey, TaskLoop, topicWords, type PersonHandle } from "./ask-task-loop";
import type { BackendCore as Backend } from "./core";
import type { SearchCursor } from "@terno/store";

/**
 * Plan 446: Ask does things. A sentence's task is planned once (`planTask`, no mail), then code decides everything that
 * has an address, an account, a thread or a time: who it goes to, which account sends it, which email it answers, when.
 * What needs the mail read goes through a bounded read-only loop whose answers are ids, checked against where each came
 * from. When code can't decide alone it asks (a choice), and the user's pick goes on from there. Nothing here sends,
 * files or deletes: a task ends with a composer opened and filled, or a reminder set (create-only) with Undo.
 */

/** A choice not answered by then is gone: checked when it's answered, with no timer. */
const CHOICE_TTL_MS = 15 * 60_000;
/** what all clients can leave waiting: a client's new task replaces its own */
const PENDING_MAX = 32;
/** what a choice offers at most: more is typed (an address) rather than listed (Codex review: bounded work) */
const CHOICES_MAX = 8;
/** §3.5: with `latest`, the newest conversation wins unless one of the same subject is this close to it */
const SIBLING_MS = 24 * 3_600_000;
/** Threads read a page to learn which accounts someone's mail came to, and the pages read at most past the accounts' */
const HEARD_THREADS = 20;
const HEARD_EXTRA_PAGES = 2;

type ChooseParams = ParsedParamsOf<"ai.askChoose">;
type Scope = ReadonlySet<number> | null;

interface Person {
  name: string;
  email: string;
}

/** The email a reply, forward, reminder or summary is about: one message, pinned, never "the thread's newest" by default. */
interface Pinned {
  messageId: number;
  threadId: number;
  accountId: number;
  subject: string;
  from: Person;
  own: boolean;
  /** everyone not the user who wrote in that conversation: who "whoever sent it" may mean */
  senders: Person[];
  /** its messages not from the user, newest first, as many as the writer reads as reference */
  inbound: number[];
}

/** Where a task stands: what's frozen, and what code has settled so far. */
interface TaskState {
  sentence: string;
  plan: TaskPlan;
  scope: Scope;
  timezone: string;
  today: string;
  /** the loop's handles, kept for a choice's answer to go on with */
  loop: TaskLoop | null;
  /** the conversation it's about, as a loop id */
  source?: string;
  pinned?: Pinned;
  /** who it's to (a new email or a forward) */
  person?: Person;
  /** whose message it is, when the user's words named them only by what they sent and the conversation has several */
  sender?: string;
  accountId?: number;
}

/** whom a From choice's email is to, as the question says it */
const whom = (p: Person | undefined): { to?: { name: string; email: string } } => (p ? { to: { name: p.name, email: p.email } } : {});

type Option = { person: Person } | { account: number; wrote?: number } | { source: string };

interface Pending {
  clientId: string;
  state: TaskState;
  /** `sender`: which of a conversation's people the user meant by what they sent (shown as a person choice) */
  stage: AskChoice["kind"] | "sender";
  options: Map<string, Option>;
  expires: number;
}

/** What a task came to: a result for the renderer, or (its plan said so) a question after all. */
export type TaskOutcome = AiAskResult | { status: "question" };

export interface RunTask {
  requestId: string;
  clientId: string;
  sentence: string;
  timezone: string;
  today: string;
  scope: Scope;
  signal: AbortSignal;
  conversationId: number | null;
  earlier: readonly { question: string; answer: string }[];
  /** the earlier turns' sources, by the ids the planner sees them as */
  cited: ReadonlyMap<string, AskSourceRef>;
}

interface Run {
  requestId: string;
  clientId: string;
  signal: AbortSignal;
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const words = (s: string) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** what a "from" phrase says besides the account ("from my work account", "desde mi cuenta personal") */
const FROM_FILLER = new Set(["from", "my", "the", "account", "address", "email", "mail", "using", "with", "on", "desde", "de", "mi", "la", "el", "cuenta", "correo", "direccion", "con"]);
const cancelled = () => new AiError(L("errors.ai.cancelled"), "cancelled");
const refused = (reason: TaskRefusal): AiAskResult => ({ status: "unsupported", reason });

export class TaskService {
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly b: Backend) {}

  private phase(o: Run, phase: AskTaskPhase, span?: Span | null): void {
    this.b.server.emitTo(o.clientId, "aiAsk", { requestId: o.requestId, phase, ...(span ? { labelSpan: { start: span.start, end: span.end } } : {}) });
  }

  /** The accounts a task may use: in its space, with AI on (plan 211). */
  private async eligible(scope: Scope) {
    return (await this.b.store.accounts.list()).filter((a) => this.b.gate.ai(a.id) && (scope === null || scope.has(a.id)));
  }

  /** §2: plan once; then the fast path, a cited message, or the loop; a question or a filing goes back where it came from. */
  async run(o: RunTask): Promise<TaskOutcome> {
    this.release(o.clientId);
    this.phase(o, "understanding");
    // the task's destination is pinned for it: a Settings change mid-task stops it (the request's own checks)
    const ai = await this.b.aiService.forTask("askTask", { foreground: true });
    const accounts = await this.eligible(o.scope);
    // a citation is checked again before the model hears of it: moved to Spam or Trash, out of the space or AI off, it's gone
    const live = await this.citableOf(o.cited, o.scope);
    const cited = [...live].map(([id, s]) => ({ id, from: s.fromName ? `${s.fromName} <${s.fromEmail}>` : s.fromEmail, subject: s.subject, date: new Date(s.date).toISOString().slice(0, 10) }));
    const plan = await ai.planTask({ sentence: o.sentence, today: o.today, timezone: o.timezone, accounts: accounts.map((a) => ({ name: a.displayName, address: a.email })), ...(o.earlier.length ? { earlier: o.earlier } : {}), ...(cited.length ? { cited } : {}) }, o.signal);
    if (o.signal.aborted) throw cancelled();
    if (plan.exit === "question") return { status: "question" };
    if (plan.exit === "filing") return { status: "command" };
    if (plan.exit === "unsupported" || !plan.mode) return refused(plan.refusal ?? "unclear");
    const state: TaskState = { sentence: o.sentence, plan, scope: o.scope, timezone: o.timezone, today: o.today, loop: null };
    if (fastPath(plan)) return this.proceed(state, o);
    const loop = this.loopFor(state, o);
    state.loop = loop;
    // a reply to a message cited earlier skips the loop once the citation still holds (§2)
    const ref = plan.source?.cited ? live.get(plan.source.cited) : undefined;
    if (plan.source?.cited) {
      if (!ref || !(await this.citable(ref, o.scope))) return refused("sourceGone");
      state.source = loop.seedCited(ref);
      await loop.findPeople(this.senderSpans(state));
      if (!this.senderHolds(state, state.source)) return refused("notFound");
      const pinned = await this.pinMessage(state, ref.messageId);
      if (!pinned) return refused("sourceGone");
      state.pinned = pinned;
      return this.proceed(state, o);
    }
    return this.search(state, o, ai);
  }

  private async citableOf(cited: ReadonlyMap<string, AskSourceRef>, scope: Scope): Promise<Map<string, AskSourceRef>> {
    const refs = [...cited].filter(([, r]) => this.b.gate.ai(r.accountId) && (scope === null || scope.has(r.accountId)));
    if (!refs.length) return new Map();
    const states = await this.b.store.ask.sourceStates(refs.map(([, r]) => r.messageId));
    return new Map(refs.filter(([, r]) => states.get(r.messageId)?.state === "ok"));
  }

  /** The loop's ids for the person the user named as the email's sender. */
  private senderSpans(state: TaskState): string[] {
    const loop = state.loop!;
    return [...loop.spans.values()].filter((s) => !s.indirect && s.role === "sourceSender").map((s) => s.id);
  }

  /**
   * §2: a person the plan names as the sender must have sent in that conversation, matched by their words: on every path.
   * `confirming`, only where the user then picks the conversation (whose sender the choice shows, so the pick says who):
   * when nobody matches those words exactly, someone they nearly spell ("Lnea" for Lena); when nobody even nearly does (a
   * nickname, "Tash"; a company, "la de Papel Volante"), whoever wrote in what the search found. The release eval: each
   * of these was "not found" with the right conversation in hand.
   */
  private senderHolds(state: TaskState, sourceId: string, confirming = false): boolean {
    const people = [...state.loop!.people.values()];
    return this.senderSpans(state).every((span) => {
      const exact = people.filter((p) => p.spans.has(span));
      if (exact.length || !confirming) return exact.some((p) => p.sent.has(sourceId));
      const near = people.filter((p) => p.near.has(span));
      return (near.length ? near : people).some((p) => p.sent.has(sourceId));
    });
  }

  /** Who the plan's sender words are: those they match exactly, else (as senderHolds' `near`) those they nearly spell. */
  private sendersOf(state: TaskState): PersonHandle[] {
    const people = [...state.loop!.people.values()];
    return this.senderSpans(state).flatMap((span) => {
      const exact = people.filter((p) => p.spans.has(span));
      return exact.length ? exact : people.filter((p) => p.near.has(span));
    });
  }

  /** A cited message as it is now: still there, in the space, with AI on, not in Spam or Trash. */
  private async citable(ref: AskSourceRef, scope: Scope): Promise<boolean> {
    if (!this.b.gate.ai(ref.accountId) || (scope !== null && !scope.has(ref.accountId))) return false;
    const state = (await this.b.store.ask.sourceStates([ref.messageId])).get(ref.messageId);
    return state?.state === "ok";
  }

  private loopFor(state: TaskState, o: Run): TaskLoop {
    return new TaskLoop(this.b, { plan: state.plan, scope: state.scope, timezone: state.timezone, today: state.today, signal: o.signal, phase: (phase, span) => this.phase(o, phase, span) }, async (text) => {
      const r = await this.lookup(text, state.scope, o.signal);
      return r.kind === "one" ? { exact: [r.person], near: [] } : r.kind === "suggested" ? { exact: [], near: r.people } : { exact: r.people, near: [] };
    });
  }

  /** §2: the loop, for what needs mail read: at most 5 turns and 8 requests; its answer is checked, never taken. */
  private async search(state: TaskState, o: Run, ai: AiTasks): Promise<AiAskResult> {
    const loop = state.loop!;
    // the people the plan names are looked up first, by code: the loop never repeats it
    await loop.findPeople([...loop.spans.values()].filter((s) => !s.indirect).map((s) => s.id));
    const budget = { left: LOOP_REQUESTS };
    let answer: Extract<TaskTurn, { kind: "answer" }> | null = null;
    for (let turn = 0; turn < LOOP_TURNS && !answer; turn++) {
      if (o.signal.aborted) throw cancelled();
      const r = await loop.turn(ai, budget, LOOP_TURNS - turn);
      if (r.kind === "answer") answer = r;
      else await loop.run(r);
    }
    if (!answer || answer.result === "notFound") return refused("notFound");
    const offered = answer.source.filter((t) => loop.threads.has(t) && this.senderHolds(state, t, true));
    if (answer.result === "choose" && offered.length > 1) return this.askSource(state, o.clientId, offered);
    const chosen = offered[0];
    if (!chosen) return refused("notFound");
    return this.withSource(state, o, chosen);
  }

  /** §3.5: the model's conversation against the ties code finds on its own, then pinned to one message. */
  private async withSource(state: TaskState, o: Run, chosen: string): Promise<AiAskResult> {
    if (!this.senderHolds(state, chosen, true)) return refused("notFound");
    await this.searchNamesakes(state, chosen);
    const ties = this.sourceTies(state, chosen).filter((id) => this.senderHolds(state, id, true));
    // more than one, a search cut short (the one meant may be past what it showed), or a sender only nearly spelled
    // (picking the conversation says it's them): the user says, even of one
    if (ties.length > 1 || state.loop?.capped || !this.senderHolds(state, chosen)) return this.askSource(state, o.clientId, ties);
    state.source = chosen;
    const pinned = await this.pinMessage(state);
    if (!pinned) return refused("sourceGone");
    state.pinned = pinned;
    return this.proceed(state, o);
  }

  /**
   * §3.5: the chosen conversation's subject, searched by code from the person who wrote it, so a namesake the model's own
   * searches left out (an older "Choir practice", release eval) is still a tie.
   */
  private async searchNamesakes(state: TaskState, chosen: string): Promise<void> {
    const loop = state.loop!;
    const subject = subjectKey(loop.threads.get(chosen)!.subject);
    const from = this.sendersOf(state).filter((p) => p.sent.has(chosen));
    if (subject && from.length) await loop.searchThreads(from.slice(0, 2).map((p) => ({ terms: [], subject, from: p.email })));
  }

  /**
   * §3.5: other conversations the same words could mean, independent of the model's search: same subject, with the same
   * person. With `latest`, the newest wins unless a same-subject one is within a day of it; without, any is a tie.
   */
  private sourceTies(state: TaskState, chosen: string): string[] {
    const loop = state.loop!;
    const pick = loop.threads.get(chosen)!;
    const key = subjectKey(pick.subject);
    const sender = [...loop.people.values()].find((p) => p.sent.has(chosen) && [...p.spans].some((s) => loop.spans.get(s)?.role === "sourceSender"));
    const others = [...loop.searched].filter((id) => id !== chosen && (!sender || sender.sent.has(id) || sender.on.has(id)));
    const at = (id: string) => loop.threads.get(id)!.lastDate;
    // a search cut short may not have shown the one meant: every conversation it did show with that person is a tie
    if (loop.capped) return [chosen, ...others];
    // the same subject, or every one of the topic's words in both subjects ("la LC-087" in three of Fernanda's): the same words could mean either
    const topic = state.plan.source?.topic ? topicWords(state.plan.source.topic.text) : [];
    const names = (id: string) => {
      const words = new Set(topicWords(loop.threads.get(id)!.subject));
      return topic.length > 0 && topic.every((w) => words.has(w));
    };
    const named = names(chosen);
    const sameSubject = others.filter((id) => subjectKey(loop.threads.get(id)!.subject) === key || (named && names(id)));
    // `latest`: a newer one the searches found with that person was maybe meant; a same-subject one a day away too
    const ties = state.plan.source?.latest ? others.filter((id) => at(id) > pick.lastDate || (sameSubject.includes(id) && Math.abs(at(id) - pick.lastDate) <= SIBLING_MS)) : sameSubject;
    return ties.length ? [chosen, ...ties] : [chosen];
  }

  /**
   * §3.6: the message a reply or forward is to: the given one (a citation), else the newest from the person the plan
   * names, else the newest not from the user, else the newest. Gone, or now in Spam or Trash: null.
   */
  private async pinMessage(state: TaskState, messageId?: number): Promise<Pinned | null> {
    const loop = state.loop!;
    const context = await loop.readContext(state.source!);
    if (!context) return null;
    const senders = new Set(this.sendersOf(state).map((p) => p.email));
    if (state.sender) senders.add(state.sender);
    const newest = [...context.messages].sort((a, b) => b.date - a.date);
    // the person the user chose: their own message, still there, or nothing (never someone else's by default)
    if (state.sender && messageId === undefined && !newest.some((x) => !x.own && x.fromEmail.toLowerCase() === state.sender)) return null;
    const m = messageId !== undefined ? newest.find((x) => x.id === messageId) : (newest.find((x) => !x.own && senders.has(x.fromEmail.toLowerCase())) ?? newest.find((x) => !x.own) ?? newest[0]);
    if (!m) return null;
    const people = new Map<string, Person>();
    for (const x of newest) if (!x.own && !people.has(x.fromEmail.toLowerCase())) people.set(x.fromEmail.toLowerCase(), { name: x.fromName, email: x.fromEmail.toLowerCase() });
    return { messageId: m.id, threadId: context.threadId, accountId: context.accountId, subject: context.subject, from: { name: m.fromName, email: m.fromEmail.toLowerCase() }, own: m.own, senders: [...people.values()], inbound: newest.filter((x) => !x.own).slice(0, WRITING_REFERENCES_MAX).map((x) => x.id) };
  }

  /** What's left once the source is settled: who it's to, which account, then the composer or the reminder. */
  private async proceed(state: TaskState, o: Run): Promise<AiAskResult> {
    const { plan } = state;
    const mode = plan.mode!;
    if (state.pinned && (!this.b.gate.ai(state.pinned.accountId) || (state.scope !== null && !state.scope.has(state.pinned.accountId)))) return refused("sourceGone");
    // §2: "whoever sent it" in a conversation several people wrote in is theirs to say, never the newest's by default
    if (state.plan.indirect && state.pinned && state.sender === undefined && !state.plan.people.some((p) => p.role === "sourceSender") && state.pinned.senders.length > 1)
      return this.ask(state, o.clientId, { kind: "person", label: state.plan.indirect.span.text, suggested: false, allowEmail: false }, state.pinned.senders.map((person) => ({ person })), "sender");
    if (mode === "remind") return this.remind(state, o);
    if (mode === "new" || mode === "forward") {
      if (!state.person) {
        const to = await this.recipient(state, o);
        if ("status" in to) return to;
        state.person = to;
      }
    }
    if (mode === "reply" || mode === "forward") {
      // §3.3: a reply or forward is from its conversation's account, never switched
      state.accountId = state.pinned!.accountId;
    }
    const eligible = await this.eligible(state.scope);
    if (state.accountId !== undefined && !eligible.some((a) => a.id === state.accountId)) {
      if (mode !== "new") return refused("sourceGone");
      state.accountId = undefined;
    }
    if (state.accountId === undefined) {
      this.phase(o, "checkingAccount");
      const picked = await this.fromAccount(state, eligible);
      if (typeof picked === "number") state.accountId = picked;
      else return this.ask(state, o.clientId, { kind: "from", label: plan.from?.text ?? null, suggested: false, allowEmail: false, ...whom(mode === "reply" ? state.pinned?.from : state.person) }, picked);
    }
    if (o.signal.aborted) throw cancelled();
    // a reply's person is the pinned message's sender: the composer's own envelope is checked against it before writing
    const to = mode === "reply" ? [state.pinned!.from] : [state.person!];
    const handoff: AskTaskHandoff = {
      mode,
      accountId: state.accountId,
      to,
      sourceMessageId: state.pinned?.messageId ?? null,
      threadId: state.pinned?.threadId ?? null,
      // the user's words only: what they want said, or for a summary their whole sentence, so "summarize" goes with what
      // else they want said (never mail's words: the mail itself goes to the writer as reference mail)
      instruction: plan.summarize ? state.sentence : (plan.say?.text ?? null),
      sendAt: this.sendAt(state),
      // a summary reads the conversation's mail from others (the newest few), not only the one message pinned
      referenceMessageIds: mode === "new" && state.pinned ? (plan.summarize ? state.pinned.inbound : [state.pinned.messageId]) : [],
      accounts: state.scope === null ? null : [...state.scope],
    };
    return { status: "handoff", handoff };
  }

  /** Who a new email or a forward goes to: the user's words, looked up by code; or, named by what they sent, that sender. */
  private async recipient(state: TaskState, o: Run): Promise<Person | AiAskResult> {
    const { plan } = state;
    const literal = plan.people.find((p) => p.role === "to");
    if (literal) {
      this.phase(o, "lookingUp", literal.span);
      const found = await this.lookup(literal.span.text, state.scope, o.signal);
      if (found.kind === "one") return found.person;
      return this.ask(state, o.clientId, { kind: "person", label: literal.span.text, suggested: found.kind === "suggested", allowEmail: true }, found.people.map((person) => ({ person })));
    }
    // §2: an indirect person is the source's own sender: one, or a choice among that conversation's people, never anyone else
    if (plan.indirect?.role === "to" && state.pinned && !state.pinned.own && (state.pinned.senders.length === 1 || state.sender === state.pinned.from.email)) return state.pinned.from;
    return this.ask(state, o.clientId, { kind: "person", label: plan.indirect?.span.text ?? null, suggested: false, allowEmail: true }, []);
  }

  /** §4: a reminder with a clear time on one clear email is set at once, create-only, with Undo; anything else is said. */
  private async remind(state: TaskState, o: Run): Promise<AiAskResult> {
    const { plan, pinned } = state;
    if (!pinned) return refused("notFound");
    const now = this.b.now();
    // no time said, or one that hangs on something (the release eval): the picker on that conversation, nothing set
    if (!plan.when || plan.conditional) {
      let at: number | null = null;
      try {
        const w = plan.when ? parseWhen(plan.when.text, { now, timeZone: state.timezone }) : null;
        at = w?.kind === "instant" && w.at > now ? w.at : null;
      } catch {
        at = null;
      }
      return { status: "pickReminder", threadId: pinned.threadId, at };
    }
    let when;
    try {
      when = parseWhen(plan.when.text, { now, timeZone: state.timezone });
    } catch {
      when = null;
    }
    if (!when || when.kind !== "instant" || when.at <= now) return { status: "pickReminder", threadId: pinned.threadId, at: when?.at !== undefined && when.at > now ? when.at : null };
    // Stop, up to the write: once written, it's said with its Undo (Codex review)
    if (o.signal.aborted) throw cancelled();
    // checked again as it's set: the thread there, and no reminder it had replaced
    const set = await this.b.reminders.set([pinned.threadId], when.at, "always", { ifAbsent: true, signal: o.signal });
    if (o.signal.aborted && !set?.rows.length) throw cancelled();
    if (!set) return refused("unclear");
    const row = set.rows[0];
    if (!row) return refused((await this.b.store.reminders.list()).some((r) => r.threadId === pinned.threadId) ? "hasReminder" : "sourceGone");
    const from = pinned.own ? "" : pinned.from.name || pinned.from.email;
    return { status: "reminded", reminded: { reminder: row, subject: pinned.subject, ...(from ? { from } : {}) } };
  }

  /** The answer to a choice: single-use, the same client's, and only while it's fresh. */
  async choose(p: ChooseParams, clientId: string): Promise<AiAskResult> {
    const held = this.pending.get(p.token);
    this.pending.delete(p.token);
    if (!held || held.clientId !== clientId || held.expires < this.b.now()) throw new RpcError("NOT_FOUND", L("errors.ai.askChoiceGone"));
    const { signal, release } = this.b.aiService.begin(p.requestId, clientId);
    const o = { requestId: p.requestId, clientId, signal };
    try {
      const state = { ...held.state };
      if ("email" in p.selection) {
        // a typed address answers who, never which account sends nor which email
        const email = p.selection.email.trim().toLowerCase();
        if (held.stage !== "person" || !isFullEmail(email)) throw new RpcError("BAD_REQUEST", L("errors.ai.askBadAddress"));
        state.person = { name: "", email };
        return await this.proceed(state, o);
      }
      const picked = held.options.get(p.selection.optionId);
      if (!picked) throw new RpcError("BAD_REQUEST", L("errors.ai.askChoiceGone"));
      if ("person" in picked && held.stage === "sender") {
        // the person meant: their own message in that conversation is the one it's about
        state.sender = picked.person.email;
        const pinned = await this.pinMessage(state);
        if (!pinned) return refused("sourceGone");
        state.pinned = pinned;
        return await this.proceed(state, o);
      }
      if ("person" in picked && held.stage === "person") {
        state.person = picked.person;
        return await this.proceed(state, o);
      }
      if ("account" in picked && held.stage === "from") {
        state.accountId = picked.account;
        return await this.proceed(state, o);
      }
      if ("source" in picked && held.stage === "source" && state.loop) {
        // the user's pick is the source: no tie check again, but every other check still runs
        if (!this.senderHolds(state, picked.source, true)) return refused("notFound");
        state.source = picked.source;
        const pinned = await this.pinMessage(state);
        if (!pinned) return refused("sourceGone");
        state.pinned = pinned;
        return await this.proceed(state, o);
      }
      throw new RpcError("BAD_REQUEST", L("errors.ai.askChoiceGone"));
    } finally {
      release();
    }
  }

  /** §3.9: a send-later time to offer once writing ends, by the parser alone; the user still presses Schedule, rechecked then. */
  private sendAt(state: TaskState): AskTaskHandoff["sendAt"] {
    const { plan } = state;
    if (!plan.sendLater || !plan.when) return null;
    const now = this.b.now();
    try {
      // an instant is what Send does; an ambiguous one's guess only the picker's offer, never Send's (Codex review)
      const parsed = parseWhen(plan.when.text, { now, timeZone: state.timezone });
      const at = parsed?.at;
      return at !== undefined && at > now ? { at, exact: parsed!.kind === "instant" } : null;
    } catch {
      return null;
    }
  }

  /**
   * §3.1: who the user's words name, in full: an address is that address; a name is everyone whose name or address has
   * each of its words, never cut short. None exact, near spellings are suggested, never picked.
   */
  private async lookup(text: string, scope: Scope, signal: AbortSignal): Promise<{ kind: "one"; person: Person } | { kind: "several" | "suggested" | "none"; people: Person[] }> {
    const bare = text.trim().replace(/^<|>$/g, "").toLowerCase();
    if (isFullEmail(bare)) return { kind: "one", person: { name: "", email: bare } };
    const ask = () => this.b.autocomplete.lookupPeople(text, { ...(scope ? { accounts: [...scope] } : {}), excludeAccounts: this.b.gate.aiOff });
    let r = ask();
    if (r.state === "cold") {
      // warming is what makes names resolvable: once, and the answer comes when it's done
      await Promise.race([this.b.warmAutocomplete(), new Promise((_, reject) => signal.addEventListener("abort", () => reject(cancelled()), { once: true }))]);
      r = ask();
    }
    // what a choice can show: the rest is typed, and isn't kept (bounded work, whatever a name matches)
    const people = (hits: readonly { name: string; email: string }[]) => hits.slice(0, CHOICES_MAX).map((h) => ({ name: h.name, email: h.email.toLowerCase() }));
    if (r.exact.length === 1 && r.complete) return { kind: "one", person: people(r.exact)[0]! };
    if (r.exact.length) return { kind: "several", people: people(r.exact) };
    if (r.suggested.length) return { kind: "suggested", people: people(r.suggested) };
    return { kind: "none", people: [] };
  }

  /**
   * §3.3: From is code's. The account the user named; else the one account that wrote to this person directly (To, not
   * Cc); else, with one account, that one. Anything else is a choice: never a guess between two.
   */
  private async fromAccount(state: TaskState, eligible: readonly { id: number; email: string; displayName: string }[]): Promise<number | Map<string, Option>> {
    const options = (accounts: readonly { id: number }[], wrote = new Map<number, number>()) =>
      new Map(accounts.map((a, i) => [`o${i + 1}`, wrote.has(a.id) ? { account: a.id, wrote: wrote.get(a.id)! } : { account: a.id }] as const));
    if (state.plan.from) {
      const said = words(state.plan.from.text).filter((w) => !FROM_FILLER.has(w));
      const address = state.plan.from.text.match(/[^\s<>]+@[^\s<>]+/)?.[0]?.toLowerCase();
      const named = eligible.filter((a) => (address ? a.email.toLowerCase() === address : said.length > 0 && said.every((w) => words(`${a.displayName} ${a.email}`).includes(w))));
      if (named.length === 1) return named[0]!.id;
      return options(named.length ? named : eligible);
    }
    if (eligible.length === 1) return eligible[0]!.id;
    const email = state.person!.email;
    const sent = await this.b.store.writing.sentHeadersTo(email, eligible.map((a) => a.id));
    const wrote = sent.accounts.map((s) => eligible.find((a) => a.id === s.accountId)).filter((a): a is (typeof eligible)[number] => a !== undefined);
    // the owner (2026-12-13): one account that wrote to them is the one, never asked, even if the look was cut short;
    // From stays theirs to change in the draft
    if (wrote.length === 1) return wrote[0]!.id;
    // the one that wrote to them last first, saying when: the row Return takes is the likeliest, and why (ask446-r03)
    if (wrote.length > 1) return options(wrote, new Map(sent.accounts.map((s) => [s.accountId, s.lastDate])));
    // never written to: the one account their mail came to is the one too
    const heard = await this.heardOn(email, eligible);
    return heard.length === 1 ? heard[0]!.id : options(heard.length ? heard : eligible);
  }

  /** The accounts mail from this address came to, outside Spam and Trash: where a conversation with them already lives. */
  private async heardOn<A extends { id: number }>(email: string, eligible: readonly A[]): Promise<A[]> {
    const search = buildAskSearch({ terms: [], from: email }, this.b.now());
    if (!search) return [];
    // one account's busy page never hides another's (Codex review): each search leaves out the accounts found, and only a
    // page of Spam and Trash alone reads on; bounded by the accounts plus a few pages
    const ids = new Set<number>();
    let cursor: SearchCursor | undefined;
    for (let pages = eligible.length + HEARD_EXTRA_PAGES; pages > 0; pages--) {
      const left = eligible.filter((a) => !ids.has(a.id));
      if (!left.length) break;
      const page = await this.b.store.threads.search({ search: { ...search, accountIds: left.map((a) => a.id) }, limit: HEARD_THREADS, ...(cursor && { cursor }) });
      const found = page.items.filter((t) => !t.inSpam && !t.inTrash && !t.hasSpam).map((t) => t.accountId);
      for (const id of found) ids.add(id);
      if (found.length) cursor = undefined;
      else if (page.nextCursor) cursor = page.nextCursor;
      else break;
    }
    return eligible.filter((a) => ids.has(a.id));
  }

  private askSource(state: TaskState, clientId: string, ids: readonly string[]): Promise<AiAskResult> {
    return this.ask(state, clientId, { kind: "source", label: state.plan.source?.topic?.text ?? null, suggested: false, allowEmail: false }, ids.map((source) => ({ source })));
  }

  /** A question back to the user, held under a single-use token until it's answered, replaced or stale. */
  private async ask(state: TaskState, clientId: string, about: Omit<AskChoice, "options" | "token">, from: readonly Option[] | Map<string, Option>, stage: Pending["stage"] = about.kind): Promise<AiAskResult> {
    // best first, as found; past a handful the user types more (an address where one can be typed)
    const options = new Map([...(from instanceof Map ? from : new Map(from.map((p, i) => [`o${i + 1}`, p] as const)))].slice(0, CHOICES_MAX));
    const accounts = new Map((await this.b.store.accounts.list()).map((a) => [a.id, a]));
    const token = globalThis.crypto.randomUUID();
    this.pending.set(token, { clientId, state, stage, options, expires: this.b.now() + CHOICE_TTL_MS });
    while (this.pending.size > PENDING_MAX) this.pending.delete(this.pending.keys().next().value!);
    // an email's row says its sender's own newest words and day: its conversation read for them, a handful at most
    for (const v of options.values()) if ("source" in v && !state.loop!.threads.get(v.source)?.said) await state.loop!.readContext(v.source);
    const shown = [...options].map(([id, v]) => {
      if ("person" in v) return { id, title: v.person.name || v.person.email, detail: v.person.email };
      if ("account" in v) {
        const a = accounts.get(v.account);
        return { id, title: a?.displayName || a?.email || "", detail: a?.email ?? "", accountId: v.account, ...(v.wrote !== undefined ? { wrote: v.wrote } : {}) };
      }
      const t = state.loop!.threads.get(v.source)!;
      const from = [...state.loop!.people.values()].find((p) => p.sent.has(v.source));
      // the date apart: the renderer words it as the app's lists do. Beside a sender, their own newest message's words and
      // day, never the conversation's newest (Codex review: your reply's words under Ana's name)
      const said = from ? t.said?.get(from.email) : undefined;
      const snippet = from ? said?.snippet : t.snippet;
      return { id, title: t.subject, detail: from ? from.name || from.email : "", at: said?.date ?? t.lastDate, ...(snippet ? { snippet } : {}) };
    });
    return { status: "choice", choice: { ...about, options: shown, token } };
  }

  /** A client's new task replaces what it left waiting. */
  release(clientId: string): void {
    for (const [token, p] of this.pending) if (p.clientId === clientId) this.pending.delete(token);
  }

  /** An account went, or its AI went off: no choice may still pick it, nor go on with its mail. */
  accountOff(accountId: number): void {
    for (const [token, p] of this.pending) {
      // people found through that account's mail too: a person choice can't say which account named them, so it goes
      const touches = p.stage === "person" || p.stage === "sender" || p.state.accountId === accountId || p.state.pinned?.accountId === accountId || [...p.options.values()].some((v) => "account" in v && v.account === accountId) || (p.state.loop !== null && [...p.state.loop.threads.values()].some((t) => t.accountId === accountId));
      if (touches) this.pending.delete(token);
    }
  }
}
