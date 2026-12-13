import { AiError, type AiTasks, type TaskTurn } from "@terno/ai";
import { validAskQueries, type AskPlanQuery, type AskSourceRef, type Span, type TaskPlan, type TaskRole, type ThreadSummary } from "@terno/core";
import { L } from "@terno/i18n";
import type { BackendCore as Backend } from "./core";

/**
 * Plan 446 §2: the bounded read-only loop. The model asks for people, searches and reads; code runs them and hands back
 * ids. Every id carries where it came from (the user's words it matched, or the conversation it was found in), and what
 * the model answers is checked against that by `TaskService`, never taken as an address, an account or a thread.
 */

export const LOOP_TURNS = 5;
/** provider requests a task may make in all, repairs included */
export const LOOP_REQUESTS = 8;
const THREADS_PER_SEARCH = 20;
/** what one search shows the model: the best conversations, each with a few lines */
const SHOWN_PER_SEARCH = 8;
const PASSAGE_CHARS = 280;
const READ_BODIES = 4;
const READ_CHARS = 4000;
/** what the model is shown in all: the turn's prompt never grows without bound */
const FOUND_MAX_CHARS = 24_000;

export interface PersonHandle {
  name: string;
  email: string;
  /** the plan's spans (s1…) whose words matched this person */
  spans: Set<string>;
  /** spans this person only nearly matched (a typo's suggestion): never a match, only a choice */
  near: Set<string>;
  /** conversations (t1…) this person wrote in */
  sent: Set<string>;
  /** conversations this person was on without writing */
  on: Set<string>;
}

export interface ThreadHandle {
  threadId: number;
  accountId: number;
  subject: string;
  lastDate: number;
  /** its list snippet, so a choice between emails shows what each says (ask446-r02) */
  snippet?: string;
  /** once read: each sender's newest message here, so a choice says their words and day, never another's (Codex review) */
  said?: Map<string, { date: number; snippet: string }>;
  /** read in full (headers of every message) */
  read: boolean;
}

/** The plan's people words, by id: what `findPeople` may be called on. */
export interface SpanRef {
  id: string;
  span: Span;
  role: TaskRole;
  indirect: boolean;
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** subjects as one conversation calls itself: "Re: Fwd: Atlas" is "atlas" */
export const subjectKey = (s: string) => fold(s).replace(/^(?:\s*(?:re|fw|fwd|rv|aw|sv|wg|tr|r)\s*(?:\[\d+\])?\s*:\s*)+/iu, "").replace(/\s+/g, " ").trim();
/** Words that say nothing of which email: articles, prepositions, "email" itself, in English and Spanish. */
const FILLER = new Set("a al an and about de del el email e-mail en la las lo los mail message mensaje correo on of para por re sobre the to un una y".split(" "));
/** A topic's words that tell one conversation from another ("la LC-087" is lc, 087). */
export const topicWords = (s: string) => [...new Set(fold(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w && !FILLER.has(w)))];
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const clipLine = (s: string, n: number) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n)}…` : one;
};

export class TaskLoop {
  readonly people = new Map<string, PersonHandle>();
  readonly threads = new Map<string, ThreadHandle>();
  readonly spans: Map<string, SpanRef>;
  /** every search's conversations, kept across turns: ties are found among all of them, not the model's last query */
  readonly searched = new Set<string>();
  /** a search stopped at its limit: what's found may not be all */
  capped = false;
  private found = "";
  private readonly byEmail = new Map<string, string>();
  private readonly byThread = new Map<number, string>();
  private readonly looked = new Set<string>();

  constructor(
    private readonly b: Backend,
    private readonly o: { plan: TaskPlan; scope: ReadonlySet<number> | null; timezone: string; today: string; signal: AbortSignal; phase: (phase: "lookingUp" | "searchingMail" | "readingMail", span?: Span | null) => void },
    private readonly lookup: (text: string) => Promise<{ exact: { name: string; email: string }[]; near: { name: string; email: string }[] }>,
  ) {
    const { plan } = o;
    const refs: SpanRef[] = [...plan.people.map((p) => ({ span: p.span, role: p.role, indirect: false })), ...(plan.indirect ? [{ span: plan.indirect.span, role: plan.indirect.role, indirect: true }] : [])].map((r, i) => ({ id: `s${i + 1}`, ...r }));
    this.spans = new Map(refs.map((r) => [r.id, r]));
  }

  private person(name: string, email: string): PersonHandle & { id: string } {
    const key = email.toLowerCase();
    let id = this.byEmail.get(key);
    if (!id) {
      id = `p${this.byEmail.size + 1}`;
      this.byEmail.set(key, id);
      this.people.set(id, { name, email: key, spans: new Set(), near: new Set(), sent: new Set(), on: new Set() });
    }
    const p = this.people.get(id)!;
    if (!p.name && name) p.name = name;
    return { ...p, id };
  }

  private thread(t: Pick<ThreadSummary, "id" | "accountId" | "subject" | "lastDate"> & { snippet?: string }): string {
    let id = this.byThread.get(t.id);
    if (!id) {
      id = `t${this.byThread.size + 1}`;
      this.byThread.set(t.id, id);
      this.threads.set(id, { threadId: t.id, accountId: t.accountId, subject: t.subject, lastDate: t.lastDate, ...(t.snippet ? { snippet: t.snippet } : {}), read: false });
    }
    return id;
  }

  private note(text: string): void {
    // the newest stays: an old result is what gives way
    this.found = `${this.found}${this.found ? "\n" : ""}${text}`;
    if (this.found.length > FOUND_MAX_CHARS) this.found = this.found.slice(this.found.length - FOUND_MAX_CHARS);
  }

  /** The plan as the model reads it: its mode and the user's words, each with its id. */
  describe(): string {
    const { plan } = this.o;
    const lines = [`mode: ${plan.mode}`];
    for (const s of this.spans.values()) lines.push(`${s.id}: "${s.span.text}"${s.indirect ? " (named by what they sent)" : ""}, ${s.role === "to" ? "who it goes to" : "whose email it is"}`);
    if (plan.source) lines.push(`the email it's about: ${plan.source.topic ? `"${plan.source.topic.text}"` : "(no words for it)"}${plan.source.latest ? ", the most recent one" : ""}`);
    if (plan.summarize) lines.push("its highlights go into a new email");
    return lines.join("\n");
  }

  /** A cited message from an earlier turn, as the loop's first conversation. */
  seedCited(ref: AskSourceRef): string {
    const id = this.thread({ id: ref.threadId, accountId: ref.accountId, subject: ref.subject, lastDate: ref.date });
    const p = this.person(ref.fromName, ref.fromEmail);
    this.people.get(p.id)!.sent.add(id);
    this.note(`earlier in this conversation: ${id}: from ${p.id} ${ref.fromName} <${ref.fromEmail}>, "${clipLine(ref.subject, 120)}", ${day(ref.date)}`);
    return id;
  }

  /** findPeople, once a span: everyone its words name, tagged with it. */
  async findPeople(spanIds: readonly string[]): Promise<void> {
    for (const id of spanIds) {
      const ref = this.spans.get(id);
      if (!ref || ref.indirect || this.looked.has(id)) continue;
      this.looked.add(id);
      this.o.phase("lookingUp", ref.span);
      const hits = await this.lookup(ref.span.text);
      const tag = (h: { name: string; email: string }, near: boolean) => {
        const p = this.person(h.name, h.email);
        this.people.get(p.id)![near ? "near" : "spans"].add(id);
        return `${p.id}: ${h.name ? `${h.name} ` : ""}<${h.email.toLowerCase()}>${near ? " (a near spelling)" : ""}`;
      };
      const ids = [...hits.exact.map((h) => tag(h, false)), ...hits.near.map((h) => tag(h, true))];
      this.note(`findPeople ${id} "${ref.span.text}": ${ids.length ? ids.join("; ") : "nobody"}`);
    }
  }

  /** searchThreads: the model's searches, as Ask's own validation leaves them, in the task's space, never Spam or Trash. */
  async searchThreads(queries: readonly AskPlanQuery[]): Promise<void> {
    const now = this.b.now();
    // a person the model names by their p id searches by their address: "p1" as words matches nobody (release eval)
    const who = (x: string | undefined) => (x && /^p\d+$/i.test(x) ? this.people.get(x.toLowerCase())?.email : x);
    const known = queries.filter((q) => [q.from, q.to].every((x) => x === undefined || who(x) !== undefined));
    const valid = validAskQueries(known.map((q) => ({ ...q, ...(q.from ? { from: who(q.from) } : {}), ...(q.to ? { to: who(q.to) } : {}) })), now);
    if (!valid.length) return this.note("searchThreads: those searches had nothing to search for");
    this.o.phase("searchingMail", this.o.plan.source?.topic ?? null);
    const all = await this.b.store.accounts.list();
    const off = [...new Set([...this.b.gate.aiOff, ...all.filter((a) => this.o.scope !== null && !this.o.scope.has(a.id)).map((a) => a.id)])];
    const hits = new Map<number, ThreadSummary>();
    for (const { search } of valid) {
      const page = await this.b.store.threads.search({ search: off.length ? { ...search, excludeAccountIds: [...new Set([...search.excludeAccountIds, ...off])] } : search, limit: THREADS_PER_SEARCH });
      this.capped ||= page.nextCursor !== null || !page.complete;
      for (const t of page.items) if (!t.inSpam && !t.inTrash && !t.hasSpam && !hits.has(t.id)) hits.set(t.id, t);
    }
    if (this.o.signal.aborted) throw new AiError(L("errors.ai.cancelled"), "cancelled");
    const shown = [...hits.values()].sort((a, b) => b.lastDate - a.lastDate).slice(0, SHOWN_PER_SEARCH);
    const passages = shown.length ? await this.b.store.ask.passages({ threadIds: shown.map((t) => t.id), queries: valid.map((v) => v.search), maxMessages: shown.length * 2, maxChars: shown.length * PASSAGE_CHARS * 2, signal: this.o.signal }) : { messages: [], incomplete: false };
    // an account whose AI went off meanwhile: nothing of it is shown
    const lines = [`searchThreads ${JSON.stringify(queries)}:${shown.length ? "" : " nothing"}`];
    for (const t of shown) {
      if (!this.b.gate.ai(t.accountId)) continue;
      const id = this.thread(t);
      this.searched.add(id);
      const said = passages.messages.filter((m) => m.threadId === t.id);
      const senders = new Set<string>();
      for (const m of said) {
        if (m.own) continue;
        const p = this.person(m.fromName, m.fromEmail);
        this.people.get(p.id)!.sent.add(id);
        senders.add(`${p.id} ${m.fromName ? `${m.fromName} ` : ""}<${m.fromEmail.toLowerCase()}>`);
      }
      if (!t.fromEmail || !said.length) {
        const p = this.person(t.fromName, t.fromEmail);
        if (t.fromEmail) {
          this.people.get(p.id)!.sent.add(id);
          senders.add(`${p.id} ${t.fromName ? `${t.fromName} ` : ""}<${t.fromEmail.toLowerCase()}>`);
        }
      }
      lines.push(`  ${id}: "${clipLine(t.subject, 120)}", last ${day(t.lastDate)}, ${t.messageCount} message${t.messageCount === 1 ? "" : "s"}; from ${[...senders].join(", ") || "you"}`);
      for (const m of said.slice(0, 2)) lines.push(`    ${day(m.date)} ${m.own ? "you" : m.fromName || m.fromEmail}: ${clipLine(m.text, PASSAGE_CHARS)}`);
    }
    this.note(lines.join("\n"));
  }

  /** readThread: who's on it and the start of its newest messages. */
  async readThread(ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      const t = this.threads.get(id);
      if (!t || t.read) continue;
      this.o.phase("readingMail");
      const context = await this.readContext(id);
      if (!context) {
        this.note(`readThread ${id}: gone`);
        continue;
      }
      const lines = [`readThread ${id}: "${clipLine(context.subject, 120)}"`];
      for (const m of context.messages.slice(-READ_BODIES)) {
        const who = m.own ? "you" : `${this.person(m.fromName, m.fromEmail).id} ${m.fromName || m.fromEmail}`;
        lines.push(`  ${day(m.date)} ${who}: ${clipLine(m.text ?? m.snippet, 700)}`);
      }
      this.note(lines.join("\n"));
    }
  }

  /** A conversation's messages, with its people tagged; null: gone, or now in Spam or Trash. */
  async readContext(id: string) {
    const t = this.threads.get(id);
    if (!t) return null;
    const context = await this.b.store.writing.threadContext(t.threadId, { maxBodies: READ_BODIES, maxChars: READ_CHARS });
    if (!context || !context.messages.length) return null;
    const states = await this.b.store.ask.sourceStates(context.messages.map((m) => m.id));
    if ([...states.values()].some((s) => s.state !== "ok")) return null;
    t.read = true;
    t.said = new Map();
    for (const m of context.messages) {
      const said = t.said.get(m.fromEmail.toLowerCase());
      if (!m.own && (!said || m.date > said.date)) t.said.set(m.fromEmail.toLowerCase(), { date: m.date, snippet: m.snippet });
      if (m.own) {
        for (const r of [...m.to, ...m.cc]) this.people.get(this.person(r.name, r.email).id)!.on.add(id);
        continue;
      }
      this.people.get(this.person(m.fromName, m.fromEmail).id)!.sent.add(id);
      for (const r of [...m.to, ...m.cc]) this.people.get(this.person(r.name, r.email).id)!.on.add(id);
    }
    return context;
  }

  /** One turn of the model on what's found so far. */
  turn(ai: AiTasks, budget: { left: number }, turnsLeft: number): Promise<TaskTurn> {
    return ai.taskTurn(
      { today: this.o.today, timezone: this.o.timezone, task: this.describe(), found: this.found, handles: { spans: new Set([...this.spans.keys()].filter((k) => !this.spans.get(k)!.indirect)), people: new Set(this.people.keys()), threads: new Set(this.threads.keys()) }, turnsLeft },
      { budget, signal: this.o.signal },
    );
  }

  /** Runs one turn's calls, independent ones together. */
  async run(calls: Extract<TaskTurn, { kind: "calls" }>): Promise<void> {
    await this.findPeople(calls.findPeople);
    await Promise.all([calls.searchThreads.length ? this.searchThreads(calls.searchThreads) : Promise.resolve(), this.readThread(calls.readThread)]);
  }
}
