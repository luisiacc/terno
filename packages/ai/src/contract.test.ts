/**
 * Provider contract: every wire protocol and preset behaves the same towards
 * tasks. Each provider runs the same suite against a local stub HTTP server
 * that speaks its dialect; nothing here leaves 127.0.0.1.
 */
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { takesReasoningEffort } from "./openai-chat";
import { relayConfig, relayFetch, type RelayAccess } from "./relay";
import { createAi, discoverModels, probe, transportFor } from "./tasks";
import type { CompletionRequest, FilterGenerationContext, ProviderConfig } from "./types";
import type { WireFilter } from "./wire";

const ctx: FilterGenerationContext = {
  now: Date.UTC(2026, 9, 22),
  categories: [{ id: 3, name: "Facturas" }],
  accounts: [{ id: 1, email: "luis@acme.studio", displayName: "Acme" }],
};
const WIRE: WireFilter = {
  name: "Uber",
  explanation: "Archiva recibos de Uber",
  match: "all",
  conditions: [{ field: "fromDomain", op: "equals", value: "uber.com", negate: false }],
  actions: [{ type: "addCategory", categoryId: 3 }],
};
const INVALID: WireFilter = { ...WIRE, actions: [] };

interface Recorded {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: any;
}
type Reply = { status: number; json?: unknown; headers?: Record<string, string> } | "hang";

/** A programmable stand-in for a provider's HTTP API. */
class Stub {
  server!: Server;
  requests: Recorded[] = [];
  connections = 0;
  private hung: import("node:http").ServerResponse[] = [];
  handle: (req: Recorded) => Reply = () => ({ status: 500, json: { error: { message: "unscripted" } } });

  async start(): Promise<string> {
    this.server = createServer((req, res) => {
      let data = "";
      req.on("data", (c) => (data += c));
      req.on("end", () => {
        const rec: Recorded = { method: req.method!, url: req.url!, headers: req.headers, body: data ? JSON.parse(data) : null };
        this.requests.push(rec);
        const out = this.handle(rec);
        if (out === "hang") return void this.hung.push(res);
        res.writeHead(out.status, { "content-type": "application/json", ...out.headers });
        res.end(out.json === undefined ? "" : JSON.stringify(out.json));
      });
    });
    this.server.on("connection", () => this.connections++);
    await new Promise<void>((r) => this.server.listen(0, "127.0.0.1", r));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  reset() {
    this.requests = [];
    // only hung requests: closing idle keep-alive sockets races the client's connection reuse
    for (const res of this.hung.splice(0)) res.destroy();
  }
  stop() {
    this.server.closeAllConnections();
    this.server.close();
  }
}

type Stop = "end" | "length" | "refusal";

/** A message's text, sent as a string or (plan 291: a prefix marked for the cache) as text parts. */
const flat = (content: any): string => (typeof content === "string" ? content : content.map((p: { text: string }) => p.text).join(""));

/** How a provider's dialect looks on the wire. */
interface Dialect {
  chatPath: string;
  reply(text: string, stop?: Stop): unknown;
  error(status: number, message: string): unknown;
  system(body: any): string;
  structured(body: any): boolean;
  lastUser(body: any): string;
}

const openaiDialect = (chatPath: string): Dialect => ({
  chatPath,
  reply: (text, stop = "end") => ({
    id: "c1",
    object: "chat.completion",
    created: 0,
    model: "m",
    choices: [{ index: 0, finish_reason: stop === "length" ? "length" : "stop", message: { role: "assistant", content: stop === "refusal" ? null : text, refusal: stop === "refusal" ? "I can't help with that." : null } }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  }),
  error: (status, message) => ({ error: { message, type: status === 401 ? "invalid_request_error" : "error", code: status === 403 ? "permission_denied" : null } }),
  system: (b) => flat(b.messages[0].content),
  structured: (b) => b.response_format?.type === "json_schema",
  lastUser: (b) => flat(b.messages.at(-1).content),
});

const anthropicDialect: Dialect = {
  chatPath: "/v1/messages",
  reply: (text, stop = "end") => ({
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: stop === "refusal" ? [] : [{ type: "text", text }],
    stop_reason: stop === "refusal" ? "refusal" : stop === "length" ? "max_tokens" : "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 10 },
  }),
  error: (status, message) => ({ type: "error", error: { type: status === 401 ? "authentication_error" : status === 403 ? "permission_error" : status === 429 ? "rate_limit_error" : "invalid_request_error", message } }),
  system: (b) => flat(b.system),
  structured: (b) => b.output_config?.format?.type === "json_schema",
  lastUser: (b) => flat(b.messages.at(-1).content),
};

interface Contract {
  name: string;
  dialect: Dialect;
  config: (url: string) => Pick<ProviderConfig, "id" | "baseURL" | "preset" | "apiKey" | "model" | "capabilities">;
  checkRequest: (req: Recorded) => void;
  /** plan 298: the fetch the adapter runs on (Terno AI's: the relay's credential and its own answers read first) */
  fetch?: typeof fetch;
}

/** Plan 298: Pro as a managed request sees it, scripted: one credential at a time, a new one when the relay refuses it. */
function fakeAccess(now = Date.UTC(2026, 10, 28)) {
  const issued: string[] = [];
  const asked: (string | undefined)[] = [];
  let pausedUntil: number | null = null;
  const hints: (number | null)[] = [];
  const access: RelayAccess = {
    credential: async (_signal, rejected) => {
      asked.push(rejected);
      if (!issued.length || rejected === issued.at(-1)) issued.push(`relay-credential-${issued.length}-${"x".repeat(32)}`);
      return issued.at(-1)!;
    },
    pausedUntil: () => pausedUntil,
    paused: (until) => (pausedUntil = until),
    hinted: (until) => hints.push(until),
    now: () => now,
  };
  return { access, issued, asked, pausedUntil: () => pausedUntil, hints: () => hints.length, hintUntil: () => hints.at(-1) };
}
const RELAY_CREDENTIAL = `relay-credential-0-${"x".repeat(32)}`;

function describeProviderContract(c: Contract) {
  describe(`${c.name} provider contract`, () => {
    const stub = new Stub();
    let url = "";
    beforeAll(async () => {
      url = await stub.start();
    });
    afterEach(() => stub.reset());
    afterAll(() => stub.stop());

    const config = (over: Partial<ProviderConfig> = {}): ProviderConfig => ({ ...c.config(url), fetch: c.fetch ?? fetch, timeoutMs: 5000, maxRetries: 0, ...over });
    const chat = (fn: (req: Recorded, n: number) => Reply) => {
      let n = 0;
      stub.handle = (req) => (req.url.split("?")[0] === c.dialect.chatPath ? fn(req, n++) : { status: 404, json: c.dialect.error(404, `no route ${req.url}`) });
    };
    const ok = (wire: unknown = WIRE): Reply => ({ status: 200, json: c.dialect.reply(JSON.stringify(wire)) });

    it("sends a well-formed structured request and returns a validated filter", async () => {
      chat(() => ok());
      const f = await createAi(config()).generateFilter("archiva lo de uber en facturas", ctx);
      expect(f).toEqual({
        name: "Uber",
        explanation: "Archiva recibos de Uber",
        rule: { match: "all", conditions: [{ field: "fromDomain", op: "equals", value: "uber.com" }], actions: [{ type: "addCategory", categoryId: 3 }] },
      });
      const req = stub.requests[0]!;
      expect(req.method).toBe("POST");
      c.checkRequest(req);
      expect(c.dialect.structured(req.body)).toBe(true);
      expect(c.dialect.system(req.body)).toContain("Facturas");
      expect(c.dialect.lastUser(req.body)).toBe("archiva lo de uber en facturas");
    });

    it("feeds the validation error back in a repair turn", async () => {
      chat((_, n) => ok(n === 0 ? INVALID : WIRE));
      await createAi(config()).generateFilter("x", ctx);
      expect(stub.requests).toHaveLength(2);
      expect(c.dialect.lastUser(stub.requests[1]!.body)).toMatch(/invalid: .*actions/);
    });

    it("maps 401 to auth", async () => {
      chat(() => ({ status: 401, json: c.dialect.error(401, "bad key") }));
      await expect(createAi(config()).generateFilter("x", ctx)).rejects.toMatchObject({ kind: "auth", i18n: { key: "errors.ai.keyRejected" } });
    });

    it("maps 403 to a key without permission, still auth (plan 162)", async () => {
      chat(() => ({ status: 403, json: c.dialect.error(403, "not allowed") }));
      await expect(createAi(config()).generateFilter("x", ctx)).rejects.toMatchObject({ kind: "auth", i18n: { key: "errors.ai.noPermission" } });
    });

    it("maps 429 to rate_limited after honouring retry-after", async () => {
      chat(() => ({ status: 429, json: c.dialect.error(429, "slow down"), headers: { "retry-after": "0" } }));
      await expect(createAi(config({ maxRetries: 1 })).generateFilter("x", ctx)).rejects.toMatchObject({ kind: "rate_limited" });
      expect(stub.requests).toHaveLength(2);
    });

    it("maps a hanging server to timeout", async () => {
      chat(() => "hang");
      const started = performance.now();
      await expect(createAi(config({ timeoutMs: 200 })).generateFilter("x", ctx)).rejects.toMatchObject({ kind: "timeout" });
      expect(performance.now() - started).toBeLessThan(2000);
    });

    it("maps refusals to refused and truncation to invalid_output", async () => {
      chat(() => ({ status: 200, json: c.dialect.reply("", "refusal") }));
      await expect(createAi(config()).generateFilter("x", ctx)).rejects.toMatchObject({ kind: "refused" });
      chat(() => ({ status: 200, json: c.dialect.reply('{"name": "Ub', "length") }));
      await expect(createAi(config()).generateFilter("x", ctx)).rejects.toMatchObject({ kind: "invalid_output" });
    });

    it("rejects quickly when aborted", async () => {
      chat(() => "hang");
      const controller = new AbortController();
      const started = performance.now();
      const pending = createAi(config()).generateFilter("x", ctx, controller.signal);
      setTimeout(() => controller.abort(), 30);
      await expect(pending).rejects.toMatchObject({ kind: "cancelled" });
      expect(performance.now() - started).toBeLessThan(500);
    });

    it("downgrades to a schema-in-prompt request when the server rejects structured output", async () => {
      const outputs: string[] = [];
      chat((req, n) => {
        if (n === 0) return { status: 400, json: c.dialect.error(400, "response_format json_schema is not supported by this model") };
        return ok();
      });
      await createAi(config(), { onCapabilities: (cap) => outputs.push(cap.output) }).generateFilter("x", ctx);
      expect(stub.requests).toHaveLength(2);
      expect(c.dialect.structured(stub.requests[1]!.body)).toBe(false);
      expect(c.dialect.system(stub.requests[1]!.body)).toMatch(/JSON Schema[\s\S]*"conditions"[\s\S]*Example:/);
      expect(outputs).toEqual(["json_object"]);
    });

    it("handles <think> blocks and code fences from text-mode models", async () => {
      chat(() => ({ status: 200, json: c.dialect.reply(`<think>uber → facturas</think>\n\`\`\`json\n${JSON.stringify(WIRE)}\n\`\`\``) }));
      const ai = createAi(config({ capabilities: { output: "text", contextTokens: null, embeddings: false, probedAt: 1 } }));
      await expect(ai.generateFilter("x", ctx)).resolves.toMatchObject({ name: "Uber" });
      expect(c.dialect.structured(stub.requests[0]!.body)).toBe(false);
    });

    it("summarizes a thread through the same ladder, structured, at low effort, with mail only in the user turn", async () => {
      const summary = { summary: "Ana proposes the 19th.", items: [{ kind: "date", text: "Moved to 19 March", message: "m1" }, { kind: "action", text: "Invented", message: "m9" }] };
      chat(() => ok(summary));
      const thread = [{ label: "m1", from: "Ana <ana@books.test>", date: "2026-11-01", own: false, text: "A secret canary-4d2 sentence." }];
      const r = await createAi(config()).summarize({ subject: "Contract", thread, language: "es", today: "2026-11-04" });
      expect(r).toEqual({ summary: "Ana proposes the 19th.", items: [{ kind: "date", text: "Moved to 19 March", message: "m1" }] });
      const req = stub.requests[0]!;
      expect(c.dialect.structured(req.body)).toBe(true);
      expect(c.dialect.system(req.body)).toContain("Write in Spanish");
      expect(c.dialect.system(req.body)).not.toContain("canary-4d2");
      expect(c.dialect.lastUser(req.body)).toContain("canary-4d2");
    });

    it("asks for a reasoning effort only when a request sets one, and only where the model documents it", async () => {
      chat(() => ok());
      const base = { system: "s", messages: [{ role: "user" as const, content: "x" }], output: "text" as const, maxTokens: 50, signal: new AbortController().signal };
      await transportFor(config()).complete({ ...base, reasoningEffort: "low" });
      expect(stub.requests[0]!.body.reasoning_effort).toBe(c.name.startsWith("openai") ? "low" : undefined);
      await transportFor(config()).complete(base);
      expect(stub.requests[1]!.body.reasoning_effort).toBeUndefined();
      // plan 279: verbosity goes exactly where reasoning_effort does
      await transportFor(config()).complete({ ...base, verbosity: "low" });
      expect(stub.requests[2]!.body.verbosity).toBe(c.name.startsWith("openai") ? "low" : undefined);
      expect(stub.requests[1]!.body.verbosity).toBeUndefined();
    });

    it("gives a summary's failures the kinds the worker acts on", async () => {
      const thread = [{ label: "m1", from: "Ana", date: "2026-11-01", own: false, text: "Hello" }];
      const go = () => createAi(config()).summarize({ subject: "S", thread, language: "en", today: "2026-11-04" });
      chat(() => ({ status: 401, json: c.dialect.error(401, "bad key") }));
      await expect(go()).rejects.toMatchObject({ kind: "auth" });
      chat(() => ({ status: 200, json: c.dialect.reply("", "refusal") }));
      await expect(go()).rejects.toMatchObject({ kind: "refused" });
      chat(() => ({ status: 200, json: c.dialect.reply('{"summary": "Ana', "length") }));
      await expect(go()).rejects.toMatchObject({ kind: "invalid_output" });
    });

    it("sends malformed JSON to repair", async () => {
      chat((_, n) => (n === 0 ? { status: 200, json: c.dialect.reply("{ not json") } : ok()));
      await expect(createAi(config({ capabilities: { output: "json_object", contextTokens: null, embeddings: false, probedAt: 1 } })).generateFilter("x", ctx)).resolves.toMatchObject({
        name: "Uber",
      });
      expect(c.dialect.lastUser(stub.requests[1]!.body)).toMatch(/malformed JSON|no JSON object/);
    });
  });
}

const PROBED_SCHEMA = { output: "json_schema", contextTokens: null, embeddings: false, probedAt: 1 } as const;
const openaiAuth = (key: string) => (req: Recorded) => expect(req.headers.authorization).toBe(`Bearer ${key}`);

describeProviderContract({
  name: "anthropic",
  dialect: anthropicDialect,
  config: (url) => ({ id: "anthropic", baseURL: url, apiKey: "sk-ant-test", model: "claude-opus-5-5" }),
  checkRequest: (req) => {
    expect(req.url).toBe("/v1/messages?beta=true");
    expect(req.headers.authorization).toBe("Bearer sk-ant-test");
    expect(req.body.model).toBe("claude-opus-5-5");
    expect(req.body.output_config.effort).toBe("low");
    expect(req.body.output_config.format.schema.properties.conditions).toBeDefined();
  },
});

describeProviderContract({
  name: "openai",
  dialect: openaiDialect("/v1/chat/completions"),
  config: (url) => ({ id: "openai", baseURL: `${url}/v1`, apiKey: "sk-openai-test", model: "gpt-6-luna" }),
  checkRequest: (req) => {
    openaiAuth("sk-openai-test")(req);
    expect(req.headers["openai-organization"]).toBeUndefined();
    expect(req.headers["openai-project"]).toBeUndefined();
    expect(req.body.model).toBe("gpt-6-luna");
    expect(req.body.max_completion_tokens).toBeGreaterThan(0);
    // a filter keeps the default it was tuned at: only a job measured at another asks for one (plan 202)
    expect(req.body.reasoning_effort).toBeUndefined();
    expect(req.body.response_format.json_schema).toMatchObject({ name: "filter", strict: true });
  },
});

// plan 298: Terno AI: the same adapters through Terno's relay (cloud-protocol's RELAY_PATHS), the relay's credential as
// the key in the header the relay reads for each, and the user's own key nowhere
describeProviderContract({
  name: "anthropic, through Terno's relay",
  dialect: { ...anthropicDialect, chatPath: "/v1/ai/anthropic/v1/messages" },
  config: (url) => ({ id: "anthropic", baseURL: `${url}/v1/ai/anthropic`, apiKey: "terno-relay", model: "claude-opus-5-5" }),
  fetch: relayFetch(fakeAccess().access, "anthropic", fetch),
  checkRequest: (req) => {
    expect(req.url).toBe("/v1/ai/anthropic/v1/messages?beta=true");
    expect(req.headers["x-api-key"]).toBe(RELAY_CREDENTIAL);
    expect(req.headers.authorization).toBeUndefined();
    // plan 305: no feature given, no feature header
    expect(req.headers["x-terno-feature"]).toBeUndefined();
    expect(req.body.model).toBe("claude-opus-5-5");
  },
});

describeProviderContract({
  name: "openai, through Terno's relay",
  dialect: openaiDialect("/v1/ai/openai/v1/chat/completions"),
  config: (url) => ({ id: "openai", baseURL: `${url}/v1/ai/openai/v1`, apiKey: "terno-relay", model: "gpt-6-luna" }),
  fetch: relayFetch(fakeAccess().access, "openai", fetch),
  checkRequest: (req) => {
    openaiAuth(RELAY_CREDENTIAL)(req);
    expect(req.headers["x-api-key"]).toBeUndefined();
    expect(req.body.model).toBe("gpt-6-luna");
  },
});

// plan 305: the job the request is for, in its own header, beside the credential
describeProviderContract({
  name: "openai, through Terno's relay, for a feature",
  dialect: openaiDialect("/v1/ai/openai/v1/chat/completions"),
  config: (url) => ({ id: "openai", baseURL: `${url}/v1/ai/openai/v1`, apiKey: "terno-relay", model: "gpt-6-luna" }),
  fetch: relayFetch(fakeAccess().access, "openai", fetch, "summary"),
  checkRequest: (req) => {
    openaiAuth(RELAY_CREDENTIAL)(req);
    expect(req.headers["x-terno-feature"]).toBe("summary");
  },
});

describe("Terno's relay answering for itself (plan 298)", () => {
  const stub = new Stub();
  let url = "";
  beforeAll(async () => {
    url = await stub.start();
  });
  afterEach(() => stub.reset());
  afterAll(() => stub.stop());
  const managed = (upstream: "anthropic" | "openai" | "jev", f = fakeAccess()) => ({
    ...f,
    config: relayConfig({ upstream, baseURL: `${url}${{ anthropic: "/v1/ai/anthropic", openai: "/v1/ai/openai/v1", jev: "/v1/ai/jev" }[upstream]}`, model: { anthropic: "claude-opus-5-5", openai: "gpt-6-luna", jev: "jev-latest" }[upstream], access: f.access, fetch }),
  });
  const until = Date.UTC(2026, 11, 12, 12);

  it.each(["anthropic", "openai"] as const)("%s: the guard pauses Terno AI until its date, said plainly, with no retry and nothing more sent", async (upstream) => {
    stub.handle = () => ({ status: 429, json: { error: "ai_guard", until }, headers: { "retry-after": "0" } });
    const m = managed(upstream);
    const error = await createAi({ ...m.config, maxRetries: 2 }).generateFilter("x", ctx).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: "paused", until, i18n: { key: "errors.ai.managed.paused", params: { date: expect.stringMatching(/12/) } } });
    expect(stub.requests).toHaveLength(1);
    expect(m.pausedUntil()).toBe(until);
    await expect(createAi(m.config).generateFilter("x", ctx)).rejects.toMatchObject({ kind: "paused" });
    expect(stub.requests).toHaveLength(1);
  });

  it("plan 308: an answer carrying the upgrade hint tells Pro, once per answer; one without (or an error) doesn't", async () => {
    const m = managed("anthropic");
    const renews = Date.UTC(2026, 11, 1);
    stub.handle = () => ({ status: 200, json: anthropicDialect.reply(JSON.stringify(WIRE)), headers: { "x-terno-hint": "upgrade", "x-terno-hint-until": String(renews) } });
    await createAi(m.config).generateFilter("x", ctx);
    expect(m.hints()).toBe(1);
    // with when the month's allowance renews
    expect(m.hintUntil()).toBe(renews);
    stub.handle = () => ({ status: 200, json: anthropicDialect.reply(JSON.stringify(WIRE)), headers: { "x-terno-hint": "something-else" } });
    await createAi(m.config).generateFilter("x", ctx);
    stub.handle = () => ({ status: 429, json: { error: "ai_guard", until }, headers: { "x-terno-hint": "upgrade" } });
    await createAi(m.config).generateFilter("x", ctx).catch(() => {});
    expect(m.hints()).toBe(1);
  });

  it("JEV: the guard pauses it too, before its reader calls it a rate limit", async () => {
    stub.handle = () => ({ status: 429, json: { error: "ai_guard", until } });
    const m = managed("jev");
    await expect(createAi(m.config).classify({ items: [{ id: "a", text: "Tu factura" }], labels: ["Bills"], instructions: "" })).rejects.toMatchObject({ kind: "paused", until });
    expect(stub.requests.map((r) => [r.url, r.headers.authorization])).toEqual([["/v1/ai/jev/v1/systemone", `Bearer ${RELAY_CREDENTIAL}`]]);
  });

  it("another 429 is the upstream's rate limit: Terno AI's, with the wait it asked for (plan 362)", async () => {
    stub.handle = () => ({ status: 429, json: { type: "error", error: { type: "rate_limit_error", message: "slow down" } }, headers: { "retry-after": "30" } });
    await expect(createAi(managed("anthropic").config).generateFilter("x", ctx)).rejects.toMatchObject({ kind: "rate_limited", retryAfterMs: 30_000, i18n: { key: "errors.ai.managed.busy" } });
    expect(stub.requests).toHaveLength(1);
  });

  // plan 362: Terno's own key out of quota or credit is Terno's to fix: it passes, never the user's key ("auth"), never paused
  it.each([
    ["openai", 429, { error: { message: "You exceeded your current quota", type: "insufficient_quota", code: "insufficient_quota" } }],
    ["anthropic", 402, { type: "error", error: { type: "billing_error", message: "Billing issue" } }],
    ["anthropic", 400, { type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } }],
  ] as const)("%s %i on Terno's key: rate_limited in Terno AI's words, with OpenAI's exact wait", async (upstream, status, json) => {
    stub.handle = () => ({ status, json, headers: { "retry-after-ms": "1500" } });
    const m = managed(upstream);
    await expect(createAi(m.config).generateFilter("x", ctx)).rejects.toMatchObject({ kind: "rate_limited", retryAfterMs: 1500, i18n: { key: "errors.ai.managed.busy" } });
    expect(m.pausedUntil()).toBeNull();
  });

  it.each([
    ["an upstream's 529", 529, { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }],
    ["an upstream's 500", 500, { error: { message: "boom" } }],
    ["the relay's own 502", 502, { error: "upstream" }],
  ] as const)("%s is unavailable, in Terno AI's words", async (_, status, json) => {
    stub.handle = () => ({ status, json, headers: { "retry-after": "5" } });
    await expect(createAi(managed("anthropic").config).generateFilter("x", ctx)).rejects.toMatchObject({ kind: "unavailable", retryAfterMs: 5000, i18n: { key: "errors.ai.managed.failed" } });
  });

  it("a structured-output 400 still reaches the ladder, which downgrades", async () => {
    let n = 0;
    stub.handle = () => (n++ === 0 ? { status: 400, json: { error: { message: "response_format json_schema is not supported by this model" } } } : { status: 200, json: openaiDialect("").reply(JSON.stringify(WIRE)) });
    await expect(createAi(managed("openai").config).generateFilter("x", ctx)).resolves.toMatchObject({ name: "Uber" });
    expect(stub.requests).toHaveLength(2);
  });

  it("JEV: a 5xx keeps its wait too", async () => {
    stub.handle = () => ({ status: 503, json: { error: "busy" }, headers: { "retry-after": "7" } });
    await expect(createAi(managed("jev").config).classify({ items: [{ id: "a", text: "Tu factura" }], labels: ["Bills"], instructions: "" })).rejects.toMatchObject({ kind: "unavailable", retryAfterMs: 7000 });
  });

  it.each(["anthropic", "openai"] as const)("%s: a refused credential is replaced once, then a plain error, never the user's key's", async (upstream) => {
    stub.handle = () => ({ status: 401, json: { error: "unauthorized" } });
    const m = managed(upstream);
    await expect(createAi(m.config).generateFilter("x", ctx)).rejects.toMatchObject({ kind: "auth", i18n: { key: "errors.ai.managed.refused" } });
    expect(stub.requests).toHaveLength(2);
    expect(m.asked).toEqual([undefined, m.issued[0]]);
    const sent = stub.requests.map((r) => (upstream === "anthropic" ? r.headers["x-api-key"] : r.headers.authorization));
    expect(sent).toEqual(upstream === "anthropic" ? m.issued : m.issued.map((t) => `Bearer ${t}`));
  });

  // Astra's review (11): only the month's guard pauses; the relay's other answers are this request's alone
  it("ai_busy: a moment's wait and another try, twice at most, then a rate limit; never a pause", async () => {
    let n = 0;
    stub.handle = () => (n++ === 0 ? { status: 429, json: { error: "ai_busy", until: Date.now() + 50 } } : { status: 200, json: anthropicDialect.reply(JSON.stringify(WIRE)) });
    const m = managed("anthropic", fakeAccess(Date.now()));
    await expect(createAi(m.config).generateFilter("x", ctx)).resolves.toMatchObject({ name: "Uber" });
    expect(stub.requests).toHaveLength(2);
    stub.reset();
    stub.handle = () => ({ status: 429, json: { error: "ai_busy", until: Date.now() + 10 } });
    await expect(createAi(m.config).generateFilter("x", ctx)).rejects.toMatchObject({ kind: "rate_limited", i18n: { key: "errors.ai.managed.busy" } });
    expect(stub.requests).toHaveLength(3);
    expect(m.pausedUntil()).toBeNull();
  });

  it("too_large and already_processed fail that request alone, with no retry and no pause", async () => {
    const m = managed("openai", fakeAccess(Date.now()));
    stub.handle = () => ({ status: 413, json: { error: "too_large" } });
    await expect(createAi(m.config).generateFilter("x", ctx)).rejects.toMatchObject({ kind: "invalid_output", i18n: { key: "errors.ai.managed.tooLarge" } });
    expect(stub.requests).toHaveLength(1);
    stub.handle = () => ({ status: 409, json: { error: "already_processed" } });
    await expect(createAi(m.config).generateFilter("x", ctx)).rejects.toMatchObject({ kind: "unavailable", i18n: { key: "errors.ai.managed.failed" } });
    expect(stub.requests).toHaveLength(2);
    expect(m.pausedUntil()).toBeNull();
  });

  // Astra's review (15): OpenAI's prompt-cache fields reach the relay as they would reach OpenAI (plan 291)
  it("OpenAI through the relay: explicit prompt caching, breakpoints and all", async () => {
    stub.handle = () => ({ status: 200, json: openaiDialect("").reply("ok") });
    const marked = { system: [{ text: "The rules every call shares.", cache: true }, { text: "It arrived Monday." }], messages: [{ role: "user" as const, content: "the mail" }], output: "text" as const, maxTokens: 50, signal: new AbortController().signal };
    await transportFor(managed("openai").config).complete(marked);
    const body = stub.requests[0]!.body;
    expect(stub.requests[0]!.url).toBe("/v1/ai/openai/v1/chat/completions");
    expect(body.prompt_cache_options).toEqual({ mode: "explicit" });
    expect(body.messages[0].content[0]).toMatchObject({ prompt_cache_breakpoint: { mode: "explicit" } });
  });

  it("a refused credential replaced: the request goes through on the new one", async () => {
    stub.handle = (req) => (req.headers["x-api-key"] === RELAY_CREDENTIAL ? { status: 403, json: { error: "not_pro" } } : { status: 200, json: anthropicDialect.reply(JSON.stringify(WIRE)) });
    await expect(createAi(managed("anthropic").config).generateFilter("x", ctx)).resolves.toMatchObject({ name: "Uber" });
    expect(stub.requests).toHaveLength(2);
  });
});

describeProviderContract({
  name: "compatible (OpenRouter)",
  dialect: openaiDialect("/api/v1/chat/completions"),
  // as after a successful Test connection: compatible servers are not assumed to do json_schema
  config: (url) => ({ id: "compatible", preset: "openrouter", baseURL: `${url}/api/v1`, apiKey: "sk-or-test", model: "qwen/qwen3-32b", capabilities: PROBED_SCHEMA }),
  checkRequest: (req) => {
    openaiAuth("sk-or-test")(req);
    expect(req.headers["http-referer"]).toBe("https://terno.app");
    expect(req.headers["x-title"]).toBe("Terno");
    // plan 582: never to a service that may keep or train on it
    expect(req.body.provider).toEqual({ data_collection: "deny" });
    expect(req.body.max_tokens).toBeGreaterThan(0);
    // a model Terno doesn't know may reject it
    expect(req.body.reasoning_effort).toBeUndefined();
    expect(req.body.response_format.json_schema).toMatchObject({ name: "filter", strict: true });
  },
});

describeProviderContract({
  name: "compatible (Azure)",
  dialect: openaiDialect("/openai/deployments/terno-gpt/chat/completions"),
  config: (url) => ({ id: "compatible", preset: "azure", baseURL: url, apiKey: "azure-key", model: "terno-gpt", capabilities: PROBED_SCHEMA }),
  checkRequest: (req) => {
    expect(req.headers["api-key"]).toBe("azure-key");
    expect(req.headers.authorization).toBeUndefined();
    expect(new URL(req.url, "http://x").searchParams.get("api-version")).toBe("2024-10-21");
    // OpenRouter's own field: another server may refuse it
    expect(req.body.provider).toBeUndefined();
    expect(req.body.response_format.json_schema).toMatchObject({ name: "filter", strict: true });
  },
});

describeProviderContract({
  name: "ollama",
  dialect: openaiDialect("/v1/chat/completions"),
  config: (url) => ({ id: "ollama", baseURL: `${url}/v1`, apiKey: null, model: "qwen3:8b" }),
  checkRequest: (req) => {
    // no user key exists for local servers: only the SDK-required placeholder is sent
    openaiAuth("local")(req);
    expect(req.body.model).toBe("qwen3:8b");
    expect(req.body.response_format.json_schema).toMatchObject({ name: "filter", strict: true });
  },
});

describeProviderContract({
  name: "lmstudio",
  dialect: openaiDialect("/v1/chat/completions"),
  config: (url) => ({ id: "lmstudio", baseURL: `${url}/v1`, apiKey: null, model: "qwen2.5-7b-instruct" }),
  checkRequest: (req) => {
    openaiAuth("local")(req);
    expect(req.body.response_format.json_schema).toMatchObject({ name: "filter", strict: true });
  },
});

it("asks OpenAI for an effort only on the models Terno routes to, whose docs say they take it", () => {
  expect(takesReasoningEffort("gpt-6-luna")).toBe(true);
  expect(takesReasoningEffort("gpt-6-sol")).toBe(true);
  expect(takesReasoningEffort("gpt-6.1-terra")).toBe(true);
  expect(takesReasoningEffort("gpt-4o-mini")).toBe(false);
});

describe("OpenRouter's data rule (plan 582)", () => {
  const providerAsked = async (config: Partial<ProviderConfig>) => {
    let body: any;
    const fetcher = (async (_url: string, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return new Response("{}", { status: 400, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const t = transportFor({ id: "compatible", model: "m", apiKey: "k", fetch: fetcher, timeoutMs: 1000, maxRetries: 0, ...config });
    const request: CompletionRequest = { system: "s", messages: [{ role: "user", content: "u" }], maxTokens: 10, output: "text", signal: new AbortController().signal };
    await t.complete(request).catch(() => {});
    const whole = body;
    expect(whole?.model).toBe("m");
    body = undefined;
    await (async () => { for await (const _ of t.stream!(request)); })().catch(() => {});
    expect(body?.stream).toBe(true);
    expect(body.provider).toEqual(whole.provider);
    return whole.provider;
  };

  it("goes with every request OpenRouter gets, its address typed as a custom server's included, and to no one else", async () => {
    const deny = { data_collection: "deny" };
    expect(await providerAsked({ preset: "openrouter" })).toEqual(deny);
    expect(await providerAsked({ preset: "custom", baseURL: "https://openrouter.ai/api/v1" })).toEqual(deny);
    expect(await providerAsked({ preset: "custom", baseURL: "https://eu.openrouter.ai/api/v1" })).toEqual(deny);
    expect(await providerAsked({ baseURL: "https://OpenRouter.ai/api/v1" })).toEqual(deny);
    // OpenAI's own choice pointed there
    expect(await providerAsked({ id: "openai", baseURL: "https://openrouter.ai/api/v1" })).toEqual(deny);
    expect(await providerAsked({ preset: "custom", baseURL: "https://notopenrouter.ai/v1" })).toBeUndefined();
    expect(await providerAsked({ preset: "custom", baseURL: "https://openrouter.ai.example.com/v1" })).toBeUndefined();
    expect(await providerAsked({ preset: "groq" })).toBeUndefined();
  });
});

describe("model discovery", () => {
  const stub = new Stub();
  let url = "";
  beforeAll(async () => {
    url = await stub.start();
  });
  afterEach(() => stub.reset());
  afterAll(() => stub.stop());
  const cfg = (over: Partial<ProviderConfig>): ProviderConfig => ({ id: "ollama", model: "", apiKey: null, fetch, timeoutMs: 3000, maxRetries: 0, baseURL: `${url}/v1`, ...over });

  it("Ollama: lists /api/tags, marks loaded models and reads the selected model's context from /api/show", async () => {
    stub.handle = (req) => {
      if (req.url === "/api/tags") return { status: 200, json: { models: [{ name: "qwen3:8b", size: 5_200_000_000 }, { name: "llama3.2:latest", size: 2_000_000_000 }] } };
      if (req.url === "/api/ps") return { status: 200, json: { models: [{ name: "qwen3:8b" }] } };
      if (req.url === "/api/show") return { status: 200, json: { model_info: { "general.architecture": "qwen3", "qwen3.context_length": 40960 } } };
      return { status: 404 };
    };
    const models = await discoverModels(cfg({ model: "qwen3:8b" }), AbortSignal.timeout(2000));
    expect(models).toEqual([
      { id: "qwen3:8b", sizeBytes: 5_200_000_000, loaded: true, contextTokens: 40960 },
      { id: "llama3.2:latest", sizeBytes: 2_000_000_000, loaded: false },
    ]);
    expect(stub.requests.find((r) => r.url === "/api/show")!.body).toEqual({ model: "qwen3:8b" });
  });

  it("LM Studio: prefers /api/v0 (context, loaded state, no embedding models)", async () => {
    stub.handle = (req) =>
      req.url === "/api/v0/models"
        ? {
            status: 200,
            json: {
              data: [
                { id: "qwen2.5-7b-instruct", type: "llm", state: "loaded", max_context_length: 32768 },
                { id: "nomic-embed", type: "embeddings", state: "not-loaded", max_context_length: 2048 },
              ],
            },
          }
        : { status: 404 };
    expect(await discoverModels(cfg({ id: "lmstudio" }), AbortSignal.timeout(2000))).toEqual([{ id: "qwen2.5-7b-instruct", contextTokens: 32768, loaded: true }]);
  });

  it("LM Studio: falls back to /v1/models when /api/v0 is missing", async () => {
    stub.handle = (req) =>
      req.url === "/v1/models" ? { status: 200, json: { object: "list", data: [{ id: "mistral-7b", object: "model", created: 0, owned_by: "x" }] } } : { status: 404, json: {} };
    expect(await discoverModels(cfg({ id: "lmstudio" }), AbortSignal.timeout(2000))).toEqual([{ id: "mistral-7b" }]);
    expect(stub.requests.map((r) => r.url)).toEqual(["/api/v0/models", "/v1/models"]);
  });

  it("OpenAI-compatible: paginates /v1/models with the key and keeps context lengths servers add", async () => {
    stub.handle = () => ({ status: 200, json: { object: "list", data: [{ id: "qwen/qwen3-32b", name: "Qwen3 32B", context_length: 131072, object: "model", created: 0, owned_by: "x" }] } });
    const models = await discoverModels(cfg({ id: "compatible", preset: "openrouter", apiKey: "sk-or", baseURL: `${url}/api/v1` }), AbortSignal.timeout(2000));
    expect(models).toEqual([{ id: "qwen/qwen3-32b", label: "Qwen3 32B", contextTokens: 131072 }]);
    expect(stub.requests[0]!.headers.authorization).toBe("Bearer sk-or");
  });

  it("a closed local port is 'unavailable' with a hint, in well under 100 ms", async () => {
    const closed = new Stub();
    const closedUrl = await closed.start();
    closed.stop();
    await new Promise((r) => setTimeout(r, 10));
    const started = performance.now();
    const err = await discoverModels(cfg({ baseURL: `${closedUrl}/v1` }), AbortSignal.timeout(2000)).catch((e) => e);
    expect(performance.now() - started).toBeLessThan(100);
    expect(err).toMatchObject({ kind: "unavailable", message: expect.stringMatching(/Couldn’t find Ollama at 127\.0\.0\.1:\d+/), i18n: { key: "errors.ai.notRunning", params: { provider: "Ollama", host: expect.stringMatching(/^127\.0\.0\.1:\d+$/) } } });
    const chatErr = await createAi(cfg({ baseURL: `${closedUrl}/v1`, model: "qwen3:8b" })).generateFilter("x", ctx).catch((e) => e);
    expect(chatErr).toMatchObject({ kind: "unavailable" });
  });

  it("an unprobed compatible server is asked for json_object; the strict schema sent to json_schema servers is pinned", async () => {
    let schema: unknown;
    stub.handle = (req) => {
      if (req.body.response_format?.type === "json_schema") schema = req.body.response_format.json_schema.schema;
      return { status: 200, json: openaiDialect("").reply(JSON.stringify(WIRE)) };
    };
    await createAi(cfg({ id: "compatible", preset: "custom", model: "m" })).generateFilter("x", ctx);
    expect(stub.requests[0]!.body.response_format).toEqual({ type: "json_object" });
    await createAi(cfg({ id: "openai", apiKey: "k", model: "m" })).generateFilter("x", ctx);
    expect(JSON.stringify(schema)).not.toMatch(/"(minimum|maximum|format|pattern)"/);
    expect(schema).toMatchSnapshot();
  });

  it("probe walks the ladder from the top and reports latency, real output mode and a context warning", async () => {
    stub.handle = (req) => {
      if (req.url === "/v1/chat/completions") {
        if (req.body.response_format?.type === "json_schema") return { status: 400, json: { error: { message: "Invalid schema for response_format 'probe'" } } };
        return { status: 200, json: openaiDialect("").reply('{"ok": true}') };
      }
      if (req.url === "/api/tags") return { status: 200, json: { models: [{ name: "tiny:1b", size: 1 }] } };
      if (req.url === "/api/show") return { status: 200, json: { model_info: { "llama.context_length": 2048 } } };
      return { status: 404, json: {} };
    };
    const result = await probe(cfg({ model: "tiny:1b" }), AbortSignal.timeout(3000));
    expect(result.capabilities).toMatchObject({ output: "json_object", contextTokens: 2048, embeddings: true, probedAt: expect.any(Number) });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.warning).toEqual({ key: "backend.ai.contextWindow", params: { tokens: 2048, needed: expect.any(Number) }, message: expect.stringMatching(/^The model accepts 2,048 tokens of context; rules need about [\d,]+\.$/) });
  });
});
