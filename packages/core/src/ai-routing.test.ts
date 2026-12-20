import { describe, expect, it } from "vitest";
import { aiCanRun, aiReady, AI_JOBS, routeFor, type AiJob } from "./ai-routing";
import type { AiSettings } from "./rpc/contract";

/** Plan 168: Terno picks the model. One table, read by the backend, the gates and Settings. */

const key = (over = {}) => ({ hasKey: true, keyHint: null, ...over });
const ai = (over: Partial<AiSettings> = {}) =>
  ({ provider: "none", model: "", baseURL: null, preset: null, hasKey: false, keyUnreadable: false, keyHint: null, keyOrigin: null, keyConfirmed: true, local: false, capabilities: null, profiles: {}, keys: {}, monthlyLimitUsd: 10, ...over }) as AiSettings;
const table = (settings: AiSettings) => Object.fromEntries(AI_JOBS.map((job) => [job, routeFor(job, settings) && `${routeFor(job, settings)!.provider}/${routeFor(job, settings)!.model}`]));

const HAIKU = "anthropic/claude-haiku-5-5";
const SONNET = "anthropic/claude-sonnet-5-5";
const OPUS = "anthropic/claude-opus-5-5";
const LUNA = "openai/gpt-6-luna";
const SOL = "openai/gpt-6-sol";

describe("on keys (Claude, OpenAI, Pro, Dev mode's Pro AI)", () => {
  it("both keys, and JEV: Pro's routing, as the rating records it", () => {
    expect(table(ai({ provider: "anthropic", keys: { anthropic: key(), openai: key(), jev: key() } }))).toEqual({
      summary: LUNA,
      writing: SONNET,
      voice: SONNET,
      reply: SONNET,
      // the owner: Sonnet drafts, Luna does the small things; Ask's planner stays with its answer (plan 141 §6)
      intent: LUNA,
      replyCheck: LUNA,
      ask: SONNET,
      askPlan: HAIKU,
      // plan 446: own keys keep tasks on Claude (only Pro sends them to Sol)
      askTask: SONNET,
      followup: LUNA,
      dated: LUNA,
      digest: LUNA,
      filter: OPUS,
      categorize: "jev/jev-latest",
      fileAsk: "jev/jev-latest",
      scheduling: LUNA,
    });
  });

  it("only Claude: everything there, summaries on Haiku (they run on every new mail), filters and categories on Opus", () => {
    expect(table(ai({ provider: "anthropic", keys: { anthropic: key() } }))).toEqual({ summary: HAIKU, writing: SONNET, voice: SONNET, reply: SONNET, intent: HAIKU, replyCheck: HAIKU, ask: SONNET, askPlan: HAIKU, askTask: SONNET, followup: HAIKU, dated: HAIKU, digest: HAIKU, filter: OPUS, categorize: OPUS, fileAsk: HAIKU, scheduling: HAIKU });
  });

  it("only OpenAI: drafting on Sol, every other job on Luna (the owner)", () => {
    for (const [job, route] of Object.entries(table(ai({ provider: "anthropic", keys: { openai: key() } })))) expect(route, job).toBe(["writing", "voice", "reply", "askTask"].includes(job) ? SOL : LUNA);
  });

  it("which of the two is stored decides nothing, and neither does a saved model", () => {
    const keys = { anthropic: key(), openai: key() };
    expect(table(ai({ provider: "openai", model: "gpt-6-sol", keys }))).toEqual(table(ai({ provider: "anthropic", model: "claude-fable-5-1", keys })));
  });

  it("a task's choice saved before plan 168 is never read", () => {
    const old = ai({ provider: "anthropic", keys: { anthropic: key() }, tasks: { summary: { provider: "ollama", model: "local" }, writing: { provider: "openai", model: "x" } } } as Partial<AiSettings>);
    expect(routeFor("summary", old)).toEqual({ provider: "anthropic", model: "claude-haiku-5-5" });
    expect(routeFor("writing", old)).toEqual({ provider: "anthropic", model: "claude-sonnet-5-5" });
  });

  it("no key yet: nothing routes, and nothing can run", () => {
    for (const job of AI_JOBS) expect(routeFor(job, ai({ provider: "anthropic" })), job).toBeNull();
    expect(aiReady(ai({ provider: "anthropic" }))).toBe(false);
  });

  it("plan 505: hidden, no job has anywhere to run, Terno AI's included", () => {
    for (const job of AI_JOBS) {
      expect(routeFor(job, { ...ai({ provider: "fake", model: "demo" }), hidden: true }), job).toBeNull();
      expect(routeFor(job, { provider: "none", model: "", managed: { state: "on", pausedUntil: null }, hidden: true }), job).toBeNull();
    }
  });

  it("a key that can't be read, or is saved for another endpoint, leaves its jobs to the other key (Codex critique)", () => {
    expect(routeFor("summary", ai({ provider: "anthropic", keys: { anthropic: key(), openai: key({ keyUnreadable: true }) } }))).toEqual({ provider: "anthropic", model: "claude-haiku-5-5" });
    expect(routeFor("writing", ai({ provider: "anthropic", keys: { anthropic: key({ keyConfirmed: false }), openai: key() } }))).toEqual({ provider: "openai", model: "gpt-6-sol" });
    expect(routeFor("categorize", ai({ provider: "anthropic", keys: { anthropic: key(), jev: key({ keyUnreadable: true }) } }))).toEqual({ provider: "anthropic", model: "claude-opus-5-5" });
    expect(aiReady(ai({ provider: "anthropic", keys: { anthropic: key({ keyUnreadable: true }) } }))).toBe(false);
    expect(aiReady(ai({ provider: "anthropic", keyUnreadable: true, keys: { anthropic: key({ keyUnreadable: true }), openai: key() } }))).toBe(true);
  });
});

describe("on a local server or a service of the user's (Terno can't know its models)", () => {
  it.each(["ollama", "lmstudio", "compatible", "fake"] as const)("%s: the configured provider and the model the user set, for every job", (provider) => {
    const settings = ai({ provider, model: "qwen3:8b", baseURL: "http://127.0.0.1:8080/v1", preset: provider === "compatible" ? "custom" : null, keys: { openai: key(), anthropic: key() } });
    for (const job of AI_JOBS) expect(routeFor(job, settings), job).toEqual({ provider, model: "qwen3:8b" });
    expect(aiCanRun("summary", settings)).toBe(true);
  });

  it("JEV still categorizes with its key; nothing else goes there, a reply's asked-for file included (Codex critique)", () => {
    const settings = ai({ provider: "ollama", model: "m", keys: { jev: key() } });
    expect(routeFor("categorize", settings)).toEqual({ provider: "jev", model: "jev-latest" });
    expect(routeFor("fileAsk", settings)).toEqual({ provider: "ollama", model: "m" });
    expect(routeFor("summary", settings)).toEqual({ provider: "ollama", model: "m" });
  });

  it("a model, its endpoint and a needed key decide whether it can run", () => {
    expect(aiCanRun("writing", ai({ provider: "ollama", model: " " }))).toBe(false);
    expect(aiCanRun("writing", ai({ provider: "compatible", preset: "custom", model: "m" }))).toBe(false);
    expect(aiCanRun("writing", ai({ provider: "compatible", preset: "groq", model: "m" }))).toBe(false);
    expect(aiCanRun("writing", ai({ provider: "compatible", preset: "groq", model: "m", hasKey: true }))).toBe(true);
    expect(aiCanRun("writing", ai({ provider: "compatible", preset: "groq", model: "m", hasKey: true, keyConfirmed: false }))).toBe(false);
  });
});

describe("none, or only JEV", () => {
  it("only categorizing and the asked-for file run, on JEV with its key; keys left saved send nothing else", () => {
    const settings = ai({ keys: { jev: key(), openai: key(), anthropic: key() } });
    for (const job of AI_JOBS.filter((j): j is Exclude<AiJob, "categorize" | "fileAsk"> => j !== "categorize" && j !== "fileAsk")) expect(routeFor(job, settings), job).toBeNull();
    expect(routeFor("categorize", settings)).toEqual({ provider: "jev", model: "jev-latest" });
    expect(aiCanRun("categorize", settings)).toBe(true);
    expect(aiCanRun("fileAsk", settings)).toBe(true);
    expect(aiReady(settings)).toBe(false);
  });
});

describe("Terno AI (plan 298): the backend's readiness, never what's saved", () => {
  // plan 446 (the owner, 2026-12-13): Pro's tasks on Sol, unlike both own keys'
  const pro = { ...table(ai({ provider: "anthropic", keys: { anthropic: key(), openai: key(), jev: key() } })), askTask: SOL };

  it("on, or paused: Pro's routing for every job, whatever is set up here (a local model, no keys, nothing)", () => {
    for (const saved of [ai(), ai({ provider: "ollama", model: "" }), ai({ provider: "openai", keys: { openai: key() } })]) {
      for (const state of ["on", "paused"] as const) {
        const settings = { ...saved, managed: { state, pausedUntil: state === "paused" ? 1 : null } };
        expect(table(settings)).toEqual(pro);
        for (const job of AI_JOBS) expect(aiCanRun(job, settings), job).toBe(true);
      }
    }
  });

  it("Pro before the user's yes: nothing runs, the user's own keys neither", () => {
    const settings = ai({ provider: "anthropic", keys: { anthropic: key(), openai: key() }, managed: { state: "needsConsent", pausedUntil: null } });
    for (const job of AI_JOBS) expect(routeFor(job, settings), job).toBeNull();
    expect(aiReady(settings)).toBe(false);
  });

  it("off, or from an older backend: what's set up, as before", () => {
    const saved = ai({ provider: "openai", keys: { openai: key() } });
    expect(table({ ...saved, managed: { state: "off", pausedUntil: null } })).toEqual(table(saved));
  });
});

describe("plan 434 (revision): which file a reply's asker wants, a small question", () => {
  it("Pro: JEV through the relay", () => {
    expect(routeFor("fileAsk", ai({ managed: { state: "on", pausedUntil: null } }))).toEqual({ provider: "jev", model: "jev-latest" });
  });

  it("keys: JEV when it has one, else OpenAI's Luna, else Claude's Haiku; nothing set up runs nothing", () => {
    expect(routeFor("fileAsk", ai({ provider: "anthropic", keys: { anthropic: key(), openai: key(), jev: key() } }))).toEqual({ provider: "jev", model: "jev-latest" });
    expect(routeFor("fileAsk", ai({ provider: "anthropic", keys: { anthropic: key(), openai: key() } }))).toEqual({ provider: "openai", model: "gpt-6-luna" });
    expect(routeFor("fileAsk", ai({ provider: "anthropic", keys: { anthropic: key() } }))).toEqual({ provider: "anthropic", model: "claude-haiku-5-5" });
    expect(routeFor("fileAsk", ai({ provider: "anthropic", keys: { anthropic: key(), jev: key({ keyUnreadable: true }) } }))).toEqual({ provider: "anthropic", model: "claude-haiku-5-5" });
    expect(routeFor("fileAsk", ai())).toBeNull();
    expect(aiCanRun("fileAsk", ai())).toBe(false);
  });
});
