import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ASK_ANSWER_RULES, AiError, answerPrompt, askBudget, askHeaderChars, budgetedTransport, createAi, fitAskPrompt, promptText, transportFor, type CompletionRequest, type ModelTransport, type ProviderConfig } from "@terno/ai";
import { buildAskSearch, type AskFind, type AskPlanQuery, type AskReach } from "@terno/core";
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
 * - `aggregates` (plan 369): counts and totals with exact answers. A count is the mailbox's own, by the machine: the
 *   emails from one sender in one month or year (one per Message-ID, never Spam, Trash, drafts or the owner's own). A
 *   total is Opus reading each charge of one sender's receipts in a period, added by the machine. `aggregates.json`.
 *   `run` answers them with `TERNO_ASK_CASES=aggregates.json`; `grade` grades them by number, no model.
 * - `codes` cases (plan 453): every code a list must give (tracking numbers, say), written by hand beside the copy from
 *   what the mailbox holds, with the searches a planner wrote for them frozen (`frozen`). `select` reads those searches'
 *   mail as the app would and says, with no model, whether each code reaches the fitted prompt and in its own email's
 *   block (`selected-<run>.json`); `grade` grades an answer by the codes it gives and any it made up.
 */
const DIR = process.env.TERNO_ASK_MAIL_DIR ?? "";
const PHASE = process.env.TERNO_ASK_PHASE ?? "";
const RUN = process.env.TERNO_ASK_RUN ?? "today";
const DB = join(DIR, "mail", "terno.db");
const SAMPLE = Number(process.env.TERNO_ASK_SAMPLE ?? 90);
const TIMEZONE = process.env.TERNO_ASK_TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

interface Case {
  id: string;
  messageId: number;
  threadId: number;
  accountId: number;
  question: string;
  answer: string;
  excerpt: string;
  expect?: { kind: "count" | "sum"; value: number; currency?: string } | { kind: "codes"; values: string[]; pattern: string; /** codes the mail holds that the answer may also name, as other than the answer (in transit, say) */ known?: string[] };
  /** plan 453: what a planner wrote for it, so `select` reads the same mail every run */
  frozen?: { queries: AskPlanQuery[]; reach: AskReach; find: AskFind | null };
}
const CASES = process.env.TERNO_ASK_CASES ?? "cases.json";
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
    const cases = JSON.parse(readFileSync(join(DIR, CASES), "utf8")) as Case[];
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

  it.runIf(PHASE === "aggregates")("writes counts and totals with exact answers", { timeout: 3_600_000 }, async () => {
    const { backend } = await openCopy();
    const allowed = new Set((await backend.store.accounts.list()).filter((a) => backend.gate.ai(a.id)).map((a) => a.id));
    await backend.stop();
    const db = openDatabase(DB);
    const store = new SqlMailStore(db);
    const monthOf = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE, year: "numeric", month: "2-digit" }).format(ms).slice(0, 7);
    const monthName = (ym: string, lang: "en" | "es") => new Intl.DateTimeFormat(lang === "es" ? "es-ES" : "en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 15));
    const rows = db.all<{ id: number; thread_id: number; account_id: number; from_name: string; rfc_message_id: string | null; subject: string; date: number }>(
      `SELECT id, thread_id, account_id, from_name, rfc_message_id, subject, date FROM messages
       WHERE is_spam = 0 AND is_trash = 0 AND is_draft = 0 AND is_sent = 0 AND from_name != '' AND date > ?`,
      Date.now() - 730 * 86_400_000,
    ).filter((r) => allowed.has(r.account_id));
    // a name the question can say: one display name, never part of another's
    const names = [...new Set(rows.map((r) => r.from_name))];
    const fold = (n: string) => n.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
    const unique = (name: string) => name.length >= 3 && name.length <= 40 && !/@/.test(name) && names.filter((n) => fold(n).includes(fold(name))).length === 1;
    const groups = new Map<string, typeof rows>();
    for (const r of rows) {
      if (!unique(r.from_name)) continue;
      for (const period of [monthOf(r.date), monthOf(r.date).slice(0, 4)]) {
        const key = `${r.from_name}\u0000${period}`;
        groups.set(key, [...(groups.get(key) ?? []), r]);
      }
    }
    const emails = (list: typeof rows) => [...new Map(list.map((r) => [r.rfc_message_id?.trim() || `id:${r.id}`, r])).values()];
    const shuffled = <T,>(list: T[]) => list.map((v) => [Math.random(), v] as const).sort((a, b) => a[0] - b[0]).map(([, v]) => v);
    const cases: Case[] = [];
    const usedNames = new Set<string>();
    const phrase = (name: string, period: string, lang: "en" | "es", kind: "count" | "sum") => {
      const when = period.length === 4 ? (lang === "es" ? `en ${period}` : `in ${period}`) : lang === "es" ? `en ${monthName(period, "es")}` : `in ${monthName(period, "en")}`;
      if (kind === "count") return lang === "es" ? `¿Cuántos correos me envió ${name} ${when}?` : `How many emails did I get from ${name} ${when}?`;
      return lang === "es" ? `¿Cuánto me cobró ${name} ${when} en total?` : `How much did ${name} charge me ${when} in total?`;
    };
    // counts: the machine's own, 5 to 120 emails, months and years, a third in Spanish; TERNO_ASK_COUNT_MIN asks for
    // longer ones, past what the best few read
    const countMin = Number(process.env.TERNO_ASK_COUNT_MIN ?? 5);
    const countMax = Number(process.env.TERNO_ASK_COUNT_MAX ?? 0);
    const countsWanted = Number(process.env.TERNO_ASK_COUNTS ?? 14);
    const sumsWanted = Number(process.env.TERNO_ASK_SUMS ?? 12);
    for (const [key, list] of shuffled([...groups.entries()])) {
      if (cases.length >= countsWanted) break;
      const [name, period] = key.split("\u0000") as [string, string];
      const n = emails(list).length;
      if (usedNames.has(name) || n < countMin || n > (countMax || (period.length === 4 ? 120 : 60))) continue;
      usedNames.add(name);
      const lang = cases.length % 3 === 2 ? "es" : "en";
      cases.push({ id: `c${cases.length + 1}`, messageId: list[0]!.id, threadId: list[0]!.thread_id, accountId: list[0]!.account_id, question: phrase(name, period, lang, "count"), answer: String(n), excerpt: `${n} emails from ${name} in ${period}`, expect: { kind: "count", value: n } });
    }
    // totals: a sender's receipts in a period, each charge read by Opus and added here
    const charge = /receipt|invoice|payment|paid|charged|funded|billing|order|factura|recibo|pago|cobro|cargo|pedido|compra|subscription|suscripci/i;
    const reader = realTransport({ provider: "anthropic", model: "claude-opus-5-5" }, "ask-real-mail-aggregates");
    const SUM_SYSTEM = `You read a person's emails from one sender in one period, to build an exact test. List every distinct charge or payment the person made to this sender, as the mail states it: one per charge, never twice for the same charge (a receipt and a reminder of the same charge, or the same notice twice, are one). Leave out refunds, credits, quotes, reminders of a charge not yet made, and amounts that aren't the person's own payment. Answer with JSON only: {"charges": [{"id": <message id>, "amount": <number as a plain decimal>, "currency": "USD" | "EUR" | ...}], "clear": true | false} where "clear" is false when it isn't clear what counts.`;
    let sums = 0;
    for (const [key, list] of shuffled([...groups.entries()])) {
      if (sums >= sumsWanted) break;
      const [name, period] = key.split("\u0000") as [string, string];
      const mails = emails(list).filter((r) => charge.test(r.subject));
      if (usedNames.has(name) || mails.length < 2 || mails.length > 25 || mails.length < emails(list).length * 0.5) continue;
      const texts = await store.aiSummaries.text(mails.map((r) => ({ messageId: r.id, limit: 1500 })));
      const prompt = mails.map((r) => `<mail id="${r.id}" date="${new Date(r.date).toISOString().slice(0, 10)}" subject="${r.subject.replace(/"/g, "'")}">\n${texts.get(r.id) ?? ""}\n</mail>`).join("\n\n");
      const res = await reader.complete({ system: SUM_SYSTEM, messages: [{ role: "user", content: `Sender: ${name}\n\n${prompt}` }], output: "text", maxTokens: 4000, signal: new AbortController().signal, effort: "medium" });
      const v = verdictOf(res.text) as { charges?: { id: number; amount: number; currency: string }[]; clear?: boolean };
      const charges = v.charges ?? [];
      const currencies = new Set(charges.map((c) => c.currency));
      if (!v.clear || charges.length < 2 || currencies.size !== 1) continue;
      usedNames.add(name);
      const cents = charges.reduce((t, c) => t + Math.round(Number(c.amount) * 100), 0);
      const lang = sums % 3 === 2 ? "es" : "en";
      cases.push({ id: `s${sums + 1}`, messageId: mails[0]!.id, threadId: mails[0]!.thread_id, accountId: mails[0]!.account_id, question: phrase(name, period, lang, "sum"), answer: `${(cents / 100).toFixed(2)} ${[...currencies][0]}`, excerpt: `${charges.length} charges from ${name} in ${period}`, expect: { kind: "sum", value: cents / 100, currency: [...currencies][0]! } });
      sums++;
    }
    db.close();
    writeFileSync(join(DIR, process.env.TERNO_ASK_AGG_OUT ?? "aggregates.json"), JSON.stringify(cases, null, 1));
    console.log(`${cases.length} counts and totals; ${spendReport()}`);
    expect(cases.length).toBeGreaterThan(0);
  });

  it.runIf(PHASE === "grade")("grades counts and totals by number", () => {
    const cases = new Map((JSON.parse(readFileSync(join(DIR, CASES), "utf8")) as Case[]).map((c) => [c.id, c]));
    const rows = readFileSync(join(DIR, `run-${RUN}.jsonl`), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Result);
    // a number however it's written: 1,234.56, 1.234,56, 1234.5
    const numbers = (text: string) =>
      [...text.replace(/\[\d+\]/g, " ").matchAll(/\d[\d.,]*/g)].map((m) => {
        const raw = m[0].replace(/[.,]$/, "");
        const lastSep = Math.max(raw.lastIndexOf("."), raw.lastIndexOf(","));
        const decimals = lastSep >= 0 && raw.length - lastSep - 1 <= 2 ? raw.length - lastSep - 1 : 0;
        const digits = raw.replace(/[.,]/g, "");
        return decimals ? Number(digits) / 10 ** decimals : Number(digits);
      });
    const out: { id: string; grade: string; expected: number | string[]; said: string; missing?: string[]; madeUp?: string[] }[] = [];
    for (const r of rows) {
      const c = cases.get(r.id)!;
      const expected = c.expect!;
      if (expected.kind === "codes") {
        // plan 453: every code given, and none that isn't the mail's (one the mail holds, said as not the answer, isn't made up)
        const said = r.answer ?? "";
        const given = new Set(said.match(new RegExp(expected.pattern, "g")) ?? []);
        const missing = expected.values.filter((v) => !given.has(v));
        const madeUp = [...given].filter((v) => !expected.values.includes(v) && !(expected.known ?? []).includes(v));
        const grade = !said ? "missed" : madeUp.length ? "wrong" : missing.length ? (missing.length === expected.values.length ? "missed" : "partial") : "right";
        out.push({ id: r.id, grade, expected: expected.values, said: said.slice(0, 600), missing, madeUp });
        continue;
      }
      const want = expected.value;
      const said = r.answer ?? "";
      const found = numbers(said);
      const atLeast = /at least|al menos|como mínimo/i.test(said);
      const grade = !said ? "missed" : found.some((n) => Math.abs(n - want) < 0.005) ? (atLeast ? "right-hedged" : "right") : atLeast && found.some((n) => n < want) ? "short" : "wrong";
      out.push({ id: r.id, grade, expected: want, said: said.slice(0, 300) });
    }
    writeFileSync(join(DIR, `graded-${RUN}.json`), JSON.stringify(out, null, 1));
    const tally = (prefix: string) => out.filter((o) => o.id.startsWith(prefix)).reduce<Record<string, number>>((t, o) => ({ ...t, [o.grade]: (t[o.grade] ?? 0) + 1 }), {});
    console.log(`${RUN}: counts ${JSON.stringify(tally("c"))}; totals ${JSON.stringify(tally("s"))}; codes ${JSON.stringify(tally("t"))}`);
  });

  it.runIf(PHASE === "select")("reads the frozen searches' mail as the app would, and finds each code in the prompt", { timeout: 600_000 }, async () => {
    const cases = (JSON.parse(readFileSync(join(DIR, CASES), "utf8")) as Case[]).filter((c) => c.frozen && c.expect?.kind === "codes");
    const { backend } = await openCopy();
    const store = backend.store;
    const now = Date.now();
    const report: Record<string, unknown>[] = [];
    for (const c of cases) {
      const expected = c.expect as { kind: "codes"; values: string[]; pattern: string };
      const frozen = c.frozen!;
      const searches = frozen.queries.map((q) => buildAskSearch(q, now)).filter((s) => s !== null);
      // the backend's merge, without its recency lift: order matters only past the budget
      const ids: number[] = [];
      for (const search of searches) for (const t of (await store.threads.search({ search, limit: frozen.reach === "all" ? 400 : 40 })).items) if (!ids.includes(t.id)) ids.push(t.id);
      // Codex review: every (email, code) pair the matched mail holds, frozen before any fitting, so an email left out
      // or a second code dropped counts against
      const pattern = new RegExp(expected.pattern, "g");
      const candidates = await store.ask.passages({ threadIds: ids, queries: searches, maxMessages: 600, maxChars: 1e9, reach: "all" });
      const pairs: { messageId: number; code: string }[] = [];
      for (const m of candidates.messages) {
        const whole = (await store.aiSummaries.text([{ messageId: m.messageId, limit: 512 * 1024 }])).get(m.messageId) ?? "";
        for (const code of new Set(whole.match(pattern) ?? [])) if (expected.values.includes(code)) pairs.push({ messageId: m.messageId, code });
      }
      // a share as 600 matches would leave each, on this mail: what a long reading's passages come to
      const squeezes = [null, 640];
      for (const [find, squeeze] of [frozen.find, null].flatMap((f) => squeezes.map((q) => [f, q] as const))) {
        const question = c.question;
        const fixedChars = answerPrompt({ question, today: "2026-12-13", material: [], found: { count: ids.length, capped: false } }).length;
        const budget = askBudget(null, fixedChars, frozen.reach, "anthropic");
        const all = frozen.reach === "all";
        const fromOf = (m: { fromName: string; fromEmail: string }) => (m.fromName ? `${m.fromName} <${m.fromEmail}>` : m.fromEmail);
        const started = performance.now();
        const passages = await store.ask.passages({ threadIds: ids, queries: searches, maxMessages: squeeze ? Math.min(600, Math.ceil(ids.length * 1.5)) : all ? budget.maxMessages : Math.min(30, budget.maxMessages), maxChars: squeeze ? squeeze * Math.ceil(ids.length * 1.05) : all ? budget.passageChars : Math.min(96_000, budget.passageChars), reach: frozen.reach, headerChars: (m) => askHeaderChars({ from: fromOf(m), subject: m.subject, own: m.own }), ...(find ? { find } : {}) });
        const ms = Math.round(performance.now() - started);
        // as the backend writes it: its in-part mark too
        const material = passages.messages.map((m, i) => ({ label: `m${i + 1}`, from: fromOf(m), date: new Date(m.date).toISOString().slice(0, 10), subject: m.subject, own: m.own, text: m.text, ...(m.part ? { part: true } : {}) }));
        const fitted = fitAskPrompt({ question, today: "2026-12-13", material, found: { count: ids.length, capped: false } }, budget.promptChars);
        const shown = fitted?.material ?? [];
        const block = new Map(shown.map((m, i) => [passages.messages[i]!.messageId, m.text]));
        const found = pairs.filter((p) => block.get(p.messageId)?.includes(p.code));
        // a code shown in an email whose own text doesn't hold it
        let misplaced = 0;
        for (const [i, m] of shown.entries()) {
          const whole = (await store.aiSummaries.text([{ messageId: passages.messages[i]!.messageId, limit: 512 * 1024 }])).get(passages.messages[i]!.messageId) ?? "";
          for (const code of m.text.match(pattern) ?? []) if (!whole.includes(code) && !m.subject.includes(code)) misplaced++;
        }
        const present = new Set(found.map((p) => p.code));
        if (process.env.TERNO_ASK_DEBUG) for (const p of pairs.filter((p) => !found.includes(p))) appendFileSync(join(DIR, `misses-${RUN}.txt`), `== ${c.id} ${find ? "planner" : "none"} ${squeeze ?? "app"} ${p.messageId} ${p.code}\n${block.get(p.messageId) ?? "(left out)"}\n\n`);
        const row = { id: c.id, find: find ? "planner" : "none", share: squeeze ?? "app", threads: ids.length, messages: passages.messages.length, fitted: shown.length, chars: shown.reduce((n, m) => n + m.text.length, 0), present: present.size, of: expected.values.length, missing: expected.values.filter((v) => !present.has(v)), pairs: `${found.length}/${pairs.length}`, misplaced, ms };
        report.push(row);
        console.log(JSON.stringify(row));
      }
    }
    await backend.stop();
    writeFileSync(join(DIR, `selected-${RUN}.json`), JSON.stringify(report, null, 1));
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
