import { createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { AI_GUARD_MICROS } from "@terno/cloud-protocol";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { requestIdFor } from "../src/relay/request-id";
import { sseMeter } from "../src/relay/usage";
import { proAccount, startWorker, statements, type Harness, type ProAccount } from "./harness";

// Plan 305: what Terno AI costs, kept as totals as each request ends; no content, no row per request kept.
const TOKEN = "admin-token-for-tests-0123456789abcdefghij";
const DAY = 86_400_000;
let h: Harness;
beforeAll(async () => (h = await startWorker({ vars: { ADMIN_TOKEN: TOKEN } })));
afterAll(() => h.dispose());
beforeEach(() => {
  h.upstreamCalls.length = 0;
});

const PROMPT = "CANARY-prompt-zebra-4411";
const ANSWER = "CANARY-answer-okapi-9902";
const KEY = "CANARYKEY-wombat-123456";

const body = (o: Record<string, unknown> = {}) => ({ model: "claude-sonnet-5-5", max_tokens: 1000, messages: [{ role: "user", content: `Summarize: ${PROMPT}` }], ...o });
const ask = (pro: ProAccount, headers: Record<string, string> = {}, b: unknown = body()) => h.post("/v1/ai/anthropic/v1/messages", b, undefined, { "x-api-key": pro.credential, "anthropic-version": "2023-06-01", ...headers });
const answer = (usage: Record<string, number> | null = { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 300, cache_creation_input_tokens: 100 }) =>
  h.setUpstream(() => Response.json({ content: [{ type: "text", text: ANSWER }], ...(usage ? { usage } : {}) }));
const month = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 7);

type Row = Record<string, number | string | null>;
const rows = async (sql: string, ...args: unknown[]) => (await h.db.prepare(sql).bind(...args).all<Row>()).results;
const one = async (sql: string, ...args: unknown[]) => (await rows(sql, ...args))[0] ?? null;
/** what the totals hold for an account: per feature/model/outcome, the user's month, and everyone's */
const totals = async (accountId: string) => ({
  detail: await rows("SELECT feature, upstream, model, outcome, requests, refused, metered, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_micros, timed FROM ai_usage WHERE account_id = ? ORDER BY feature, outcome", accountId),
  user: await one("SELECT requests, refused, metered, cost_micros FROM ai_usage_users WHERE account_id = ? AND month = ?", accountId, month()),
});
/** waits for what the relay does after answering (waitUntil) */
const until = async (check: () => Promise<boolean>) => {
  const end = Date.now() + 3_000;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe("plan 305: recording, with no content", () => {
  it("a JSON answer adds its feature, observed tokens, cost, outcome and timing to all three totals", async () => {
    const pro = await proAccount(h, "record@example.com");
    answer();
    const everyone = () => one("SELECT COALESCE(SUM(requests), 0) AS requests, COALESCE(SUM(metered), 0) AS metered, COALESCE(SUM(input_tokens), 0) AS input, COALESCE(SUM(cost_micros), 0) AS cost FROM ai_usage_totals WHERE month = ? AND feature = 'summary'", month());
    const before = (await everyone())!;
    const res = await ask(pro, { "x-terno-feature": "summary" });
    expect(res.status).toBe(200);
    await res.text();
    const row = await one("SELECT feature, outcome, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, first_byte_ms, settled_micros FROM ai_ledger WHERE account_id = ?", pro.accountId);
    expect(row).toMatchObject({ feature: "summary", outcome: "ok", input_tokens: 1000, output_tokens: 200, cache_read_tokens: 300, cache_write_tokens: 100 });
    expect(row!.first_byte_ms).toBeGreaterThanOrEqual(0);
    // sonnet: 1000 × 2 + 200 × 10 + 300 × 0.1 + 100 × 2.5
    const cost = 4280;
    expect(row!.settled_micros).toBe(cost);
    const t = await totals(pro.accountId);
    expect(t.detail).toEqual([{ feature: "summary", upstream: "anthropic", model: "claude-sonnet-5-5", outcome: "ok", requests: 1, refused: 0, metered: 1, input_tokens: 1000, output_tokens: 200, cache_read_tokens: 300, cache_write_tokens: 100, cost_micros: cost, timed: 1 }]);
    expect(t.user).toEqual({ requests: 1, refused: 0, metered: 1, cost_micros: cost });
    // Codex review #12: everyone's totals moved by exactly this request
    const after = (await everyone())!;
    expect([Number(after.requests) - Number(before.requests), Number(after.metered) - Number(before.metered), Number(after.input) - Number(before.input), Number(after.cost) - Number(before.cost)]).toEqual([1, 1, 1000, cost]);
  });

  it("a stream's usage, read as it passes, is recorded the same way", async () => {
    const pro = await proAccount(h, "record-stream@example.com");
    const enc = new TextEncoder();
    const events = [
      `event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":500,"output_tokens":1,"cache_read_input_tokens":40,"cache_creation_input_tokens":0}}}\n\n`,
      `event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"${ANSWER}"}}\n\n`,
      `event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":80}}\n\n`,
    ];
    h.setUpstream(() => new Response(new ReadableStream({ start: (c) => (events.forEach((e) => c.enqueue(enc.encode(e))), c.close()) }), { headers: { "content-type": "text/event-stream" } }));
    const res = await ask(pro, { "x-terno-feature": "writing" }, body({ stream: true }));
    await res.text();
    await until(async () => (await totals(pro.accountId)).detail.length > 0);
    expect((await totals(pro.accountId)).detail).toEqual([expect.objectContaining({ feature: "writing", outcome: "ok", metered: 1, input_tokens: 500, output_tokens: 80, cache_read_tokens: 40 })]);
  });

  it("2026-12-07 (Codex): a delta's null counter keeps the last one seen, and a later delta keeps an earlier delta's", () => {
    const meter = sseMeter("anthropic");
    const enc = new TextEncoder();
    for (const event of [
      `data: {"type":"message_start","message":{"usage":{"input_tokens":500,"output_tokens":1,"cache_read_input_tokens":40,"cache_creation_input_tokens":0}}}\n\n`,
      `data: {"type":"message_delta","delta":{},"usage":{"input_tokens":null,"output_tokens":10,"cache_read_input_tokens":60,"cache_creation_input_tokens":null}}\n\n`,
      `data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":80}}\n\n`,
    ])
      meter.push(enc.encode(event));
    expect(meter.final()).toEqual({ input: 500, output: 80, cacheRead: 60, cacheWrite: 0 });
  });

  it("nothing of the prompt, the answer, the retry key or an unlisted feature header is stored anywhere", async () => {
    const pro = await proAccount(h, "canary@example.com");
    answer();
    await (await ask(pro, { "idempotency-key": KEY, "x-terno-feature": "summary" })).text();
    await (await ask(pro, { "x-terno-feature": "CANARY<script>feature" })).text();
    const tables = (await rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'")).map((r) => r.name as string);
    expect(tables).toEqual(expect.arrayContaining(["ai_ledger", "ai_usage", "ai_usage_users", "ai_usage_totals", "ai_spend"]));
    const dump = JSON.stringify(await Promise.all(tables.map((t) => rows(`SELECT * FROM "${t}"`))));
    for (const canary of [PROMPT, ANSWER, KEY, "CANARY<script>", "wombat"]) expect(dump, canary).not.toContain(canary);
    // and the provider never saw the header
    for (const call of h.upstreamCalls) expect(Object.keys(call.headers)).not.toContain("x-terno-feature");
  });
});

describe("plan 305: the feature header's list", () => {
  it("a listed job is kept; unknown, too long, markup or missing is 'other'; the request is answered every time", async () => {
    const pro = await proAccount(h, "allowlist@example.com");
    answer();
    const sent: (string | null)[] = ["dated", "bogus", "summary".repeat(10), "<b>", "", null, "Summary"];
    for (const f of sent) {
      const res = await ask(pro, f === null ? {} : { "x-terno-feature": f });
      expect(res.status, String(f)).toBe(200);
      await res.text();
    }
    const got = await rows("SELECT feature, requests FROM ai_usage WHERE account_id = ? ORDER BY feature", pro.accountId);
    expect(got).toEqual([
      { feature: "dated", requests: 1 },
      { feature: "other", requests: 6 },
    ]);
  });
});

describe("plan 305: how a request ended", () => {
  it("a provider error costs nothing; an answer without usage is charged its maximum and records no tokens", async () => {
    const pro = await proAccount(h, "outcomes@example.com");
    h.setUpstream(() => Response.json({ type: "error", error: { type: "overloaded_error" } }, { status: 529 }));
    await (await ask(pro, { "x-terno-feature": "reply" })).text();
    answer(null);
    await (await ask(pro, { "x-terno-feature": "reply" })).text();
    const detail = (await totals(pro.accountId)).detail;
    expect(detail.find((r) => r.outcome === "provider_error")).toMatchObject({ requests: 1, metered: 0, cost_micros: 0, timed: 1 });
    const noUsage = detail.find((r) => r.outcome === "no_usage")!;
    expect(noUsage).toMatchObject({ requests: 1, metered: 0, input_tokens: 0, output_tokens: 0 });
    expect(noUsage.cost_micros).toBeGreaterThan(0);
  });

  it("a reservation a lost Worker left is settled by the sweep as lost, at its maximum", async () => {
    const pro = await proAccount(h, "lost@example.com");
    answer();
    await (await ask(pro)).text();
    const { period } = (await one("SELECT period FROM ai_ledger WHERE account_id = ?", pro.accountId)) as { period: string };
    await h.db
      .prepare("INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at, feature) VALUES (?, ?, 'lost-row-000000000000000000000000', 'anthropic', 'claude-sonnet-5-5', 1, 7000, 0, 'dispatched', ?, 'filter')")
      .bind(pro.accountId, period, Date.now() - 12 * 60_000)
      .run();
    await (await ask(pro)).text();
    await until(async () => (await totals(pro.accountId)).detail.some((r) => r.outcome === "lost"));
    expect((await totals(pro.accountId)).detail.find((r) => r.outcome === "lost")).toMatchObject({ feature: "filter", requests: 1, cost_micros: 7000, metered: 0, timed: 0 });
  });

  it("the guard's final refusal is counted as refused, never as a call", async () => {
    const pro = await proAccount(h, "refused@example.com");
    const sub = (await one("SELECT period_start, period_end FROM subscriptions WHERE id = ?", pro.subscriptionId)) as { period_start: number; period_end: number };
    await h.db
      .prepare("INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at, settled_at) VALUES (?, ?, 'spent-000000000000000000000000000', 'anthropic', 'claude-sonnet-5-5', 1, 0, ?, 'settled', ?, ?)")
      .bind(pro.accountId, `${pro.subscriptionId}:${sub.period_start}-${sub.period_end}`, AI_GUARD_MICROS, Date.now(), Date.now())
      .run();
    answer();
    const res = await ask(pro, { "x-terno-feature": "ask" });
    expect(((await res.json()) as { error: string }).error).toBe("ai_guard");
    await until(async () => (await totals(pro.accountId)).detail.some((r) => r.outcome === "refused"));
    expect((await totals(pro.accountId)).detail.find((r) => r.outcome === "refused")).toMatchObject({ feature: "ask", requests: 0, refused: 1, cost_micros: 0 });
    expect((await totals(pro.accountId)).user).toMatchObject({ requests: 1, refused: 1, cost_micros: AI_GUARD_MICROS });
    expect(h.upstreamCalls).toHaveLength(0);
  });
});

describe("plan 305: totals outlive the ledger's rows", () => {
  it("a finished row goes after a day; the totals and the period's spend stay, and the guard still counts it", async () => {
    const pro = await proAccount(h, "outlive@example.com");
    const sub = (await one("SELECT period_start, period_end FROM subscriptions WHERE id = ?", pro.subscriptionId)) as { period_start: number; period_end: number };
    const period = `${pro.subscriptionId}:${sub.period_start}-${sub.period_end}`;
    const twoDays = Date.now() - 2 * DAY;
    // the whole guard spent two days ago, in this period
    await h.db
      .prepare("INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at, settled_at, feature, outcome) VALUES (?, ?, 'old-000000000000000000000000000000', 'anthropic', 'claude-sonnet-5-5', 1, 0, ?, 'settled', ?, ?, 'reply', 'ok')")
      .bind(pro.accountId, period, AI_GUARD_MICROS, twoDays, twoDays)
      .run();
    const before = await totals(pro.accountId);
    answer();
    // refused: the sweep on the way clears the old row, and the spend it leaves is still the whole guard
    for (let i = 0; i < 2; i++) expect(((await (await ask(pro)).json()) as { error: string }).error).toBe("ai_guard");
    expect(await rows("SELECT request_id FROM ai_ledger WHERE account_id = ?", pro.accountId)).toEqual([]);
    expect(await one("SELECT settled_micros FROM ai_spend WHERE account_id = ? AND period = ?", pro.accountId, period)).toEqual({ settled_micros: AI_GUARD_MICROS });
    const after = await totals(pro.accountId);
    expect(after.detail.find((r) => r.outcome === "ok")).toEqual(before.detail.find((r) => r.outcome === "ok"));
  });

  it("a recent finished row stays (a retry within the day is still told it was answered)", async () => {
    const pro = await proAccount(h, "recent@example.com");
    answer();
    await (await ask(pro, { "idempotency-key": "recent-retry-key-0001" })).text();
    await h.db.prepare("UPDATE ai_ledger SET created_at = ? WHERE account_id = ?").bind(Date.now() - 20 * 60 * 60_000, pro.accountId).run();
    await (await ask(pro)).text();
    const again = await ask(pro, { "idempotency-key": "recent-retry-key-0001" });
    expect([again.status, await again.json()]).toEqual([409, { error: "already_processed" }]);
  });
});

describe("plan 305, Codex review #3: an idle account's lost attempt", () => {
  it("a day-old dispatched row, retried, is settled as lost and kept: the retry is told it was answered, never sent again", async () => {
    const pro = await proAccount(h, "idle-lost@example.com");
    const sub = (await one("SELECT period_start, period_end FROM subscriptions WHERE id = ?", pro.subscriptionId)) as { period_start: number; period_end: number };
    await h.db
      .prepare("INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at, feature) VALUES (?, ?, ?, 'anthropic', 'claude-sonnet-5-5', 1, 5000, 0, 'dispatched', ?, 'reply')")
      .bind(pro.accountId, `${pro.subscriptionId}:${sub.period_start}-${sub.period_end}`, await requestIdFor("idle-retry-key-0001"), Date.now() - 2 * DAY)
      .run();
    answer();
    const again = await ask(pro, { "idempotency-key": "idle-retry-key-0001" });
    expect([again.status, await again.json()]).toEqual([409, { error: "already_processed" }]);
    expect(h.upstreamCalls).toHaveLength(0);
    expect((await totals(pro.accountId)).detail).toEqual([expect.objectContaining({ outcome: "lost", requests: 1, cost_micros: 5000 })]);
  });
});

describe("plan 305, Codex review #2: the migration on a ledger that has rows", () => {
  it("adds what's settled to the totals, lets the finished rows (and their raw retry keys) go, and keeps the period's spend", () => {
    const dir = new URL("../migrations/", import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    const db = new DatabaseSync(":memory:");
    const run = (f: string) => statements(readFileSync(new URL(f, dir), "utf8")).forEach((s) => db.exec(s));
    files.filter((f) => f < "0004").forEach(run);
    const at = Date.UTC(2026, 10, 20);
    db.exec(`INSERT INTO accounts (id, email, created_at) VALUES ('a1', 'a1@example.com', ${at})`);
    db.exec(`INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at, settled_at) VALUES
      ('a1', 'p1', 'stainless-node-retry-raw-key', 'anthropic', 'claude-sonnet-5-5', 1, 0, 700, 'settled', ${at}, ${at}),
      ('a1', 'p1', 'second-raw-key-000000', 'anthropic', 'claude-sonnet-5-5', 1, 0, 300, 'settled', ${at}, ${at}),
      ('a1', 'p1', 'in-flight-raw-key-0000', 'anthropic', 'claude-sonnet-5-5', 1, 900, 0, 'dispatched', ${at}, NULL)`);
    files.filter((f) => f >= "0004").forEach(run);
    expect(db.prepare("SELECT request_id, state FROM ai_ledger").all()).toEqual([{ request_id: "in-flight-raw-key-0000", state: "dispatched" }]);
    expect(db.prepare("SELECT settled_micros, in_flight_micros FROM ai_spend WHERE account_id = 'a1'").get()).toEqual({ settled_micros: 1000, in_flight_micros: 900 });
    expect(db.prepare("SELECT month, feature, outcome, requests, cost_micros FROM ai_usage").all()).toEqual([{ month: "2026-11", feature: "other", outcome: "unknown", requests: 2, cost_micros: 1000 }]);
    expect(db.prepare("SELECT users FROM ai_usage_months WHERE month = '2026-11'").get()).toEqual({ users: 1 });
    db.close();
  });
});

describe("plan 305: the totals' own rules", () => {
  it("a row written already settled counts once, in the UTC month it settled", async () => {
    const pro = await proAccount(h, "months@example.com");
    const at = Date.UTC(2026, 0, 31, 23, 59, 30);
    await h.db
      .prepare("INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at, settled_at, feature, outcome) VALUES (?, 'p', 'jan-00000000000000000000000000000', 'openai', 'gpt-6-luna', 1, 0, 123, 'settled', ?, ?, 'digest', 'ok')")
      .bind(pro.accountId, at - 60_000, at + 60_000)
      .run();
    // settled a minute into February
    expect(await rows("SELECT month, requests, cost_micros FROM ai_usage_users WHERE account_id = ?", pro.accountId)).toEqual([{ month: "2026-02", requests: 1, cost_micros: 123 }]);
  });

  it("the users' and everyone's totals equal the detail they're made from", async () => {
    const sum = async (table: string) => one(`SELECT SUM(requests) AS requests, SUM(refused) AS refused, SUM(cost_micros) AS cost, SUM(input_tokens) AS input FROM ${table}`);
    const detail = await sum("ai_usage");
    expect(await sum("ai_usage_users")).toEqual(detail);
    expect(await sum("ai_usage_totals")).toEqual(detail);
  });
});

// ---- the pages

const plan = async (sql: string) => JSON.stringify((await h.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all()).results);
const loginCode = (expiry: number) => `${expiry}.${createHmac("sha256", TOKEN).update(`admin-login:${expiry}`).digest("hex")}`;
const login = (next?: string) => h.fetch(`/admin/login?code=${encodeURIComponent(loginCode(Date.now() + 60_000))}${next === undefined ? "" : `&next=${encodeURIComponent(next)}`}`, { redirect: "manual" });
let cookie = "";
const page = async (path: string) => {
  if (!cookie) cookie = (await login()).headers.get("set-cookie")!.split(";")[0]!;
  return h.fetch(path, { redirect: "manual", headers: { cookie } });
};

describe("plan 305: the usage pages", () => {
  it("show the totals by user, feature and model, and a user's metrics, with markup in an address escaped", async () => {
    await h.db.prepare("INSERT INTO accounts (id, email, created_at) VALUES ('acct_markup', 'x<script>alert(1)</script>@example.com', ?)").bind(Date.now()).run();
    await h.db.prepare("INSERT INTO ai_usage_add VALUES ('acct_markup', ?, 'ask', 'anthropic', 'claude-sonnet-5-5', 'ok', 3, 0, 3, 3000, 600, 0, 0, 777000, 9000, 2100, 3)").bind(month()).run();
    const byUser = await page("/admin/usage");
    expect(byUser.status).toBe(200);
    const csp = byUser.headers.get("content-security-policy")!;
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toContain("script-src");
    const userHtml = await byUser.text();
    expect(userHtml).toContain("x&lt;script&gt;alert(1)&lt;/script&gt;@example.com");
    expect(userHtml).not.toContain("<script");
    expect(userHtml).toContain("$0.78");
    expect(userHtml).toContain("<svg");
    const byFeature = await (await page("/admin/usage?by=feature")).text();
    expect(byFeature).toContain("Ask");
    const byModel = await (await page("/admin/usage?by=model")).text();
    expect(byModel).toContain("claude-sonnet-5-5");
    const drill = await page("/admin/usage/account?id=acct_markup");
    expect(drill.status).toBe(200);
    const drillHtml = await drill.text();
    expect(drillHtml).toContain("$0.78");
    expect(drillHtml).toContain("How calls ended");
    expect(drillHtml).not.toContain("<script");
    expect((await page("/admin/usage/account?id=nobody")).status).toBe(404);
  });

  it("a bad month or grouping falls back to this month, by user; signed out is a 401", async () => {
    for (const q of ["?month=2026-13", "?month=<x>", "?by=email", "?month=26-1&by=../"]) {
      const res = await page(`/admin/usage${q}`);
      expect(res.status, q).toBe(200);
      const text = await res.text();
      expect(text, q).toContain(`aria-current="page">By user`);
    }
    expect((await h.fetch("/admin/usage", { redirect: "manual" })).status).toBe(401);
    expect((await h.fetch("/admin/usage/account?id=x", { redirect: "manual" })).status).toBe(401);
  });

  it("the login goes on to an admin page only, exactly; anything else goes to the overview", async () => {
    expect((await login("/admin/usage")).headers.get("location")).toBe("/admin/usage");
    for (const next of ["//evil.example", "https://evil.example/admin/usage", "/admin/usage?x=1", "/admin\\usage", "/admin/usage/", "/admin/../admin/usage", " /admin/usage"]) {
      const res = await login(next);
      expect([res.status, res.headers.get("location")], next).toEqual([303, "/admin"]);
    }
  });

  it("Codex review #8: a user's outcomes are ordered by their totals, with refusals counted apart from calls", async () => {
    await h.db.prepare("INSERT INTO accounts (id, email, created_at) VALUES ('acct_order', 'order@example.com', ?)").bind(Date.now()).run();
    const add = h.db.prepare("INSERT INTO ai_usage_add VALUES ('acct_order', ?, ?, 'anthropic', 'claude-sonnet-5-5', ?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 0, 0)");
    await h.db.batch([add.bind(month(), "ask", "ok", 1, 0), add.bind(month(), "reply", "ok", 20, 0), add.bind(month(), "reply", "provider_error", 10, 0), add.bind(month(), "reply", "refused", 0, 4)]);
    const text = await (await page("/admin/usage/account?id=acct_order")).text();
    const table = text.slice(text.indexOf("How calls ended"));
    expect(table.indexOf("Answered")).toBeLessThan(table.indexOf("Provider error"));
    expect(table).toMatch(/Answered<\/td><td class="num">21<\/td><td class="num">—<\/td>/);
    expect(table).toMatch(/Refused by the guard<\/td><td class="num">—<\/td><td class="num">4<\/td>/);
  });

  it("their queries read by key or index, never a scan of the per-user totals", async () => {
    // Codex review #9: the accounts near the guard by the spend's level, and each month's users counted once
    expect(await plan("SELECT s.account_id FROM ai_spend s WHERE s.settled_micros + s.in_flight_micros >= 40000000")).toContain("ai_spend_level");
    expect(await plan("SELECT month, users FROM ai_usage_months WHERE month BETWEEN '2025-12' AND '2026-11'")).toMatch(/SEARCH ai_usage_months USING PRIMARY KEY/);
    expect(await plan("SELECT * FROM ai_usage_users WHERE month = '2026-11' ORDER BY cost_micros DESC LIMIT 201")).toContain("ai_usage_users_month");
    expect(await plan("SELECT feature, SUM(cost_micros) FROM ai_usage WHERE account_id = 'a' AND month = '2026-11' GROUP BY feature")).toMatch(/SEARCH ai_usage USING PRIMARY KEY/);
    expect(await plan("SELECT SUM(cost_micros) FROM ai_usage_users WHERE account_id = 'a'")).toMatch(/SEARCH ai_usage_users USING PRIMARY KEY/);
    expect(await plan("SELECT month, SUM(cost_micros) FROM ai_usage_totals WHERE month BETWEEN '2025-12' AND '2026-11' GROUP BY month")).toMatch(/SEARCH ai_usage_totals USING PRIMARY KEY/);
  });
});
