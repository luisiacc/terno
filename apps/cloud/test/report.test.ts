import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { errorCode } from "../src/relay/provider-error";
import { buildEvent, buildLimitEvent } from "../src/report";
import { proAccount, startWorker, type Harness, type ProAccount } from "./harness";

// Plan 303: the server's own bugs, to Sentry, and nothing from the request.
const DSN = "https://publickey@o1.ingest.sentry.io/123";
const CANARY = "CANARY-9d1e-never-reported";

let h: Harness;
beforeAll(async () => (h = await startWorker({ vars: { SENTRY_DSN: DSN } })));
afterAll(() => h.dispose());

/** the reports sent so far, once the ones in flight (waitUntil) have arrived */
async function reports(n: number, within = 3_000): Promise<{ header: Record<string, unknown>; event: Record<string, unknown>; raw: string; headers: Record<string, string>; url: string }[]> {
  const end = Date.now() + within;
  while (h.sentryCalls.length < n && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  return h.sentryCalls.map((call) => {
    const [header, , event] = call.body.split("\n");
    return { header: JSON.parse(header!), event: JSON.parse(event!), raw: call.body, headers: call.headers, url: call.url };
  });
}
const clear = () => (h.sentryCalls.length = 0);

describe("plan 303: the server's errors in Sentry", () => {
  it("a handler's unexpected throw sends one report: our frames, the route and request id, never the request or the message", async () => {
    clear();
    // a missing table: a real bug's shape (D1 throws, and its message names the table)
    await h.db.prepare("ALTER TABLE throttles RENAME TO throttles_gone").run();
    try {
      const res = await h.fetch("/v1/installs", { method: "POST", headers: { "content-type": "application/json", "x-canary": CANARY, cookie: CANARY }, body: JSON.stringify({ note: CANARY }) });
      expect([res.status, await res.json()]).toEqual([500, { error: "unavailable" }]);
      const rid = res.headers.get("x-request-id");
      const [report, ...more] = await reports(1);
      expect(more).toEqual([]);
      expect(report!.url).toBe("https://o1.ingest.sentry.io/api/123/envelope/");
      expect(report!.headers["x-sentry-auth"]).toContain("sentry_key=publickey");
      expect(report!.header).toMatchObject({ event_id: report!.event.event_id, dsn: "https://publickey@o1.ingest.sentry.io/123" });
      expect(report!.event).toMatchObject({
        level: "error",
        environment: "dev",
        release: "cloud@dev",
        tags: { proc: "cloud", route: "POST /v1/installs", where: "request" },
        contexts: { terno: { rid, route: "POST /v1/installs", where: "request", status: 500 } },
      });
      expect(report!.event.event_id).toMatch(/^[0-9a-f]{32}$/);
      const exception = (report!.event.exception as { values: { type: string; value: string; stacktrace?: { frames: { filename: string }[] } }[] }).values[0]!;
      expect(exception.value).toBe("");
      // a D1 failure comes from inside the binding: no frame of ours, and none of anyone else's
      for (const f of exception.stacktrace?.frames ?? []) expect(f.filename).toBe("app:///worker.mjs");
      // nothing from the request, and not the error's message (it names the table)
      expect(report!.raw).not.toContain(CANARY);
      expect(report!.raw).not.toContain("throttles");
    } finally {
      await h.db.prepare("ALTER TABLE throttles_gone RENAME TO throttles").run();
    }
  });

  it("a refusal is the app's answer, not a bug: nothing is sent", async () => {
    clear();
    expect((await h.post("/v1/checkout", {})).status).toBe(401);
    expect((await h.post("/v1/nowhere", {})).status).toBe(404);
    expect(await reports(1, 300)).toEqual([]);
  });

  it("a background job's failure (the relay's sweep) is reported with its name; the answer has already gone out", async () => {
    const pro = await proAccount(h, "report-sweep@example.com");
    // a lost Worker's reservation the sweep will try to settle, and a trigger that makes that fail
    await h.db
      .prepare("INSERT INTO ai_ledger (account_id, period, request_id, upstream, model, attempt, reserved_micros, settled_micros, state, created_at) VALUES (?, 'old', 'stale-row', 'anthropic', 'claude-haiku-5-5', 1, 0, 0, 'dispatched', 0)")
      .bind(pro.accountId)
      .run();
    await h.db.prepare(`CREATE TRIGGER fail_sweep BEFORE UPDATE ON ai_ledger WHEN OLD.request_id = 'stale-row' BEGIN SELECT RAISE(ABORT, '${CANARY}'); END`).run();
    try {
      clear();
      h.setUpstream(() => Response.json({ content: [], usage: { input_tokens: 1, output_tokens: 1 } }));
      const res = await h.post("/v1/ai/anthropic/v1/messages", { model: "claude-haiku-5-5", max_tokens: 50, messages: [{ role: "user", content: "hi" }] }, undefined, { "x-api-key": pro.credential, "anthropic-version": "2023-06-01" });
      expect(res.status).toBe(200);
      const [report] = await reports(1);
      expect(report!.event).toMatchObject({ tags: { proc: "cloud", route: "POST /v1/ai/anthropic", where: "sweep" }, contexts: { terno: { where: "sweep", status: 200 } } });
      expect(report!.raw).not.toContain(CANARY);
    } finally {
      await h.db.prepare("DROP TRIGGER fail_sweep").run();
    }
  });

  // a provider dropping its answer after the headers (relay: res.text() rejecting) is answered 502 upstream_failed and
  // not reported; Miniflare hands the Worker an empty body instead of an error, so that path is checked by reading

  it("a redirect from the ingest isn't followed: the report goes nowhere else", async () => {
    clear();
    h.setSentry(() => new Response(null, { status: 307, headers: { location: "https://elsewhere.example/collect" } }));
    await h.db.prepare("ALTER TABLE throttles RENAME TO throttles_gone").run();
    try {
      expect((await h.post("/v1/installs", {})).status).toBe(500);
      await reports(2, 500);
      expect(h.sentryCalls.map((c) => new URL(c.url).host)).toEqual(["o1.ingest.sentry.io"]);
    } finally {
      await h.db.prepare("ALTER TABLE throttles_gone RENAME TO throttles").run();
      h.setSentry(() => new Response("{}", { status: 200 }));
    }
  });

  it("without a DSN, or with one that isn't Sentry's, nothing is sent and the request still answers", async () => {
    const variants: Record<string, string>[] = [{}, { SENTRY_DSN: "https://key@collector.example/1" }, { SENTRY_DSN: "off" }];
    for (const vars of variants) {
      const quiet = await startWorker({ vars });
      try {
        await quiet.db.prepare("ALTER TABLE throttles RENAME TO throttles_gone").run();
        expect((await quiet.post("/v1/installs", {})).status).toBe(500);
        await new Promise((r) => setTimeout(r, 200));
        expect(quiet.sentryCalls).toEqual([]);
      } finally {
        await quiet.dispose();
      }
    }
  });

  it("an error in our own code: its frames (the Worker's bundle only, outermost first), a known class, an HTTP status, never the message", () => {
    const error = Object.assign(new TypeError(`Cannot read properties of undefined (reading '${CANARY}')`), { status: 503 });
    error.stack = [
      `TypeError: Cannot read properties of undefined (reading '${CANARY}')`,
      "    at mint (index.js:812:21)",
      "    at async entitlement (index.js:640:5)",
      `    at ${CANARY}@evil.example:1:2`,
      "    at node:internal/process:1:1",
      "    at async Object.fetch (index.js:1201:13)",
    ].join("\n");
    const event = buildEvent({ env: { ENVIRONMENT: "staging", CF_VERSION_METADATA: { id: "7b6b6c21-799d-4392-b5dc-f8854142f38a" } }, rid: "r1", route: "POST /v1/entitlement" }, error, "request", 500, 1_800_000_000_000);
    const raw = JSON.stringify(event);
    expect(raw).not.toContain(CANARY);
    expect(event).toMatchObject({ release: "cloud@7b6b6c21-799d-4392-b5dc-f8854142f38a", environment: "staging", timestamp: 1_800_000_000, fingerprint: ["TypeError", "POST /v1/entitlement", "request", "mint"] });
    expect(event.exception.values[0]).toMatchObject({ type: "TypeError", value: "HTTP 503" });
    expect(event.exception.values[0]!.stacktrace!.frames.map((f) => [f.function, f.filename, f.lineno])).toEqual([
      ["async Object.fetch", "app:///index.js", 1201],
      ["async entitlement", "app:///index.js", 640],
      ["mint", "app:///index.js", 812],
    ]);
    // a class we don't know says nothing about itself
    class SecretLeakingError extends Error {}
    expect(buildEvent({ env: { ENVIRONMENT: "dev" }, rid: "r", route: "x" }, Object.assign(new SecretLeakingError("x"), { name: CANARY }), "request", 500, 0).exception.values[0]!.type).toBe("Error");
  });
});

describe("plan 346: a provider's limit on Terno's key is reported", () => {
  const anthropic = { model: "claude-sonnet-5-5", max_tokens: 50, messages: [{ role: "user", content: `Summarize: ${CANARY}` }] };
  const openai = { model: "gpt-6-luna", messages: [{ role: "user", content: `Summarize: ${CANARY}` }], max_completion_tokens: 50 };
  const jev = { model: "jev-latest", state: { message: CANARY }, questions: { label: { type: "choice", instructions: "Which option?", criteria: { work: null, none_of_these: "None fits" } } } };
  const asAnthropic = (pro: ProAccount) => h.post("/v1/ai/anthropic/v1/messages", anthropic, undefined, { "x-api-key": pro.credential, "anthropic-version": "2023-06-01" });
  const settle = () => new Promise((r) => setTimeout(r, 300));

  it("OpenAI's spent quota: one report with the provider, status, code, model and rate-limit headers; the app gets the answer as it came", async () => {
    const pro = await proAccount(h, "limit-openai@example.com");
    clear();
    const providerBody = { error: { message: `You exceeded your current quota (org ${CANARY}).`, type: "insufficient_quota", param: null, code: "insufficient_quota" } };
    const headers = { "retry-after": "20", "x-ratelimit-remaining-tokens": "0", "x-ratelimit-reset-tokens": "6m0s", "x-ratelimit-reset-requests": CANARY, "openai-organization": CANARY };
    h.setUpstream(() => Response.json(providerBody, { status: 429, headers }));
    const res = await h.post("/v1/ai/openai/v1/chat/completions", openai, `Bearer ${pro.credential}`);
    expect([res.status, res.headers.get("retry-after"), await res.json()]).toEqual([429, "20", providerBody]);
    const [report, ...more] = await reports(1);
    expect(more).toEqual([]);
    expect(report!.event).toMatchObject({
      level: "error",
      tags: { proc: "cloud", route: "POST /v1/ai/openai", where: "provider", upstream: "openai", status: "429", code: "insufficient_quota", model: "gpt-6-luna" },
      contexts: { terno: { rid: res.headers.get("x-request-id"), status: 429, "retry-after": 20, "x-ratelimit-remaining-tokens": "0", "x-ratelimit-reset-tokens": "6m0s" } },
      exception: { values: [{ type: "ProviderLimit", value: "openai 429 insufficient_quota" }] },
      fingerprint: ["ProviderLimit", "openai", "429", "insufficient_quota"],
    });
    // never the provider's message, the request, a header outside the limits or of the wrong shape, or a key
    for (const secret of [CANARY, pro.credential, "sk-openai-upstream-key", "exceeded"]) expect(report!.raw).not.toContain(secret);
  });

  it("Anthropic's rate limit is reported once a minute, however many requests it refuses; its spend cap is a report of its own", async () => {
    const pro = await proAccount(h, "limit-anthropic@example.com");
    clear();
    h.setUpstream(() => Response.json({ type: "error", error: { type: "rate_limit_error", message: "Number of request tokens has exceeded your per-minute rate limit" } }, { status: 429, headers: { "anthropic-ratelimit-input-tokens-remaining": "0", "anthropic-ratelimit-input-tokens-reset": "2026-12-06T10:00:00Z" } }));
    for (let i = 0; i < 3; i++) expect((await asAnthropic(pro)).status).toBe(429);
    await settle();
    expect(h.sentryCalls).toHaveLength(1);
    // Codex review #3: the monthly spend cap comes as a rate_limit_error too, and its own code says which it is
    h.setUpstream(() => Response.json({ type: "error", error: { type: "rate_limit_error", message: "m", details: { error_code: "enforced_spend_limit_reached" } } }, { status: 429 }));
    expect((await asAnthropic(pro)).status).toBe(429);
    const [limited, capped] = await reports(2);
    expect(limited!.event).toMatchObject({ tags: { upstream: "anthropic", code: "rate_limit_error" }, contexts: { terno: { "anthropic-ratelimit-input-tokens-remaining": "0", "anthropic-ratelimit-input-tokens-reset": "2026-12-06T10:00:00Z" } } });
    expect(capped!.event).toMatchObject({ tags: { upstream: "anthropic", code: "enforced_spend_limit_reached" } });
  });

  it("JEV's 429 (a message, no code) and a 402 are reported as unknown; the app gets the provider's bytes untouched", async () => {
    const pro = await proAccount(h, "limit-jev@example.com");
    clear();
    h.setUpstream(() => Response.json({ error: { message: `Too many requests for ${CANARY}` } }, { status: 429 }));
    const limited = await h.post("/v1/ai/jev/v1/systemone", jev, `Bearer ${pro.credential}`);
    expect([limited.status, await limited.json()]).toEqual([429, { error: { message: `Too many requests for ${CANARY}` } }]);
    // not UTF-8, and a code that isn't one of the documented ones: both pass through as they came
    const bytes = new Uint8Array([0xff, 0xfe, 0x00, 0x7b]);
    h.setUpstream(() => new Response(bytes, { status: 402 }));
    const billing = await h.post("/v1/ai/jev/v1/systemone", jev, `Bearer ${pro.credential}`);
    expect([billing.status, [...new Uint8Array(await billing.arrayBuffer())]]).toEqual([402, [...bytes]]);
    const sent = await reports(2);
    expect(sent.map((r) => [(r.event.tags as Record<string, string>).status, (r.event.tags as Record<string, string>).code])).toEqual([
      ["429", "unknown"],
      ["402", "unknown"],
    ]);
    for (const r of sent) expect(r.raw).not.toContain(CANARY);
  });

  it("a provider's other errors aren't ours to report", async () => {
    const pro = await proAccount(h, "limit-other@example.com");
    clear();
    for (const status of [400, 500, 529]) {
      h.setUpstream(() => Response.json({ type: "error", error: { type: "overloaded_error" } }, { status }));
      expect((await asAnthropic(pro)).status).toBe(status);
    }
    expect(await reports(1, 300)).toEqual([]);
  });

  it("only documented codes and the documented headers in their own shapes are kept", () => {
    expect(errorCode(JSON.stringify({ error: { message: "m", type: "requests", code: "rate_limit_exceeded" } }))).toBe("rate_limit_exceeded");
    expect(errorCode(JSON.stringify({ type: "error", error: { type: "billing_error", message: "m" } }))).toBe("billing_error");
    expect(errorCode(JSON.stringify({ error: { code: CANARY, type: "rate_limit_error" } }))).toBe("rate_limit_error");
    expect(errorCode(JSON.stringify({ error: { code: CANARY } }))).toBeNull();
    expect(errorCode(JSON.stringify({ error: "too many requests" }))).toBeNull();
    expect(errorCode("<html>")).toBeNull();
    const now = Date.parse("2026-12-06T10:00:00Z");
    const headers = new Headers({ "retry-after": "Sun, 06 Dec 2026 10:01:30 GMT", "retry-after-ms": "1500", "x-ratelimit-limit-requests": "500", "x-ratelimit-remaining-requests": CANARY, "set-cookie": CANARY, "x-request-id": CANARY, "anthropic-ratelimit-tokens-reset": `2026-12-06T10:00:00Z ${CANARY}` });
    const event = buildLimitEvent({ env: { ENVIRONMENT: "production" }, rid: "r", route: "POST /v1/ai/openai" }, { upstream: "openai", status: 429, code: CANARY, model: "gpt-6-luna", headers }, now);
    expect(event.tags.code).toBe("unknown");
    expect(event.contexts.terno).toMatchObject({ "retry-after": 90, "retry-after-ms": "1500", "x-ratelimit-limit-requests": "500" });
    expect(JSON.stringify(event)).not.toContain(CANARY);
  });

  it("Sentry's pause doesn't use up the minute: the first limit after it is reported (Codex review #4)", async () => {
    const pro = await proAccount(h, "limit-pause@example.com");
    clear();
    h.setSentry(() => new Response("{}", { status: 429, headers: { "retry-after": "1" } }));
    try {
      h.setUpstream(() => Response.json({ type: "error", error: { type: "billing_error" } }, { status: 402 }));
      expect((await asAnthropic(pro)).status).toBe(402);
      await reports(1);
      // Sentry is paused: this one isn't sent, and doesn't claim its minute
      h.setUpstream(() => Response.json({ error: { code: "rate_limit_exceeded" } }, { status: 429 }));
      expect((await h.post("/v1/ai/openai/v1/chat/completions", openai, `Bearer ${pro.credential}`)).status).toBe(429);
      await settle();
      expect(h.sentryCalls).toHaveLength(1);
      await new Promise((r) => setTimeout(r, 1_100));
      h.setSentry(() => new Response("{}", { status: 200 }));
      expect((await h.post("/v1/ai/openai/v1/chat/completions", openai, `Bearer ${pro.credential}`)).status).toBe(429);
      const [, after] = await reports(2);
      expect(after!.event).toMatchObject({ tags: { upstream: "openai", code: "rate_limit_exceeded" } });
    } finally {
      h.setSentry(() => new Response("{}", { status: 200 }));
    }
  });
});
