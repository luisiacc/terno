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
});
