import { AI_GUARD_MICROS, RELAY_MAX_BODY_BYTES, priceOf } from "@terno/cloud-protocol";
import { anthropicTransport, FILE_ASK_FILES_MAX, FILE_ASK_NAME_CHARS, FILE_ASK_TEXT_CHARS, jevFileAskRequest, openaiChatTransport, relayConfig } from "@terno/ai";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { SANDBOX_GUARD_MICROS } from "../src/apple/state";
import { requestIdFor } from "../src/relay/request-id";
import { usageMicros } from "../src/relay/usage";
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

  it("Codex review #6: nothing is asked of Creem before the provider has answered", async () => {
    const pro2 = await proAccount(h, "order@example.com");
    await h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(pro2.subscriptionId).run();
    const before = h.creem.calls.length;
    let atProvider = -1;
    h.setUpstream(() => {
      atProvider = h.creem.calls.length;
      return Response.json({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 10, output_tokens: 2 } });
    });
    const res = await asAnthropic(pro2, anthropicBody());
    await res.text();
    expect(res.status).toBe(200);
    expect(atProvider).toBe(before);
  });

  it("refuses once the stored rows say the account isn't Pro: 403 not_pro, and no credential is issued", async () => {
    const lapsed = await proAccount(h, "lapsed@example.com");
    h.creem.update(lapsed.subscriptionId, { status: "canceled" });
    // the rows hear of it (here from the entitlement's re-read; before that: ai-credential.test.ts, plan 550)
    await h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(lapsed.subscriptionId).run();
    expect(await (await h.post("/v1/entitlement", {}, `Session ${lapsed.session}`)).json()).toMatchObject({ token: null });
    const refused = await h.post("/v1/ai/credential", {}, `Session ${lapsed.session}`);
    expect([refused.status, await refused.json()]).toEqual([403, { error: "not_pro" }]);
    const res = await asAnthropic(lapsed, anthropicBody());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "not_pro" });
    expect(h.upstreamCalls).toHaveLength(0);
  });

  it("the owner's speed rule: a stale row of a Pro account is read again after the answer, never before it; the next request follows Creem", async () => {
    const lapsing = await proAccount(h, "lapsing@example.com");
    h.setUpstream(() => Response.json({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 10, output_tokens: 2 } }));
    h.creem.update(lapsing.subscriptionId, { status: "canceled" });
    await h.db.prepare("UPDATE subscriptions SET synced_at = 0 WHERE id = ?").bind(lapsing.subscriptionId).run();
    // served on the row as stored: no call to Creem on the way to the provider
    const first = await asAnthropic(lapsing, anthropicBody());
    expect(first.status).toBe(200);
    await first.text();
    // the read after it has caught up, so the next is refused
    let next = 0;
    for (let i = 0; i < 20 && next !== 403; i++) {
      await new Promise((r) => setTimeout(r, 25));
      const res = await asAnthropic(lapsing, anthropicBody());
      await res.text();
      next = res.status;
    }
    expect(next).toBe(403);
  });
});

describe("plan 298: one wire contract per adapter (revision 9)", () => {
  it("forwards Anthropic's beta Messages call to the fixed upstream with headers the Worker builds", async () => {
    h.setUpstream(() => Response.json({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 10, output_tokens: 2 } }));
    const res = await asAnthropic(pro, anthropicBody(), { "anthropic-beta": "server-side-fallback-2026-07-01,structured-outputs-2025-12-15", cookie: "a=b", "x-forwarded-for": "10.0.0.1", "user-agent": "Anthropic/JS 1.1.0" });
    expect(res.status).toBe(200);
    const call = h.upstreamCalls[0]!;
    expect(call.url).toBe("https://api.anthropic.com/v1/messages?beta=true");
    expect(call.headers).toMatchObject({ "x-api-key": "sk-ant-upstream-key", "anthropic-version": "2023-06-01", "anthropic-beta": "structured-outputs-2025-12-15" });
    for (const leaked of ["cookie", "x-forwarded-for", "authorization", "user-agent"]) expect(call.headers[leaked]).toBeUndefined();
    // plan 340: Anthropic's server-side fallbacks are billed at another model's rate the reservation didn't price: the
    // field and its beta are dropped, the rest forwarded as sent
    const { fallbacks: _dropped, ...rest } = anthropicBody();
    expect(JSON.parse(call.body)).toEqual(rest);
  });

  it("plan 340: an app that asks only for fallbacks' beta sends no beta header upstream", async () => {
    h.setUpstream(() => Response.json({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 10, output_tokens: 2 } }));
    const before = h.upstreamCalls.length;
    expect((await asAnthropic(pro, anthropicBody(), { "anthropic-beta": "server-side-fallback-2026-07-01" })).status).toBe(200);
    const call = h.upstreamCalls[before]!;
    expect(call.headers["anthropic-beta"]).toBeUndefined();
    expect(JSON.parse(call.body).fallbacks).toBeUndefined();
  });

  it("2026-12-07: takes drafting as the app's Anthropic SDK sends it, and forwards the API version the app sent", async () => {
    // the shipped app's own adapter and relay fetch (relayConfig), over a real connection: the relay once took only
    // 2023-06-01 while the SDK sends its own version, so every Claude job under Terno AI was refused with a 400
    const account = await proAccount(h, "sdk-version@example.com");
    const access = { credential: async () => account.credential, pausedUntil: () => null, paused: () => {}, hinted: () => {}, now: () => Date.now() };
    const transport = anthropicTransport(relayConfig({ upstream: "anthropic", baseURL: `${h.origin}/v1/ai/anthropic`, model: "claude-sonnet-5-5", access, fetch: globalThis.fetch, feature: "writing" }));
    const request = { system: [{ text: "You write mail.", cache: true }], messages: [{ role: "user" as const, content: `Reply: ${CANARY}` }], output: "text" as const, maxTokens: 8000, effort: "low" as const, signal: new AbortController().signal };
    // the whole event sequence, as the SDK's stream reader needs it
    const [start, delta] = anthropicStream;
    h.setUpstream(() =>
      sse([
        start!,
        `event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n`,
        delta!.slice(0, delta!.indexOf("event: message_delta")),
        `event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n`,
        `event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":200}}\n\n`,
        `event: message_stop\ndata: {"type":"message_stop"}\n\n`,
      ]),
    );
    let streamed = "";
    for await (const event of transport.stream!(request)) if (event.type === "delta") streamed += event.text;
    expect(streamed).toBe(CANARY);
    h.setUpstream(() => Response.json({ content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 2 } }));
    expect((await transport.complete({ ...request, output: "json_schema", schema: { name: "answer", zod: z.object({ ok: z.boolean() }) } })).text).toBe("ok");
    expect(h.upstreamCalls.map((c) => c.headers["anthropic-version"])).toEqual(["2026-10-21", "2026-10-21"]);
    // Codex: the schema reaches Anthropic, so a structured job is still constrained there
    expect(JSON.parse(h.upstreamCalls[1]!.body).output_config).toMatchObject({ effort: "low", format: { type: "json_schema", schema: expect.objectContaining({ type: "object" }) } });
    // a request without the header is taken as the API's first version
    expect((await h.post(ANTHROPIC, anthropicBody(), undefined, { "x-api-key": account.credential })).status).toBe(200);
    expect(h.upstreamCalls[2]!.headers["anthropic-version"]).toBe("2023-06-01");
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

  it("plan 434 (revision): the app's own question for a reply's asked-for file passes, at its largest (Codex critique 4)", async () => {
    h.setUpstream(() => Response.json({ model: "jev-latest", answers: {}, usage: { input_tokens: 500, output_tokens: 1 } }));
    const files = Array.from({ length: FILE_ASK_FILES_MAX }, (_, i) => ({ name: `${"n".repeat(FILE_ASK_NAME_CHARS)}${i}.pdf`, date: Date.UTC(2026, 11, 1), here: i % 2 === 0, inText: i === 3 }));
    const body = jevFileAskRequest("jev-latest", { text: "é".repeat(FILE_ASK_TEXT_CHARS + 50), asked: Date.UTC(2026, 11, 13), files });
    expect((await asBearer(pro, JEV, body)).status).toBe(200);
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
      // Astra 7: a 1-hour cache write costs more than the price table's cacheWrite
      [asAnthropic(pro, anthropicBody({ system: [{ type: "text", text: "x", cache_control: { type: "ephemeral", ttl: "1h" } }] })), 400, "bad_request"],
      [asAnthropic(pro, anthropicBody(), { "anthropic-beta": "files-api-2025-04-14" }), 400, "bad_request"],
      [asAnthropic(pro, anthropicBody(), { "anthropic-version": "2099-01-01" }), 400, "bad_request"],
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
    h.setUpstream(() => Response.json({ type: "error", error: { type: "rate_limit_error" } }, { status: 429, headers: { "retry-after": "7", "retry-after-ms": "6500" } }));
    const limited = await asAnthropic(account, anthropicBody());
    expect([limited.status, limited.headers.get("retry-after"), limited.headers.get("retry-after-ms")]).toEqual([429, "7", "6500"]);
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

  it("takes the app's own OpenAI request with plan 291's explicit prompt caching, forwards it, and prices its cached input at the table's rates", async () => {
    const account = await proAccount(h, "openai-cache@example.com");
    h.setUpstream(() =>
      Response.json({
        id: "c1",
        object: "chat.completion",
        created: 1,
        model: "gpt-6-luna",
        choices: [{ index: 0, message: { role: "assistant", content: '{"ok":true}', refusal: null }, finish_reason: "stop" }],
        usage: { prompt_tokens: 3000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 2000, cache_write_tokens: 500 } },
      }),
    );
    // @terno/ai's transport as the backend builds it for Terno AI (relayConfig: explicitCache, the relay's base URL),
    // over a real connection, with the AI credential as its key
    const transport = openaiChatTransport({ id: "openai", explicitCache: true, model: "gpt-6-luna", baseURL: `${h.origin}/v1/ai/openai/v1`, apiKey: account.credential, fetch: globalThis.fetch, timeoutMs: 10_000, maxRetries: 0 });
    const marked = { system: [{ text: "The rules every call shares.", cache: true }, { text: "It arrived Monday." }], messages: [{ role: "user" as const, content: `the mail ${CANARY}` }], maxTokens: 500, signal: new AbortController().signal };
    await transport.complete({ ...marked, output: "text" });
    await transport.complete({ ...marked, output: "json_schema", schema: { name: "answer", zod: z.object({ ok: z.boolean() }) } });
    expect(h.upstreamCalls).toHaveLength(2);
    for (const call of h.upstreamCalls) {
      const body = JSON.parse(call.body);
      expect(body.prompt_cache_options).toEqual({ mode: "explicit" });
      expect(body.messages[0].content[0]).toMatchObject({ type: "text", prompt_cache_breakpoint: { mode: "explicit" } });
    }
    expect(JSON.parse(h.upstreamCalls[1]!.body).response_format.type).toBe("json_schema");
    // luna: 500 uncached × 0.1 + 2000 read × 0.01 + 500 written × 0.125 + 100 out × 0.5
    expect((await ledger(account.accountId)).map((r) => r.settled_micros)).toEqual([183, 183]);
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

  it("a client that goes away stops the provider and settles from what the stream's start reported, with its full output allowance (review 2026-11-28, Fable #8)", async () => {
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
    // message_start said 1000 in, 100 cache reads, 50 writes; output is charged at the request's whole allowance (1000)
    const charged = usageMicros(priceOf("claude-sonnet-5-5")!, { input: 1000, output: 1000, cacheRead: 100, cacheWrite: 50 });
    expect(charged).toBeLessThan(maxMicros(priceOf("claude-sonnet-5-5")!, bytes(body), 1000));
    expect((await ledger(account.accountId)).map((r) => [r.state, r.settled_micros])).toEqual([["settled", charged]]);
    const settledLine = h.logs.map((l) => JSON.parse(l) as { route: string; notes?: string[] }).filter((l) => l.route === "POST /v1/ai/anthropic").pop();
    // the start's usage was there, so it isn't missing
    expect(settledLine?.notes).toEqual(["client_gone"]);
  });

  it("a request id already answered is never dispatched again (already_processed); one released before dispatch may go out", async () => {
    const account = await proAccount(h, "retry@example.com");
    h.setUpstream(() => Response.json({ content: [], usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 100, cache_creation_input_tokens: 50 } }));
    const key = { "idempotency-key": "stainless-node-retry-1234" };
    expect((await asAnthropic(account, anthropicBody(), key)).status).toBe(200);
    const again = await asAnthropic(account, anthropicBody(), key);
    expect([again.status, await again.json()]).toEqual([409, { error: "already_processed" }]);
    expect(h.upstreamCalls).toHaveLength(1);
    expect((await ledger(account.accountId)).map((r) => [r.request_id, r.attempt, r.settled_micros])).toEqual([[await requestIdFor("stainless-node-retry-1234"), 1, ANTHROPIC_STREAM_MICROS]]);

    const { period } = (await ledger(account.accountId))[0]!;
    await h.db
      .prepare("INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at) VALUES (?, ?, ?, 'anthropic', 'claude-sonnet-5-5', 1, 0, 0, 'released', ?)")
      .bind(account.accountId, period, await requestIdFor("released-id-0001"), Date.now())
      .run();
    expect((await asAnthropic(account, anthropicBody(), { "idempotency-key": "released-id-0001" })).status).toBe(200);
    const released = await requestIdFor("released-id-0001");
    expect((await ledger(account.accountId)).find((r) => r.request_id === released)).toMatchObject({ attempt: 2, state: "settled", settled_micros: ANTHROPIC_STREAM_MICROS });
  });

  it("reservations left past the request deadline settle on the account's next request: dispatched at their maximum, undispatched released", async () => {
    const account = await proAccount(h, "sweep@example.com");
    h.setUpstream(() => Response.json({ content: [], usage: { input_tokens: 1, output_tokens: 1 } }));
    await asAnthropic(account, anthropicBody());
    const { period } = (await ledger(account.accountId))[0]!;
    const old = Date.now() - 12 * 60_000;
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
  const body = anthropicBody();
  const each = () => maxMicros(priceOf("claude-sonnet-5-5")!, bytes(body), 1000);
  async function guarded(email: string, settled: number, inFlight = 0) {
    const account = await proAccount(h, email);
    const sub = (await h.db.prepare("SELECT period_start, period_end FROM subscriptions WHERE id = ?").bind(account.subscriptionId).first<{ period_start: number; period_end: number }>())!;
    const period = `${account.subscriptionId}:${sub.period_start}-${sub.period_end}`;
    const insert = h.db.prepare("INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at) VALUES (?, ?, ?, 'anthropic', 'claude-sonnet-5-5', 1, ?, ?, ?, ?)");
    await h.db.batch([insert.bind(account.accountId, period, "earlier", 0, settled, "settled", Date.now()), insert.bind(account.accountId, period, "in-flight", inFlight, 0, "dispatched", Date.now())]);
    return { account, periodEnd: sub.period_end };
  }

  it("under parallel requests at the guard's edge, exactly as many as fit get through, and the total never passes it", async () => {
    const { account } = await guarded("guard@example.com", AI_GUARD_MICROS - 3 * each() + 1);
    h.setUpstream(() => Response.json({ content: [] })); // no usage: each settles at its maximum, whatever the order
    const results = await Promise.all(Array.from({ length: 8 }, () => asAnthropic(account, body)));
    const answers = await Promise.all(results.map(async (r) => [r.status, (await r.json()) as { error?: string }] as const));
    expect(answers.filter(([s]) => s === 200)).toHaveLength(2);
    // the month isn't spent: the rest are told to wait for what's in flight, or that the month has no room for them
    for (const [, json] of answers.filter(([s]) => s !== 200)) expect(["ai_busy", "ai_guard"]).toContain(json.error);
    const spent = (await ledger(account.accountId)).reduce((n, r) => n + r.settled_micros + r.reserved_micros, 0);
    expect(spent).toBeLessThanOrEqual(AI_GUARD_MICROS);
  });

  it("Astra 11 and review 2026-11-28 Fable #6: ai_guard when the period has no room for the request; too_large only when it couldn't fit even an empty period; ai_busy when only what's in flight is in the way", async () => {
    h.setUpstream(() => Response.json({ content: [] }));
    const spentOut = await guarded("guard-spent@example.com", AI_GUARD_MICROS);
    expect(await (await asAnthropic(spentOut.account, body)).json()).toEqual({ error: "ai_guard", until: spentOut.periodEnd });
    // the last few cents: an ordinary request is told the month's AI is used up, not that its text is too long
    const nearly = await guarded("guard-nearly@example.com", AI_GUARD_MICROS - Math.floor(each() / 2));
    expect(await (await asAnthropic(nearly.account, body)).json()).toEqual({ error: "ai_guard", until: nearly.periodEnd });
    const busy = await guarded("guard-busy@example.com", AI_GUARD_MICROS - 2 * each(), each() + 1);
    const res = await asAnthropic(busy.account, body);
    const json = (await res.json()) as { error: string; until: number };
    expect([res.status, json.error]).toEqual([429, "ai_busy"]);
    expect(json.until - Date.now()).toBeGreaterThan(0);
    expect(json.until - Date.now()).toBeLessThan(60_000);
  });

  it("plan 372, Astra's review 2: an App Store Sandbox purchase stops at $1 inside the reservation, whatever its tier's stored limit", async () => {
    h.setUpstream(() => Response.json({ content: [] }));
    const sandbox = await guarded("guard-sandbox@example.com", SANDBOX_GUARD_MICROS - Math.floor(each() / 2));
    // the tier's own stored row says far more than $1
    await h.db.prepare("INSERT INTO plan_tiers (id, rank, offered, guard_micros, prompt_micros, copy, updated_at) VALUES ('sandbox_372', 40, 0, ?, NULL, '{}', 0)").bind(AI_GUARD_MICROS).run();
    await h.db.prepare("UPDATE subscriptions SET source = 'apple', store_env = 'sandbox', apple_original_tx = 'relay-sandbox', tier = 'sandbox_372' WHERE id = ?").bind(sandbox.account.subscriptionId).run();
    const res = await asAnthropic(sandbox.account, body);
    expect([res.status, ((await res.json()) as { error: string }).error]).toEqual([429, "ai_guard"]);
    expect(h.upstreamCalls).toHaveLength(0);
    const spent = (await ledger(sandbox.account.accountId)).reduce((n, r) => n + r.settled_micros + r.reserved_micros, 0);
    expect(spent).toBeLessThanOrEqual(SANDBOX_GUARD_MICROS);
  });

  it("a refusal clears what a lost Worker left first, inline: its stale reservation settles and the answer is the true one (ai_guard, not ai_busy)", async () => {
    h.setUpstream(() => Response.json({ content: [] }));
    const left = await guarded("guard-lost@example.com", AI_GUARD_MICROS - 2 * each());
    // a reservation a Worker never settled, past the request deadline, holding the rest of the month's room
    const { period } = (await h.db.prepare("SELECT period FROM ai_ledger WHERE account_id = ? LIMIT 1").bind(left.account.accountId).first<{ period: string }>())!;
    await h.db
      .prepare("INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at) VALUES (?, ?, 'lost', 'anthropic', 'claude-sonnet-5-5', 1, ?, 0, 'dispatched', ?)")
      .bind(left.account.accountId, period, 2 * each(), Date.now() - 12 * 60_000)
      .run();
    const res = await asAnthropic(left.account, body);
    expect([res.status, await res.json()]).toEqual([429, { error: "ai_guard", until: left.periodEnd }]);
  });

  it("Codex review #5: a retry of its own attempt that a lost Worker left is judged after that attempt is settled, never busy forever", async () => {
    h.setUpstream(() => Response.json({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 10, output_tokens: 2 } }));
    const account = await proAccount(h, "lost-own@example.com");
    const first = await asAnthropic(account, body);
    await first.text();
    const { period } = (await ledger(account.accountId))[0]!;
    const old = Date.now() - 12 * 60_000;
    const insert = h.db.prepare("INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at) VALUES (?, ?, ?, 'anthropic', 'claude-sonnet-5-5', 1, ?, 0, ?, ?)");
    await h.db.batch([insert.bind(account.accountId, period, await requestIdFor("own-dispatched-1"), 1000, "dispatched", old), insert.bind(account.accountId, period, await requestIdFor("own-reserved-01"), 1000, "reserved", old)]);
    // sent before: settled at its maximum, so its retry is already processed (not ai_busy)
    const sent = await asAnthropic(account, body, { "idempotency-key": "own-dispatched-1" });
    expect([sent.status, await sent.json()]).toEqual([409, { error: "already_processed" }]);
    // never sent: released by the sweep, so its retry goes
    const unsent = await asAnthropic(account, body, { "idempotency-key": "own-reserved-01" });
    await unsent.text();
    expect(unsent.status).toBe(200);
  });

  it("Astra 6: the reservation bounds what the provider can report, so a request admitted at the edge can't settle past the guard", async () => {
    const big = anthropicBody({ messages: [{ role: "user", content: "a ".repeat(20_000) }] });
    const size = bytes(big);
    const reserve = maxMicros(priceOf("claude-sonnet-5-5")!, size, 1000);
    // the worst a byte-level tokenizer can do: a token per byte, every output token, all written to the cache
    const worst = { input_tokens: 0, cache_creation_input_tokens: size, output_tokens: 1000 };
    expect(reserve).toBeGreaterThanOrEqual(usageMicros(priceOf("claude-sonnet-5-5")!, { input: 0, output: 1000, cacheRead: 0, cacheWrite: size }));
    const { account } = await guarded("guard-bound@example.com", AI_GUARD_MICROS - reserve);
    h.setUpstream(() => Response.json({ content: [], usage: worst }));
    expect((await asAnthropic(account, big)).status).toBe(200);
    const total = (await ledger(account.accountId)).reduce((n, r) => n + r.settled_micros + r.reserved_micros, 0);
    expect(total).toBeLessThanOrEqual(AI_GUARD_MICROS);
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
