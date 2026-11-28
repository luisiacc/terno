import { AI_GUARD_MICROS, RELAY_MAX_BODY_BYTES, priceOf } from "@terno/cloud-protocol";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { maxMicros } from "../src/relay/validate";
import { proAccount, startWorker, type Harness, type ProAccount } from "./harness";

let h: Harness;
beforeAll(async () => (h = await startWorker()));
afterAll(() => h.dispose());
beforeEach(() => {
  h.upstreamCalls.length = 0;
});

const CANARY = "CANARY-7f3a-never-logged";
const ANTHROPIC = "/v1/ai/anthropic/v1/messages?beta=true";
const OPENAI = "/v1/ai/openai/v1/chat/completions";
const JEV = "/v1/ai/jev/v1/systemone";

const anthropicBody = (o: Record<string, unknown> = {}) => ({ model: "claude-sonnet-5-5", max_tokens: 1000, system: [{ type: "text", text: "You file mail.", cache_control: { type: "ephemeral" } }], messages: [{ role: "user", content: `Summarize: ${CANARY}` }], output_config: { effort: "low" }, fallbacks: "default", ...o });
const openaiBody = (o: Record<string, unknown> = {}) => ({ model: "gpt-6-luna", messages: [{ role: "system", content: "You file mail." }, { role: "user", content: [{ type: "text", text: `Summarize: ${CANARY}` }] }], max_completion_tokens: 1000, reasoning_effort: "low", ...o });
const jevBody = () => ({ model: "jev-latest", state: { message: CANARY }, questions: { label: { type: "choice", instructions: "Which option?", criteria: { work: null, none_of_these: "None fits" } } } });

const asAnthropic = (pro: ProAccount, body: unknown, headers: Record<string, string> = {}, path = ANTHROPIC) =>
  h.post(path, body, undefined, { "x-api-key": pro.credential, "anthropic-version": "2023-06-01", ...headers });
const asBearer = (pro: ProAccount, path: string, body: unknown, headers: Record<string, string> = {}) => h.post(path, body, `Bearer ${pro.credential}`, headers);

const ledger = (accountId: string) =>
  h.db.prepare("SELECT request_id, attempt, reserved_micros, settled_micros, state, period, created_at FROM ai_ledger WHERE account_id = ? ORDER BY created_at").bind(accountId).all<{ request_id: string; attempt: number; reserved_micros: number; settled_micros: number; state: string; period: string; created_at: number }>().then((r) => r.results);
const bytes = (body: unknown) => new TextEncoder().encode(JSON.stringify(body)).byteLength;

/** An SSE response from chunks, each sent as it is (a line may straddle two). */
function sse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  let i = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < chunks.length) return controller.enqueue(encoder.encode(chunks[i++]));
      controller.close();
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream" } });
}

const anthropicStream = [
  `event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","content":[],"model":"claude-sonnet-5-5","usage":{"input_tokens":1000,"output_tokens":1,"cache_read_input_tokens":100,"cache_creation_input_tokens":50}}}\n\n`,
  `event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"${CANARY}"}}\n\nevent: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"us`,
  `age":{"output_tokens":200}}\n\n`,
  `event: message_stop\ndata: {"type":"message_stop"}\n\n`,
];
// sonnet: 1000 × 2 + 200 × 10 + 100 × 0.1 + 50 × 2.5
const ANTHROPIC_STREAM_MICROS = 4135;

let pro: ProAccount;
beforeAll(async () => (pro = await proAccount(h, "relay@example.com")));

describe("plan 298: the relay's credential (revision 4)", () => {
  it("takes the AI credential in each SDK's own key header, and never the session or an expired credential", async () => {
    h.setUpstream(() => Response.json({ content: [], usage: { input_tokens: 1, output_tokens: 1 } }));
    expect(await (await h.post(ANTHROPIC, anthropicBody(), undefined, { "x-api-key": pro.session })).json()).toEqual({ error: "unauthorized" });
    expect((await h.post(ANTHROPIC, anthropicBody(), `Bearer ${pro.credential}`)).status).toBe(401);
    expect((await h.post(OPENAI, openaiBody(), undefined, { "x-api-key": pro.credential })).status).toBe(401);
    expect((await h.post(OPENAI, openaiBody(), `Session ${pro.session}`)).status).toBe(401);
    expect((await asAnthropic(pro, anthropicBody())).status).toBe(200);
    const other = await proAccount(h, "expired-cred@example.com");
    await h.db.prepare("UPDATE ai_credentials SET expires_at = ? WHERE account_id = ?").bind(Date.now() - 1, other.accountId).run();
    expect((await asAnthropic(other, anthropicBody())).status).toBe(401);
  });

  it("refuses a credential once the account isn't Pro: 403 not_pro, and no credential is issued", async () => {
    const lapsed = await proAccount(h, "lapsed@example.com");
    h.creem.update(lapsed.subscriptionId, { status: "canceled" });
    await h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(lapsed.subscriptionId).run();
    const res = await asAnthropic(lapsed, anthropicBody());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "not_pro" });
    expect(await (await h.post("/v1/ai/credential", {}, `Session ${lapsed.session}`)).json()).toEqual({ error: "not_pro" });
    expect(h.upstreamCalls).toHaveLength(0);
  });
});

describe("plan 298: one wire contract per adapter (revision 9)", () => {
  it("forwards Anthropic's beta Messages call to the fixed upstream with headers the Worker builds", async () => {
    h.setUpstream(() => Response.json({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 10, output_tokens: 2 } }));
    const res = await asAnthropic(pro, anthropicBody(), { "anthropic-beta": "server-side-fallback-2026-07-01", cookie: "a=b", "x-forwarded-for": "10.0.0.1", "user-agent": "Anthropic/JS 1.1.0" });
    expect(res.status).toBe(200);
    const call = h.upstreamCalls[0]!;
    expect(call.url).toBe("https://api.anthropic.com/v1/messages?beta=true");
    expect(call.headers).toMatchObject({ "x-api-key": "sk-ant-upstream-key", "anthropic-version": "2023-06-01", "anthropic-beta": "server-side-fallback-2026-07-01" });
    for (const leaked of ["cookie", "x-forwarded-for", "authorization", "user-agent"]) expect(call.headers[leaked]).toBeUndefined();
    expect(JSON.parse(call.body)).toEqual(anthropicBody());
  });

  it("forwards OpenAI's and JEV's calls with Terno's key as Bearer", async () => {
    h.setUpstream((req) => Response.json(new URL(req.url).host === "api.typesafe.ai" ? { model: "jev-latest", answers: {}, usage: { input_tokens: 500, output_tokens: 1 } } : { choices: [], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    expect((await asBearer(pro, OPENAI, openaiBody())).status).toBe(200);
    expect((await asBearer(pro, JEV, jevBody())).status).toBe(200);
    expect(h.upstreamCalls.map((c) => [c.url, c.headers.authorization])).toEqual([
      ["https://api.openai.com/v1/chat/completions", "Bearer sk-openai-upstream-key"],
      ["https://api.typesafe.ai/v1/systemone", "Bearer jev-upstream-key"],
    ]);
  });

  it("refuses what the app's adapters never send, before anything reaches a provider", async () => {
    const refusals: Array<[Promise<Response>, number, string]> = [
      [asAnthropic(pro, anthropicBody({ model: "claude-fable-5-1" })), 400, "model_not_allowed"],
      [asBearer(pro, OPENAI, openaiBody({ model: "gpt-4o" })), 400, "model_not_allowed"],
      [asAnthropic(pro, anthropicBody({ max_tokens: 16_001 })), 400, "too_large"],
      [asBearer(pro, OPENAI, openaiBody({ max_completion_tokens: 50_000 })), 400, "too_large"],
      [asAnthropic(pro, anthropicBody({ tools: [{ name: "x", input_schema: {} }] })), 400, "bad_request"],
      [asAnthropic(pro, anthropicBody({ messages: [{ role: "user", content: [{ type: "image", source: { type: "url", url: "https://x" } }] }] })), 400, "bad_request"],
      [asAnthropic(pro, anthropicBody({ temperature: 2 })), 400, "bad_request"],
      [asAnthropic(pro, anthropicBody(), { "anthropic-beta": "files-api-2025-04-14" }), 400, "bad_request"],
      [asBearer(pro, OPENAI, openaiBody({ tools: [] })), 400, "bad_request"],
      [asBearer(pro, OPENAI, openaiBody({ max_tokens: 10 })), 400, "bad_request"],
      [asBearer(pro, OPENAI, openaiBody({ n: 5 })), 400, "bad_request"],
      [asBearer(pro, JEV, { ...jevBody(), extra: true }), 400, "bad_request"],
      [asBearer(pro, OPENAI, { ...openaiBody(), messages: [{ role: "user", content: "x".repeat(RELAY_MAX_BODY_BYTES) }] }), 413, "too_large"],
      [asAnthropic(pro, anthropicBody(), {}, "/v1/ai/anthropic/v1/messages?beta=true&x=1"), 404, "not_found"],
      [asAnthropic(pro, anthropicBody(), {}, "/v1/ai/anthropic/v1/complete"), 404, "not_found"],
      [h.post("/v1/ai/anthropic/v1/messages?beta=true", "{not json", undefined, { "x-api-key": pro.credential }), 400, "bad_request"],
    ];
    for (const [pending, status, error] of refusals) {
      const res = await pending;
      expect([res.status, await res.json()]).toEqual([status, { error }]);
    }
    expect(h.upstreamCalls).toHaveLength(0);
  });

  it("passes a provider's refusal back at no cost, but never its word on Terno's key", async () => {
    const account = await proAccount(h, "upstream-errors@example.com");
    h.setUpstream(() => Response.json({ type: "error", error: { type: "rate_limit_error" } }, { status: 429, headers: { "retry-after": "7" } }));
    const limited = await asAnthropic(account, anthropicBody());
    expect([limited.status, limited.headers.get("retry-after")]).toEqual([429, "7"]);
    h.setUpstream(() => Response.json({ error: "invalid x-api-key" }, { status: 401 }));
    expect(await (await asAnthropic(account, anthropicBody())).json()).toEqual({ error: "upstream" });
    expect((await ledger(account.accountId)).map((r) => [r.state, r.settled_micros])).toEqual([
      ["settled", 0],
      ["settled", 0],
    ]);
  });
});

describe("plan 298: settling (revision 11)", () => {
  it("streams Anthropic's answer through unchanged and settles once from message_start and message_delta", async () => {
    const account = await proAccount(h, "stream-anthropic@example.com");
    h.setUpstream(() => sse(anthropicStream));
    const res = await asAnthropic(account, anthropicBody({ stream: true }));
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(await res.text()).toBe(anthropicStream.join(""));
    expect((await ledger(account.accountId)).map((r) => [r.state, r.settled_micros, r.reserved_micros])).toEqual([["settled", ANTHROPIC_STREAM_MICROS, 0]]);
  });

  it("asks OpenAI for the usage chunk on a stream and settles from it", async () => {
    const account = await proAccount(h, "stream-openai@example.com");
    const chunks = [
      `data: {"id":"c1","choices":[{"index":0,"delta":{"content":"${CANARY}"}}],"usage":null}\n\n`,
      `data: {"id":"c1","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":null}\n\n`,
      `data: {"id":"c1","choices":[],"usage":{"prompt_tokens":1000,"completion_tokens":300,"prompt_tokens_details":{"cached_tokens":400}}}\n\n`,
      "data: [DONE]\n\n",
    ];
    h.setUpstream(() => sse(chunks));
    const res = await asBearer(account, OPENAI, openaiBody({ stream: true }));
    expect(await res.text()).toBe(chunks.join(""));
    expect(JSON.parse(h.upstreamCalls[0]!.body).stream_options).toEqual({ include_usage: true });
    // luna: 600 × 0.1 + 300 × 0.5 + 400 × 0.01
    expect((await ledger(account.accountId)).map((r) => r.settled_micros)).toEqual([214]);
  });

  it("settles a JSON answer (Anthropic, JEV) at its verified usage", async () => {
    const account = await proAccount(h, "json@example.com");
    h.setUpstream((req) =>
      Response.json(new URL(req.url).host === "api.typesafe.ai" ? { model: "jev-latest", answers: { label: { type: "choice", choice: "work" } }, usage: { input_tokens: 500, output_tokens: 1 } } : { content: [{ type: "text", text: CANARY }], usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 100, cache_creation_input_tokens: 50 } }),
    );
    expect((await asAnthropic(account, anthropicBody())).status).toBe(200);
    expect((await asBearer(account, JEV, jevBody())).status).toBe(200);
    // JEV: 500 × 0.042
    expect((await ledger(account.accountId)).map((r) => r.settled_micros)).toEqual([ANTHROPIC_STREAM_MICROS, 21]);
  });

  it("settles at the reserved maximum when usage is missing after dispatch", async () => {
    const account = await proAccount(h, "missing@example.com");
    h.setUpstream(() => sse([`data: {"id":"c1","choices":[{"index":0,"delta":{"content":"hi"}}],"usage":null}\n\n`, "data: [DONE]\n\n"]));
    const body = openaiBody({ stream: true });
    await (await asBearer(account, OPENAI, body)).text();
    expect((await ledger(account.accountId)).map((r) => [r.state, r.settled_micros])).toEqual([["settled", maxMicros(priceOf("gpt-6-luna")!, bytes(body), 1000)]]);
  });

  it("a client that goes away stops the provider and settles at the maximum when usage wasn't verified", async () => {
    const account = await proAccount(h, "gone@example.com");
    // the provider keeps the answer coming (Anthropic's pings) until it's told to stop
    let stopped = false;
    const encoder = new TextEncoder();
    h.setUpstream(() => {
      let sent = 0;
      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (stopped || sent > 400) return controller.close();
          await new Promise((r) => setTimeout(r, sent++ ? 25 : 0));
          controller.enqueue(encoder.encode(sent === 1 ? anthropicStream[0]! : `event: ping\ndata: {"type": "ping"}\n\n`));
        },
      });
      return new Response(stream, { headers: { "content-type": "text/event-stream" } });
    });
    const body = anthropicBody({ stream: true });
    // over a real connection, hung up mid-answer
    const hangUp = new AbortController();
    const res = await fetch(`${h.origin}${ANTHROPIC}`, { method: "POST", signal: hangUp.signal, headers: { "content-type": "application/json", "x-api-key": account.credential }, body: JSON.stringify(body) });
    const reader = res.body!.getReader();
    await reader.read();
    hangUp.abort();
    await reader.cancel().catch(() => {});
    const t0 = Date.now();
    while ((await ledger(account.accountId))[0]?.state !== "settled" && Date.now() < t0 + 8_000) await new Promise((r) => setTimeout(r, 20));
    stopped = true;
    // settled while the provider was still answering (it would run 10 s)
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect((await ledger(account.accountId)).map((r) => [r.state, r.settled_micros])).toEqual([["settled", maxMicros(priceOf("claude-sonnet-5-5")!, bytes(body), 1000)]]);
    const settledLine = h.logs.map((l) => JSON.parse(l) as { route: string; notes?: string[] }).filter((l) => l.route === "POST /v1/ai/anthropic").pop();
    expect(settledLine?.notes).toEqual(expect.arrayContaining(["client_gone", "usage_missing"]));
  });

  it("a retry with the same request id reuses its row, counted per dispatch", async () => {
    const account = await proAccount(h, "retry@example.com");
    h.setUpstream(() => Response.json({ content: [], usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 100, cache_creation_input_tokens: 50 } }));
    for (let i = 0; i < 2; i++) expect((await asAnthropic(account, anthropicBody(), { "idempotency-key": "stainless-node-retry-1234" })).status).toBe(200);
    expect((await ledger(account.accountId)).map((r) => [r.request_id, r.attempt, r.settled_micros])).toEqual([["stainless-node-retry-1234", 2, 2 * ANTHROPIC_STREAM_MICROS]]);
  });

  it("reservations left past the request deadline settle on the account's next request: dispatched at their maximum, undispatched released", async () => {
    const account = await proAccount(h, "sweep@example.com");
    h.setUpstream(() => Response.json({ content: [], usage: { input_tokens: 1, output_tokens: 1 } }));
    await asAnthropic(account, anthropicBody());
    const { period } = (await ledger(account.accountId))[0]!;
    const old = Date.now() - 11 * 60_000;
    const insert = h.db.prepare("INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at) VALUES (?, ?, ?, 'anthropic', 'claude-sonnet-5-5', 1, ?, 0, ?, ?)");
    await h.db.batch([insert.bind(account.accountId, period, "stale-dispatched", 5000, "dispatched", old), insert.bind(account.accountId, period, "stale-reserved", 7000, "reserved", old), insert.bind(account.accountId, period, "live", 9000, "dispatched", Date.now())]);
    await asAnthropic(account, anthropicBody());
    const rows = Object.fromEntries((await ledger(account.accountId)).map((r) => [r.request_id, [r.state, r.settled_micros, r.reserved_micros]]));
    expect(rows["stale-dispatched"]).toEqual(["settled", 5000, 0]);
    expect(rows["stale-reserved"]).toEqual(["released", 0, 0]);
    expect(rows.live).toEqual(["dispatched", 0, 9000]);
  });
});

describe("plan 298: the $50 guard (revision 10)", () => {
  it("under parallel requests at the guard's edge, exactly as many as fit get through; the rest are told when AI resumes", async () => {
    const account = await proAccount(h, "guard@example.com");
    h.setUpstream(() => Response.json({ content: [] })); // no usage: each settles at its maximum, whatever the order
    const body = anthropicBody();
    const each = maxMicros(priceOf("claude-sonnet-5-5")!, bytes(body), 1000);
    const sub = (await h.db.prepare("SELECT period_start, period_end FROM subscriptions WHERE id = ?").bind(account.subscriptionId).first<{ period_start: number; period_end: number }>())!;
    const period = `${account.subscriptionId}:${sub.period_start}-${sub.period_end}`;
    await h.db
      .prepare("INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at) VALUES (?, ?, 'earlier', 'anthropic', 'claude-sonnet-5-5', 1, 0, ?, 'settled', ?)")
      .bind(account.accountId, period, AI_GUARD_MICROS - 3 * each + 1, Date.now())
      .run();
    const results = await Promise.all(Array.from({ length: 8 }, () => asAnthropic(account, body)));
    const answers = await Promise.all(results.map(async (r) => [r.status, await r.json()] as const));
    expect(answers.filter(([s]) => s === 200)).toHaveLength(2);
    for (const [, json] of answers.filter(([s]) => s === 429)) expect(json).toEqual({ error: "ai_guard", until: sub.period_end });
    const spent = (await ledger(account.accountId)).reduce((n, r) => n + r.settled_micros + r.reserved_micros, 0);
    expect(spent).toBeLessThanOrEqual(AI_GUARD_MICROS);
  });
});

describe("plan 298: privacy of the relay", () => {
  it("logs route, status, duration and a request id only: no content, address, token or key", async () => {
    const logged = h.logs.join("\n");
    expect(logged.length).toBeGreaterThan(0);
    for (const secret of [CANARY, "relay@example.com", pro.credential, pro.session, "sk-ant-upstream-key", "Summarize"]) expect(logged).not.toContain(secret);
    for (const line of h.logs) expect(Object.keys(JSON.parse(line)).sort()).toEqual(expect.arrayContaining(["ms", "rid", "route", "status"]));
    for (const line of h.logs) for (const key of Object.keys(JSON.parse(line))) expect(["rid", "route", "status", "ms", "notes"]).toContain(key);
  });
});
