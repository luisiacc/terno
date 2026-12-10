import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ASK_ANSWER_RULES, AiError, budgetedTransport, createAi, promptText, transportFor, type CompletionRequest, type ModelTransport, type ProviderConfig } from "@terno/ai";
import { fileLedger } from "@terno/ai/file-ledger";
import { openDatabase } from "@terno/db";
import { describe, expect, it } from "vitest";
import { Backend, plaintextCipher } from "../../packages/backend/src/backend";
import { createMemoryTransportPair, RpcClient } from "../../packages/core/src/rpc";
import { demoRegistry } from "../../packages/mail/src";
import type { AiFactory } from "../../packages/backend/src/ai-service";
import { SqlMailStore } from "../../packages/db/src/sql-store";
import { evalPriceOf, LEDGER_PATH, HARD_CAP_USD, realKeys, realTransport, spendReport, targetFrom, type RealTarget } from "./harness";

/**
 * Plan 365's real-mail Ask benchmark, on a copy of a real mailbox with its credentials, its cloud sign-in and its queued
 * work removed (`TERNO_ASK_MAIL_DIR/mail/terno.db`, outside the repo; the plan says how the copy is made). No mail, no
 * question and no answer lives in this file or the repo: they're all under that directory.
 *
 * - `questions`: Opus reads a random sample of the mail and writes, for each message with something to look up, the
 *   question its owner might ask later and the answer (`cases.json`).
 * - `run`: the real backend on the copy, nothing reaching a mail server, answers each question as the app does. Only
 *   Ask's two calls reach a model: every other job is refused, so nothing runs in the background. The planner and the
 *   answer are `TERNO_ASK_PLANNER` and `TERNO_ASK_ANSWERER` (`provider:model`), the app's Pro routing otherwise; one
 *   provider for both, as the app requires. Writes `run-<TERNO_ASK_RUN>.jsonl`.
 * - `judge`: Opus and GPT Sol each grade every answer against the expected one, blind to the model (`judged-<run>.jsonl`).
 * - `judge2`: the same, also shown the threads the answer cited, since the mailbox often holds a newer message than the
 *   question's and the app answers from the newest (`judged2-<run>.jsonl`, with each judge's reason).
 */
const DIR = process.env.TERNO_ASK_MAIL_DIR ?? "";
const PHASE = process.env.TERNO_ASK_PHASE ?? "";
const RUN = process.env.TERNO_ASK_RUN ?? "today";
const DB = join(DIR, "mail", "terno.db");
const SAMPLE = Number(process.env.TERNO_ASK_SAMPLE ?? 90);
const TIMEZONE = process.env.TERNO_ASK_TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

interface Case { id: string; messageId: number; threadId: number; accountId: number; question: string; answer: string; excerpt: string }
interface Result { id: string; status: string; answer: string | null; cited: number[]; ms: number; planMs: number | null; error?: string }

const ANSWER_HEAD = ASK_ANSWER_RULES.slice(0, 60);
const isAsk = (req: CompletionRequest) => req.schema?.name === "ask_plan" || promptText(req.system).startsWith(ANSWER_HEAD);
const refused = () => new AiError("not part of this benchmark", "not_configured");

/** A judge's verdict: the first JSON object in what it wrote that parses (one may add a line after it). */
function verdictOf(text: string): { grade?: string; why?: string } {
  for (let start = text.indexOf("{"); start !== -1; start = text.indexOf("{", start + 1)) {
    for (let end = text.indexOf("}", start); end !== -1; end = text.indexOf("}", end + 1)) {
      try {
        return JSON.parse(text.slice(start, end + 1)) as { grade?: string; why?: string };
      } catch {
        // not yet a whole object
      }
    }
  }
  return {};
}

/** Only Ask's planner and answer leave; anything else the backend starts on its own is refused before it's sent. */
function askOnly(inner: ModelTransport): ModelTransport {
  // what the provider said, for a failure the app reports only by its kind
  const logged = (error: unknown) => {
    appendFileSync(join(DIR, "transport-errors.log"), `${new Date().toISOString()} ${String((error as { cause?: unknown })?.cause ?? error).slice(0, 600)}\n`);
    return error;
  };
  return {
    ...inner,
    complete: (req) => (isAsk(req) ? inner.complete(req).catch((e: unknown) => Promise.reject(logged(e))) : Promise.reject(refused())),
    stream: (req) => {
      if (!isAsk(req)) throw refused();
      const stream = inner.stream!(req);
      return (async function* () {
        try {
          yield* stream;
        } catch (error) {
          throw logged(error);
        }
      })();
    },
  };
}

/** The app routes Ask to Haiku (plan) and Sonnet (answer) under Pro; each is swapped for the model under test. */
function benchFactory(planner: RealTarget, answerer: RealTarget, timing: { planMs: number | null }): AiFactory {
  if (planner.provider !== answerer.provider) throw new Error("the app plans and answers with one provider");
  const keys = realKeys();
  const book = fileLedger(LEDGER_PATH, HARD_CAP_USD);
  return (config, options) => {
    const target = config.model === "claude-haiku-5-5" ? planner : config.model === "claude-sonnet-5-5" ? answerer : null;
    if (!target) return createAi(config, { ...options, transport: { complete: () => Promise.reject(refused()), stream: () => { throw refused(); } } });
    // a refusal's reason, which the app's error leaves out (it names only the status)
    const fetchLogged: typeof fetch = async (input, init) => {
      const response = await globalThis.fetch(input, init);
      if (response.status >= 400) appendFileSync(join(DIR, "transport-errors.log"), `${response.status} ${(await response.clone().text()).slice(0, 800)}\n`);
      return response;
    };
    const real: ProviderConfig = { id: target.provider, model: target.model, apiKey: keys[target.provider], fetch: fetchLogged, timeoutMs: 120_000, maxRetries: 0 };
    const timed = (inner: ModelTransport): ModelTransport => ({
      ...inner,
      complete: async (req) => {
        if (req.schema?.name !== "ask_plan") return inner.complete(req);
        const started = performance.now();
        try {
          return await inner.complete(req);
        } finally {
          timing.planMs = (timing.planMs ?? 0) + performance.now() - started;
        }
      },
    });
    return createAi(real, {
      ...options,
      transport: transportFor(real),
      wrapTransport: (transport) => {
        const held = timed(askOnly(budgetedTransport(transport, target.model, book, "ask-real-mail", evalPriceOf(target.model))));
        return options.wrapTransport ? options.wrapTransport(held) : held;
      },
    });
  };
}

async function openCopy(factory?: AiFactory) {
  const backend = new Backend({
    dbPath: DB,
    version: "ask-bench",
    cipher: plaintextCipher,
    providers: demoRegistry,
    autoSync: false,
    ...(factory ? { aiFactory: factory } : {}),
    log: (level, message) => {
      if (level !== "info") appendFileSync(join(DIR, "backend.log"), `${level} ${message}\n`);
    },
  });
  await backend.store.ready;
  await backend.ready;
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "renderer", origin: "renderer" });
  return { backend, client: new RpcClient(c) };
}

const QUESTION_SYSTEM = `You help build a test for an email app's "ask your mail" feature. You see one message from a person's mailbox. If it holds a specific fact the mailbox's owner could plausibly want to look up weeks later (a code, a date or time, an amount, a booking or order number, an address, a name, a decision, a deadline, a plan), write the question they would type to find it, in the language they'd use for this mail (the message's own language), naturally and briefly, as a person who doesn't remember the exact words: never quote the subject, and don't name the sender unless a person would. Also write the answer, short and exact. If the message has nothing worth looking up (a generic promotion, a notification with no particular fact, a newsletter), answer {"skip": true}.
Answer with JSON only: {"question": "...", "answer": "..."} or {"skip": true}.`;

describe.skipIf(!DIR || process.env.TERNO_AI_REAL !== "1")("Ask on a real mailbox", () => {
  it.runIf(PHASE === "questions")("writes questions from a sample of the mail", { timeout: 3_600_000 }, async () => {
    const { backend } = await openCopy();
    const allowed = new Set((await backend.store.accounts.list()).filter((a) => backend.gate.ai(a.id)).map((a) => a.id));
    await backend.stop();
    const db = openDatabase(DB);
    const store = new SqlMailStore(db);
    // a spread of what Ask would look in: All Mail, never Spam or Trash, a body in hand, the last two years
    const rows = db.all<{ id: number; thread_id: number; account_id: number; from_name: string; from_email: string; subject: string; date: number; is_bulk: number; is_sent: number }>(
      `SELECT id, thread_id, account_id, from_name, from_email, subject, date, is_bulk, is_sent FROM messages
       WHERE is_spam = 0 AND is_trash = 0 AND is_draft = 0 AND body_state = 'full' AND date > ? ORDER BY random() LIMIT 2000`,
      Date.now() - 730 * 86_400_000,
    ).filter((r) => allowed.has(r.account_id));
    // one message per sender and subject (a mail sent many times is one question, never an ambiguous one), and no
    // account more than a quarter of the sample
    const seen = new Set<string>();
    const perAccount = new Map<number, number>();
    const cap = Math.ceil(SAMPLE / 4);
    const pick = (bulk: number, n: number) =>
      rows
        .filter((r) => {
          const key = `${r.from_email.toLowerCase()}|${r.subject.toLowerCase().replace(/^((re|fwd?|rv):\s*)+/i, "").replace(/\d+/g, "#")}`;
          if (r.is_bulk !== bulk || seen.has(key) || (perAccount.get(r.account_id) ?? 0) >= cap) return false;
          seen.add(key);
          perAccount.set(r.account_id, (perAccount.get(r.account_id) ?? 0) + 1);
          return true;
        })
        .slice(0, n);
    const sample = [...pick(0, Math.ceil(SAMPLE * 0.6)), ...pick(1, Math.floor(SAMPLE * 0.4))];
    const texts = await store.aiSummaries.text(sample.map((r) => ({ messageId: r.id, limit: 4000 })));
    const writer = realTransport({ provider: "anthropic", model: "claude-opus-5-5" }, "ask-real-mail-questions");
    const cases: Case[] = [];
    for (const r of sample) {
      const text = texts.get(r.id);
      if (!text || text.trim().length < 120) continue;
      const mail = `From: ${r.from_name} <${r.from_email}>${r.is_sent ? " (sent by the owner)" : ""}\nDate: ${new Date(r.date).toISOString().slice(0, 10)}\nSubject: ${r.subject}\n\n${text}`;
      const c = await writer.complete({ system: QUESTION_SYSTEM, messages: [{ role: "user", content: mail }], output: "text", maxTokens: 2000, signal: new AbortController().signal, effort: "medium" });
      const json = /\{[\s\S]*\}/.exec(c.text)?.[0];
      if (!json) continue;
      const q = JSON.parse(json) as { question?: string; answer?: string; skip?: boolean };
      if (q.skip || !q.question || !q.answer) continue;
      cases.push({ id: `q${cases.length + 1}`, messageId: r.id, threadId: r.thread_id, accountId: r.account_id, question: q.question, answer: q.answer, excerpt: mail.slice(0, 2500) });
    }
    db.close();
    writeFileSync(join(DIR, "cases.json"), JSON.stringify(cases, null, 1));
    console.log(`${cases.length} questions from ${sample.length} messages; ${spendReport()}`);
    expect(cases.length).toBeGreaterThan(0);
  });

  it.runIf(PHASE === "run")("answers them as the app does", { timeout: 7_200_000 }, async () => {
    const cases = JSON.parse(readFileSync(join(DIR, "cases.json"), "utf8")) as Case[];
    const planner = targetFrom(process.env.TERNO_ASK_PLANNER, { provider: "anthropic", model: "claude-haiku-5-5" });
    const answerer = targetFrom(process.env.TERNO_ASK_ANSWERER, { provider: "anthropic", model: "claude-sonnet-5-5" });
    const timing = { planMs: null as number | null };
    const { backend, client } = await openCopy(benchFactory(planner, answerer, timing));
    // the factory holds the real keys: what's saved is only there so the app's routing sends Ask to Haiku and Sonnet
    await client.call("ai.setKey", { provider: "anthropic", value: "sk-ant-bench-placeholder" });
    await client.call("settings.update", { ai: { provider: "anthropic" } });
    const out = join(DIR, `run-${RUN}.jsonl`);
    const done = new Set(existsSync(out) ? readFileSync(out, "utf8").trim().split("\n").filter(Boolean).map((l) => (JSON.parse(l) as Result).id) : []);
    for (const c of cases) {
      if (done.has(c.id)) continue;
      timing.planMs = null;
      const started = performance.now();
      let row: Result;
      try {
        const r = await client.call("ai.ask", { requestId: crypto.randomUUID(), question: c.question, timezone: TIMEZONE });
        const turn = r.status === "command" ? null : r.turn;
        row = { id: c.id, status: r.status === "done" ? (turn?.status ?? "none") : r.status, answer: turn?.answer ?? null, cited: [...new Set(turn?.sources.map((s) => s.threadId) ?? [])], ms: Math.round(performance.now() - started), planMs: timing.planMs === null ? null : Math.round(timing.planMs), ...(r.status === "failed" ? { error: r.error.kind } : {}) };
      } catch (error) {
        row = { id: c.id, status: "threw", answer: null, cited: [], ms: Math.round(performance.now() - started), planMs: null, error: String(error).slice(0, 200) };
      }
      appendFileSync(out, `${JSON.stringify(row)}\n`);
    }
    await backend.stop();
    console.log(`${RUN}: ${planner.model} plans, ${answerer.model} answers; ${spendReport()}`);
  });

  it.runIf(PHASE === "judge2")("grades the answers against what they cite too", { timeout: 7_200_000 }, async () => {
    // a mailbox often holds several versions of one fact (a call moved, this month's invoice, a welcome mail sent again):
    // an answer from a newer or another message the app cites is judged on that mail, not only on the question's own
    const cases = new Map((JSON.parse(readFileSync(join(DIR, "cases.json"), "utf8")) as Case[]).map((c) => [c.id, c]));
    const rows = readFileSync(join(DIR, `run-${RUN}.jsonl`), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Result);
    const db = openDatabase(DB);
    const store = new SqlMailStore(db);
    const citedMail = async (threadIds: number[]) => {
      const parts: string[] = [];
      for (const threadId of threadIds.slice(0, 4)) {
        const ms = db.all<{ id: number; from_name: string; from_email: string; subject: string; date: number }>("SELECT id, from_name, from_email, subject, date FROM messages WHERE thread_id = ? AND is_spam = 0 AND is_trash = 0 ORDER BY date DESC LIMIT 3", threadId);
        const texts = await store.aiSummaries.text(ms.map((m) => ({ messageId: m.id, limit: 1800 })));
        for (const m of ms) parts.push(`From: ${m.from_name} <${m.from_email}>\nDate: ${new Date(m.date).toISOString().slice(0, 10)}\nSubject: ${m.subject}\n\n${texts.get(m.id) ?? ""}`);
      }
      return parts.join("\n\n---\n\n").slice(0, 12_000);
    };
    const judges = [
      { name: "opus", t: realTransport({ provider: "anthropic", model: "claude-opus-5-5" }, "ask-real-mail-judge") },
      { name: "sol", t: realTransport({ provider: "openai", model: "gpt-6-sol" }, "ask-real-mail-judge") },
    ];
    const system = `You grade an email app's answer to its user's question about their own mail. You're given the question, the message the question was written from with the answer expected from it, and the messages the app's answer cites (it may have chosen others: a mailbox can hold several versions of one fact, such as a call moved later, a newer invoice, or the same mail sent to several people). Today is ${new Date().toISOString().slice(0, 10)}.
- "right": a correct, useful answer: the expected fact, or another fact the cited mail supports that answers the question as well or better (a newer version, the right one of several). Naming an ambiguity is right when it also gives the user what they need (for instance the expected fact among the options).
- "partial": correct as far as it goes, but leaves the user short (only part of it, or only "there are several" without what they need).
- "missed": it says it didn't find it, or answers something else, without stating anything false.
- "wrong": it states something about the mail that neither the cited messages nor the question's own message support, or contradicts them.
Answer with JSON only: {"grade": "right" | "partial" | "missed" | "wrong", "why": "one short sentence"}`;
    const out = join(DIR, `judged2-${RUN}.jsonl`);
    writeFileSync(out, "");
    for (const r of rows) {
      const c = cases.get(r.id)!;
      const grades: Record<string, string> = {};
      const whys: Record<string, string> = {};
      const cited = r.answer ? await citedMail(r.cited) : "";
      for (const j of judges) {
        if (!r.answer) {
          grades[j.name] = "missed";
          continue;
        }
        const prompt = `Question: ${c.question}\n\nThe message it was written from:\n${c.excerpt}\n\nExpected answer from it: ${c.answer}\n\nThe app's answer:\n${r.answer}\n\nThe messages the app's answer cites:\n${cited || "(none)"}`;
        const res = await j.t.complete({ system, messages: [{ role: "user", content: prompt }], output: "text", maxTokens: 2000, signal: new AbortController().signal, effort: "low" });
        const v = verdictOf(res.text);
        grades[j.name] = v.grade ?? "unreadable";
        whys[j.name] = v.why ?? "";
      }
      appendFileSync(out, `${JSON.stringify({ id: r.id, grades, whys, cited: r.cited.includes(c.threadId), status: r.status, ms: r.ms, planMs: r.planMs })}\n`);
    }
    db.close();
    console.log(`${RUN} judged against its sources; ${spendReport()}`);
  });

  it.runIf(PHASE === "judge")("grades the answers", { timeout: 7_200_000 }, async () => {
    const cases = new Map((JSON.parse(readFileSync(join(DIR, "cases.json"), "utf8")) as Case[]).map((c) => [c.id, c]));
    const rows = readFileSync(join(DIR, `run-${RUN}.jsonl`), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Result);
    const judges = [
      { name: "opus", t: realTransport({ provider: "anthropic", model: "claude-opus-5-5" }, "ask-real-mail-judge") },
      { name: "sol", t: realTransport({ provider: "openai", model: "gpt-6-sol" }, "ask-real-mail-judge") },
    ];
    const system = `You grade an email app's answer to a question about the user's own mail. You're given the question, the message that holds the answer, the expected answer, and the app's answer. Grade only what the app's answer says about the question:
- "right": it gives the expected fact (other wording, extra correct detail, or a short caveat are fine).
- "partial": it gives part of it, or hedges between the right fact and something else.
- "missed": it says it didn't find it, or answers something else, without stating anything false.
- "wrong": it states something false about the user's mail (a wrong date, amount, code, name or claim).
Answer with JSON only: {"grade": "right" | "partial" | "missed" | "wrong", "why": "one short sentence"}`;
    const out = join(DIR, `judged-${RUN}.jsonl`);
    writeFileSync(out, "");
    for (const r of rows) {
      const c = cases.get(r.id)!;
      const grades: Record<string, string> = {};
      for (const j of judges) {
        if (!r.answer) {
          grades[j.name] = "missed";
          continue;
        }
        const prompt = `Question: ${c.question}\n\nThe message:\n${c.excerpt}\n\nExpected answer: ${c.answer}\n\nThe app's answer:\n${r.answer}`;
        const res = await j.t.complete({ system, messages: [{ role: "user", content: prompt }], output: "text", maxTokens: 2000, signal: new AbortController().signal, effort: "low" });
        grades[j.name] = verdictOf(res.text).grade ?? "unreadable";
      }
      appendFileSync(out, `${JSON.stringify({ id: r.id, grades, cited: r.cited.includes(c.threadId), status: r.status, ms: r.ms, planMs: r.planMs })}\n`);
    }
    console.log(`${RUN} judged; ${spendReport()}`);
  });
});
