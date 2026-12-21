/** Plan 298 (revisions 7–9): Terno AI, Pro's managed AI, chosen in AiService, with Pro faked at its seam (ProAccess). */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AiError, createAi, type CompletionRequest, type ModelTransport, type ProviderConfig } from "@terno/ai";
import { RELAY_FEATURE_HEADER, RELAY_FEATURES, RELAY_PATHS, type AiCredential } from "@terno/cloud-protocol";
import { AI_JOBS, aiCanRun, routeFor } from "@terno/core";
import { createMemoryTransportPair, RpcClient, type AiSettings } from "@terno/core/rpc";
import { demoRegistry } from "@terno/mail";
import { installDiag, resetRepeats, type ErrorRecord } from "@terno/core/diag";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import type { ProAccess } from "./pro/types";
import { readStoredSettings } from "./settings";
import { OutageWatch } from "./ai-outage";

const OWN_KEY = "sk-ant-own-key-not-real-0000";
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

/** Pro as the cloud would say it, set by the test. */
class FakePro implements ProAccess {
  pro = false;
  consent = false;
  paused: number | null = null;
  origin: string | null = "http://127.0.0.1:9";
  issued: string[] = [];
  asked: (string | undefined)[] = [];
  private readonly listeners = new Set<() => void>();
  isPro = () => this.pro;
  managedConsent = () => this.pro && this.consent;
  relayOrigin = () => this.origin;
  session = 0;
  sessionGeneration = () => this.session;
  async aiCredential(_signal?: AbortSignal, rejected?: string): Promise<AiCredential> {
    this.asked.push(rejected);
    if (!this.issued.length || rejected === this.issued.at(-1)) this.issued.push(`relay-credential-${this.issued.length}-${"x".repeat(32)}`);
    return { token: this.issued.at(-1)!, expiresAt: Date.now() + 3_600_000 };
  }
  pausedUntil = () => (this.paused !== null && this.paused > Date.now() ? this.paused : null);
  noteHint(_until?: number | null): void {}
  notePaused(until: number): void {
    this.paused = until;
    this.emit();
  }
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  set(o: Partial<Pick<FakePro, "pro" | "consent" | "paused" | "origin" | "session">>): void {
    Object.assign(this, o);
    this.emit();
  }
  private emit(): void {
    for (const l of this.listeners) l();
  }
}

/** Holds every request until its signal says stop. */
const hanging = (): ModelTransport => ({
  complete: (req: CompletionRequest) => new Promise((_, reject) => req.signal.addEventListener("abort", () => reject(new AiError("stopped", "cancelled")))),
});
/** Answers at once, with what it used. */
const answering = (): ModelTransport => ({ complete: async () => ({ text: "{}", stop: "end", usage: { inputTokens: 10, outputTokens: 10 } }) });

/** A stand-in for Terno's relay and for the user's own provider, on one loopback port: what reached which, and with what key. */
async function relayStub(reply: (req: { url: string; headers: IncomingHttpHeaders }) => { status: number; json: unknown }) {
  const requests: { url: string; headers: IncomingHttpHeaders }[] = [];
  const server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const rec = { url: req.url!, headers: req.headers };
      requests.push(rec);
      const out = reply(rec);
      res.writeHead(out.status, { "content-type": "application/json" });
      res.end(JSON.stringify(out.json));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanups.push(async () => {
    server.closeAllConnections();
    server.close();
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests };
}

const FILTER = { name: "Uber", explanation: "Archive Uber receipts", match: "all", conditions: [{ field: "fromDomain", op: "equals", value: "uber.com", negate: false }], actions: [{ type: "archive" }] };
const claudeReply = { id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: JSON.stringify(FILTER) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } };

async function start(o: { transport?: () => ModelTransport; realAdapters?: boolean; dir?: string; now?: () => number } = {}) {
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), "terno-managed-ai-"));
  const pro = new FakePro();
  const built: ProviderConfig[] = [];
  const held: ModelTransport[] = [];
  const backend = new Backend({
    dbPath: join(dir, "u.db"),
    version: "t",
    cipher: plaintextCipher,
    providers: demoRegistry,
    autoSync: false,
    proAccess: pro,
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    ...(o.now ? { now: o.now } : {}),
    ...(o.realAdapters
      ? {}
      : {
          aiFactory: (config: ProviderConfig, options: Parameters<typeof createAi>[1]) => {
            built.push(config);
            held.push(options!.wrapTransport!((o.transport ?? hanging)()));
            return createAi(config, { ...options, transport: (o.transport ?? hanging)() });
          },
        }),
  });
  await backend.store.ready;
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "renderer", origin: "renderer" });
  const client = new RpcClient(c);
  let stopped = false;
  /** quits, keeping the profile: the next `start({ dir })` opens it as a relaunch would */
  const quit = async () => {
    stopped = true;
    await backend.stop();
  };
  cleanups.push(async () => {
    if (!stopped) await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  /** the user's own Claude key, saved before Pro */
  const ownClaude = async (baseURL = "http://127.0.0.1:9") => {
    await client.call("settings.update", { ai: { provider: "anthropic", baseURL } });
    await client.call("ai.setKey", { provider: "anthropic", value: OWN_KEY });
  };
  const settingsAi = async (): Promise<AiSettings> => (await client.call("app.bootstrap", {})).settings.ai;
  return { backend, client, pro, built, held, ownClaude, settingsAi, dir, quit };
}

/** Stopped by the switch, at whichever step it was (waiting for its slot, or sent). */
const stopped = (p: Promise<unknown>) => expect(p).rejects.toSatisfy((e: unknown) => (e as AiError).kind === "cancelled" || (e as Error).name === "AbortError");

const request = (signal = new AbortController().signal): CompletionRequest => ({ system: "s", messages: [{ role: "user", content: "x" }], output: "text", maxTokens: 100, signal });

describe("Terno AI is chosen in AiService (revision 8)", () => {
  it("Free: what's set up runs, and the settings say Terno AI is off", async () => {
    const t = await start();
    await t.ownClaude();
    await t.backend.aiService.forTask("writing", { foreground: true });
    expect(t.built.at(-1)).toMatchObject({ id: "anthropic", apiKey: OWN_KEY });
    expect((await t.settingsAi()).managed).toEqual({ state: "off", pausedUntil: null });
  });

  it("Pro before the user's yes: nothing runs, filters and categorizing included, and the gates say so (no error loop)", async () => {
    const t = await start();
    await t.ownClaude();
    t.pro.set({ pro: true });
    for (const job of AI_JOBS) await expect(t.backend.aiService.forTask(job), job).rejects.toMatchObject({ kind: "not_configured", i18n: { key: "errors.ai.managed.needsYes" } });
    expect(t.built).toEqual([]);
    expect(t.pro.issued).toEqual([]);
    const ai = await t.settingsAi();
    expect(ai.managed).toEqual({ state: "needsConsent", pausedUntil: null });
    for (const job of AI_JOBS) expect(aiCanRun(job, ai), job).toBe(false);
  });

  it("Pro with the yes: every job goes to the relay on Pro's routing, never to a saved key or endpoint", async () => {
    const t = await start();
    await t.ownClaude();
    t.pro.set({ pro: true, consent: true });
    const ai = await t.settingsAi();
    expect(ai.managed).toEqual({ state: "on", pausedUntil: null });
    for (const job of AI_JOBS) {
      await t.backend.aiService.forTask(job);
      const route = routeFor(job, { provider: "none", model: "", managed: { state: "on", pausedUntil: null } })!;
      expect(t.built.at(-1), job).toMatchObject({ id: route.provider, model: route.model, baseURL: `http://127.0.0.1:9${RELAY_PATHS[route.provider as keyof typeof RELAY_PATHS]}`, apiKey: "terno-relay", maxRetries: 0 });
      expect(aiCanRun(job, ai), job).toBe(true);
    }
    expect(JSON.stringify(t.built)).not.toContain(OWN_KEY);
  });

  it("on the wire: the relay's credential in the relay's header, the user's own key and endpoint never reached", async () => {
    const stub = await relayStub(() => ({ status: 200, json: claudeReply }));
    const t = await start({ realAdapters: true });
    await t.ownClaude(`${stub.url}/own`);
    t.pro.set({ pro: true, consent: true, origin: stub.url });
    // what the model wrote doesn't matter here: where it was asked, and with what
    await t.backend.aiService.generateFilter("archive uber", "renderer").catch(() => {});
    expect(stub.requests.length).toBeGreaterThan(0);
    // plan 305: and the job it's for, in the relay's feature header
    for (const r of stub.requests) expect([r.url, r.headers["x-api-key"], r.headers.authorization, r.headers[RELAY_FEATURE_HEADER]]).toEqual(["/v1/ai/anthropic/v1/messages?beta=true", t.pro.issued[0], undefined, "filter"]);
    expect(JSON.stringify(stub.requests)).not.toContain(OWN_KEY);
  });

  it("plan 305: every job the app runs is one the relay's feature list names (else its cost would show as Other)", () => {
    expect(AI_JOBS.filter((job) => !(RELAY_FEATURES as readonly string[]).includes(job))).toEqual([]);
  });

  it("the saved providers come back unchanged when Pro ends", async () => {
    const t = await start();
    await t.ownClaude();
    const before = await readStoredSettings(t.backend.store);
    const ownBefore = await t.settingsAi();
    t.pro.set({ pro: true, consent: true });
    await t.backend.aiService.forTask("summary");
    t.pro.set({ pro: false });
    expect(await readStoredSettings(t.backend.store)).toEqual(before);
    const ai = await t.settingsAi();
    expect({ ...ai, managed: undefined }).toEqual({ ...ownBefore, managed: undefined });
    // revision 7: shown as they were, and waiting for the user's word before they run again
    expect(ai.managed).toEqual({ state: "ownNeedsConfirm", pausedUntil: null });
    await t.client.call("ai.confirmOwn", {});
    await t.backend.aiService.forTask("writing", { foreground: true });
    expect(t.built.at(-1)).toMatchObject({ id: "anthropic", apiKey: OWN_KEY, baseURL: "http://127.0.0.1:9" });
  });
});

// Astra's review (2): revision 7, the user's own provider after Pro
describe("when Pro ends, the user's own provider waits for their word", () => {
  const sentOwn = (built: ProviderConfig[]) => built.filter((c) => c.apiKey === OWN_KEY);

  it("nothing goes on the saved key, background or asked for, until they say so; after a restart too", async () => {
    const t = await start();
    await t.ownClaude();
    t.pro.set({ pro: true, consent: true });
    await t.backend.aiService.forTask("summary");
    t.pro.set({ pro: false });
    for (const job of AI_JOBS) await expect(t.backend.aiService.forTask(job, { foreground: job === "writing" }), job).rejects.toMatchObject({ kind: "not_configured", i18n: { key: "errors.ai.ownNeedsConfirm" } });
    expect(sentOwn(t.built)).toEqual([]);
    const ai = await t.settingsAi();
    expect(ai.managed?.state).toBe("ownNeedsConfirm");
    for (const job of AI_JOBS) expect(aiCanRun(job, ai), job).toBe(false);
    // Pro ended while Terno was closed, or Terno quit before the yes: the same on the next launch
    await t.quit();
    const again = await start({ dir: t.dir });
    expect((await again.settingsAi()).managed?.state).toBe("ownNeedsConfirm");
    await expect(again.backend.aiService.forTask("summary")).rejects.toMatchObject({ i18n: { key: "errors.ai.ownNeedsConfirm" } });
    expect(sentOwn(again.built)).toEqual([]);
    const summaries = vi.spyOn(again.backend.summaries, "settingsChanged");
    expect((await again.client.call("ai.confirmOwn", {})).ai.managed).toEqual({ state: "off", pausedUntil: null });
    expect(summaries).toHaveBeenCalled();
    await again.backend.aiService.forTask("summary");
    expect(sentOwn(again.built)).toHaveLength(1);
  });

  it("setting their AI up again is their word for it; with nothing set up there's nothing to ask", async () => {
    const t = await start();
    t.pro.set({ pro: true, consent: true });
    await t.backend.aiService.forTask("summary");
    t.pro.set({ pro: false });
    expect((await t.settingsAi()).managed?.state).toBe("off");
    await t.ownClaude();
    expect((await t.settingsAi()).managed?.state).toBe("off");
    await t.backend.aiService.forTask("writing", { foreground: true });
    expect(sentOwn(t.built)).toHaveLength(1);
  });

  it("a Free install that never had Pro is never asked", async () => {
    const t = await start();
    await t.ownClaude();
    expect((await t.settingsAi()).managed?.state).toBe("off");
  });
});

describe("switching stops what's in flight to the old destination", () => {
  it("Pro starting stops requests on the user's key; Pro ending stops those on the relay", async () => {
    const t = await start();
    await t.ownClaude();
    await t.backend.aiService.forTask("summary");
    const own = t.held.at(-1)!.complete(request());
    t.pro.set({ pro: true, consent: true });
    await stopped(own);
    await t.backend.aiService.forTask("summary");
    expect(t.built.at(-1)!.apiKey).toBe("terno-relay");
    const managed = t.held.at(-1)!.complete(request());
    t.pro.set({ pro: false });
    await stopped(managed);
  });

  it("plan 505: AI hidden under Pro: what's on the relay stops, nothing new goes, no credential is asked; shown, it runs", async () => {
    const t = await start();
    t.pro.set({ pro: true, consent: true });
    await t.backend.aiService.forTask("summary");
    const running = stopped(t.held.at(-1)!.complete(request()));
    await t.client.call("settings.update", { hideAi: true });
    await running;
    const asked = t.pro.asked.length;
    for (const job of AI_JOBS) await expect(t.backend.aiService.forTask(job), job).rejects.toMatchObject({ i18n: { key: "errors.ai.hidden" } });
    expect(t.built).toHaveLength(1);
    expect(t.pro.asked).toHaveLength(asked);
    // Pro's own state is told as it is (My Account), but nothing runs on it
    const ai = await t.settingsAi();
    expect(ai.managed?.state).toBe("on");
    for (const job of AI_JOBS) expect(aiCanRun(job, ai), job).toBe(false);
    await t.client.call("settings.update", { hideAi: false });
    await t.backend.aiService.forTask("summary");
    expect(t.built).toHaveLength(2);
  });

  it("a change reaches every AI job and the windows, once per real change", async () => {
    const t = await start();
    const summaries = vi.spyOn(t.backend.summaries, "settingsChanged");
    const today = vi.spyOn(t.backend.today, "settingsChanged");
    const pushed: AiSettings[] = [];
    t.client.on("aiSettings", ({ ai }) => pushed.push(ai));
    t.pro.set({ pro: true });
    await vi.waitFor(() => expect(pushed.map((ai) => ai.managed?.state)).toEqual(["needsConsent"]));
    expect(summaries).toHaveBeenCalledTimes(1);
    expect(today).toHaveBeenCalledTimes(1);
    // Pro saying something changed when nothing the AI reads did: nothing stops, nothing is told
    t.pro.set({});
    t.pro.set({ consent: true });
    await vi.waitFor(() => expect(pushed.map((ai) => ai.managed?.state)).toEqual(["needsConsent", "on"]));
    expect(summaries).toHaveBeenCalledTimes(2);
  });
});

// Astra's review (16): a sign-in changes nothing the AI reads but the session, and what waited for it must wake
describe("signing back in", () => {
  it("wakes the AI jobs that stopped for it", async () => {
    const t = await start();
    let pushes = 0;
    t.client.on("aiSettings", () => pushes++);
    t.pro.set({ pro: true, consent: true });
    await vi.waitFor(() => expect(pushes).toBe(1));
    const summaries = vi.spyOn(t.backend.summaries, "settingsChanged");
    const followups = vi.spyOn(t.backend.followups, "settingsChanged");
    t.pro.set({ session: 1 });
    await vi.waitFor(() => expect(pushes).toBe(2));
    expect(summaries).toHaveBeenCalledTimes(1);
    expect(followups).toHaveBeenCalledTimes(1);
  });
});

describe("the guard's pause (ai_guard)", () => {
  const until = Date.now() + 10 * 86_400_000;

  it("decoded as a pause: said plainly, Pro told, no retry, and nothing more goes until its date", async () => {
    const stub = await relayStub(() => ({ status: 429, json: { error: "ai_guard", until } }));
    const t = await start({ realAdapters: true });
    t.pro.set({ pro: true, consent: true, origin: stub.url });
    const summaries = vi.spyOn(t.backend.summaries, "settingsChanged");
    const error = await t.backend.aiService.generateFilter("archive uber", "renderer").catch((e: unknown) => e);
    expect(error).toMatchObject({ details: { aiErrorKind: "paused" }, message: expect.stringContaining("are paused until") });
    expect(stub.requests).toHaveLength(1);
    expect(t.pro.pausedUntil()).toBe(until);
    expect((await t.settingsAi()).managed).toEqual({ state: "paused", pausedUntil: until });
    await vi.waitFor(() => expect(summaries).toHaveBeenCalled());
    // background work asks and is told, with no request made
    for (const job of ["summary", "categorize", "dated", "followup"] as const) await expect(t.backend.aiService.forTask(job), job).rejects.toMatchObject({ kind: "paused", until });
    expect(stub.requests).toHaveLength(1);
  });
});

// plan 362: what only the app sees of an outage, to Sentry (under consent), for Terno AI alone
describe("Terno AI out for 10 minutes (ai.outage)", () => {
  const records: ErrorRecord[] = [];
  const watching = () => {
    records.length = 0;
    installDiag({ proc: "backend", version: "t", build: "t", channel: "test", sink: { write() {}, capture: (r) => void records.push(r) } });
    cleanups.push(async () => installDiag({ proc: "backend", version: "t", build: "t", channel: "test" }));
  };
  const outages = () => records.filter((r) => r.code === "ai.outage");
  let failing = true;
  const flaky = (): ModelTransport => ({
    complete: async () => {
      if (failing) throw new AiError("slow down", "rate_limited", { retryAfterMs: 1000 });
      return { text: "{}", stop: "end" };
    },
  });

  it("one record when every request on an upstream fails for 10 minutes; again only after an answer, and never its words", async () => {
    watching();
    failing = true;
    const clock = { now: Date.now() };
    const t = await start({ transport: flaky, now: () => clock.now });
    t.pro.set({ pro: true, consent: true });
    await t.backend.aiService.forTask("summary");
    const relay = t.held.at(-1)!;
    await expect(relay.complete(request())).rejects.toMatchObject({ kind: "rate_limited" });
    clock.now += 9 * 60_000;
    await expect(relay.complete(request())).rejects.toBeTruthy();
    expect(outages()).toEqual([]);
    clock.now += 60_000;
    await expect(relay.complete(request())).rejects.toBeTruthy();
    clock.now += 60_000;
    await expect(relay.complete(request())).rejects.toBeTruthy();
    expect(outages()).toHaveLength(1);
    expect(outages()[0]).toMatchObject({ fields: { aiKind: "rate_limited", durationMs: 10 * 60_000 }, error: { name: expect.stringMatching(/^TernoAiOutage_(anthropic|openai|jev)$/) } });
    expect(JSON.stringify(outages()[0])).not.toContain("slow down");
    // an answer ends it; the next 10 minutes of failures are another
    failing = false;
    await relay.complete(request());
    failing = true;
    await expect(relay.complete(request())).rejects.toBeTruthy();
    clock.now += 10 * 60_000;
    // (diag folds one failure a minute by the real clock; outages are ten apart)
    resetRepeats();
    await expect(relay.complete(request())).rejects.toBeTruthy();
    expect(outages().length).toBe(2);
  });

  it("Codex code review 7: two upstreams out in the same minute are two records", async () => {
    watching();
    const clock = { now: Date.now() };
    const watch = new OutageWatch(() => clock.now);
    const down: ModelTransport = { complete: async () => { throw new AiError("down", "unavailable"); } };
    const both = [watch.watch(down, "anthropic"), watch.watch(down, "openai")];
    for (const t of both) await expect(t.complete(request())).rejects.toBeTruthy();
    clock.now += 10 * 60_000;
    for (const t of both) await expect(t.complete(request())).rejects.toBeTruthy();
    expect(outages().map((r) => r.error?.name).sort()).toEqual(["TernoAiOutage_anthropic", "TernoAiOutage_openai"]);
  });

  it("the user's own key, and the limiter's own refusals, are never Terno's outage", async () => {
    watching();
    failing = true;
    const clock = { now: Date.now() };
    const t = await start({ transport: flaky, now: () => clock.now });
    await t.ownClaude();
    await t.backend.aiService.forTask("summary");
    const own = t.held.at(-1)!;
    await expect(own.complete(request())).rejects.toBeTruthy();
    clock.now += 11 * 60_000;
    await expect(own.complete(request())).rejects.toBeTruthy();
    expect(outages()).toEqual([]);
    // under Pro, a request the limiter refuses never reaches the relay, and counts for nothing
    t.pro.set({ pro: true, consent: true });
    await t.backend.aiService.forTask("summary");
    const relay = t.held.at(-1)!;
    const limiter = (t.backend.aiService as unknown as { managedLimiter: { admit: (...a: unknown[]) => Promise<unknown> } }).managedLimiter;
    const admit = vi.spyOn(limiter, "admit").mockRejectedValue(new AiError("queue full", "rate_limited"));
    await expect(relay.complete(request())).rejects.toBeTruthy();
    clock.now += 11 * 60_000;
    await expect(relay.complete(request())).rejects.toBeTruthy();
    admit.mockRestore();
    expect(outages()).toEqual([]);
  });
});

describe("the app's monthly ceiling is the user's own keys' (decision 14)", () => {
  it("skipped for Terno AI's requests only, which are kept out of the user's spend", async () => {
    const t = await start({ transport: answering });
    await t.ownClaude();
    await t.client.call("settings.update", { ai: { monthlyLimitUsd: 0.000_001 } });
    await t.backend.aiService.forTask("summary");
    await expect(t.held.at(-1)!.complete(request())).rejects.toMatchObject({ name: "MonthlyLimitError" });
    t.pro.set({ pro: true, consent: true });
    await t.backend.aiService.forTask("summary");
    await expect(t.held.at(-1)!.complete(request())).resolves.toMatchObject({ text: "{}" });
    expect((await t.client.call("ai.usage", {})).month.requests).toBe(0);
  });
});

describe("under Pro the providers are refused, not only hidden", () => {
  it("setting a provider, a key, a model or a ceiling, testing and listing models", async () => {
    const t = await start();
    await t.ownClaude();
    t.pro.set({ pro: true });
    const locked = { message: expect.stringContaining("Terno AI with Pro") };
    await expect(t.client.call("settings.update", { ai: { provider: "ollama" } })).rejects.toMatchObject(locked);
    await expect(t.client.call("settings.update", { ai: { monthlyLimitUsd: 50 } })).rejects.toMatchObject(locked);
    await expect(t.client.call("ai.setKey", { provider: "anthropic", value: "sk-ant-other-0000000000" })).rejects.toMatchObject(locked);
    await expect(t.client.call("ai.confirmKey", { provider: "anthropic" })).rejects.toMatchObject(locked);
    await expect(t.client.call("ai.test", { provider: "anthropic", model: "claude-opus-5-5" })).rejects.toMatchObject(locked);
    await expect(t.client.call("ai.listModels", { provider: "anthropic" })).rejects.toMatchObject(locked);
    // the features' own switches still move
    await expect(t.client.call("settings.update", { summaries: { enabled: false } })).resolves.toMatchObject({ summaries: { enabled: false } });
    expect(await t.backend.getSecret("ai:anthropic:apiKey", "ai")).toBe(OWN_KEY);
  });
});
