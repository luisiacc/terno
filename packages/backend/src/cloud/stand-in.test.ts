/** Plan 345: the stand-in's relay, as a dev run's simulated Pro uses it: Dev mode's key, fixed upstreams, credentials it issued. */
import { afterEach, describe, expect, it } from "vitest";
import { startStandIn, type StandIn } from "./stand-in";

let standIn: StandIn | null = null;
afterEach(async () => {
  await standIn?.close();
  standIn = null;
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${standIn!.url}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

/** an install, a paid purchase started with no code (plan 344), and an AI credential for it */
async function credential(): Promise<string> {
  const ins = (await (await post("/v1/installs", {})).json()) as { installId: string; installSecret: string };
  const auth = { authorization: `Install ${ins.installId}:${ins.installSecret}` };
  const claim = (await (await post("/v1/checkout", {}, auth)).json()) as { claimId: string; claimSecret: string };
  standIn!.pay(claim.claimId);
  const started = (await (await post("/v1/claims/start", { claimId: claim.claimId, claimSecret: claim.claimSecret, email: "dev@example.com" }, auth)).json()) as { session: string };
  return ((await (await post("/v1/ai/credential", {}, { authorization: `Session ${started.session}` })).json()) as { token: string }).token;
}

describe("plan 345: the stand-in's relay", () => {
  it("passes a request with a credential it issued to the provider's fixed address with Dev mode's key, and streams the answer back", async () => {
    const upstream: { url: string; init: RequestInit }[] = [];
    standIn = await startStandIn({
      record: false,
      relay: {
        keys: { anthropic: "dev-anthropic", openai: "dev-openai" },
        fetch: async (url, init) => (upstream.push({ url: String(url), init: init! }), new Response("data: {\"ok\":true}\n\n", { headers: { "content-type": "text/event-stream" } })),
      },
    });
    const token = await credential();
    const anthropic = await post("/v1/ai/anthropic/v1/messages", { model: "m" }, { "x-api-key": token, "anthropic-beta": "b1" });
    expect(anthropic.status).toBe(200);
    expect(anthropic.headers.get("content-type")).toBe("text/event-stream");
    expect(await anthropic.text()).toBe('data: {"ok":true}\n\n');
    const openai = await post("/v1/ai/openai/v1/chat/completions", { model: "m" }, { authorization: `Bearer ${token}` });
    expect(openai.status).toBe(200);
    expect(upstream.map((u) => u.url)).toEqual(["https://api.anthropic.com/v1/messages", "https://api.openai.com/v1/chat/completions"]);
    const [a, o] = upstream.map((u) => u.init.headers as Record<string, string>);
    expect(a).toMatchObject({ "x-api-key": "dev-anthropic", "anthropic-version": "2023-06-01", "anthropic-beta": "b1" });
    expect(o).toMatchObject({ authorization: "Bearer dev-openai" });
    // the credential never reaches the provider, and redirects are never followed
    expect(JSON.stringify(upstream)).not.toContain(token);
    expect(upstream.every((u) => u.init.redirect === "error")).toBe(true);
    expect(new TextDecoder().decode(upstream[0]!.init.body as Uint8Array)).toBe('{"model":"m"}');
  });

  it("refuses a request without a credential it issued, a path that isn't a relay endpoint, and a provider with no Dev mode key", async () => {
    let reached = 0;
    standIn = await startStandIn({ record: false, relay: { keys: { anthropic: "dev-anthropic" }, fetch: async () => (reached++, new Response("{}")) } });
    const token = await credential();
    expect((await post("/v1/ai/anthropic/v1/messages", {}, { "x-api-key": "not-issued" })).status).toBe(401);
    expect((await post("/v1/ai/anthropic/v1/complete", {}, { "x-api-key": token })).status).toBe(404);
    // OpenAI's credential is a Bearer token: the Anthropic header doesn't count
    expect((await post("/v1/ai/openai/v1/chat/completions", {}, { "x-api-key": token })).status).toBe(401);
    expect((await post("/v1/ai/openai/v1/chat/completions", {}, { authorization: `Bearer ${token}` })).status).toBe(503);
    expect(reached).toBe(0);
  });

  it("a dev run's stand-in keeps no record of requests (no headers held)", async () => {
    standIn = await startStandIn({ record: false });
    await credential();
    expect(standIn.calls).toEqual([]);
  });

  it("Codex code review #2: a malformed or oversized request is answered, never taking the process down", async () => {
    standIn = await startStandIn({ record: false });
    const ins = (await (await post("/v1/installs", {})).json()) as { installId: string; installSecret: string };
    const auth = { authorization: `Install ${ins.installId}:${ins.installSecret}` };
    // a JSON null where a body should be: read as an empty one
    const odd = await fetch(`${standIn.url}/v1/claims/start`, { method: "POST", headers: { "content-type": "application/json", ...auth }, body: "null" });
    expect(odd.status).toBe(404);
    const big = await fetch(`${standIn.url}/v1/checkout`, { method: "POST", headers: auth, body: "x".repeat(9 * 1024 * 1024) }).then((r) => r.status, () => "reset");
    expect([413, "reset"]).toContain(big);
    // still answering
    expect((await post("/v1/installs", {})).status).toBe(200);
  });

  it("Codex code review #3: a provider's stream broken midway ends that answer only, and closing cancels a request still out", async () => {
    let cancelled = false;
    standIn = await startStandIn({
      record: false,
      relay: {
        keys: { anthropic: "k" },
        fetch: async (url, init) => {
          if (JSON.parse(new TextDecoder().decode(init!.body as Uint8Array)).hang) {
            return new Promise<Response>((_, reject) => init!.signal!.addEventListener("abort", () => ((cancelled = true), reject(new Error("aborted")))));
          }
          const body = new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode("data: 1\n\n")), c.error(new Error("provider hung up"))) });
          return new Response(body, { headers: { "content-type": "text/event-stream" } });
        },
      },
    });
    const token = await credential();
    // the app sees its answer cut short (or the connection reset)
    await post("/v1/ai/anthropic/v1/messages", {}, { "x-api-key": token }).then((r) => r.text()).catch(() => "cut");
    expect((await post("/v1/installs", {})).status).toBe(200);
    void post("/v1/ai/anthropic/v1/messages", { hang: true }, { "x-api-key": token }).catch(() => {});
    await new Promise((r) => setTimeout(r, 50));
    const closing = standIn.close();
    standIn = null;
    await closing;
    expect(cancelled).toBe(true);
  });
});
