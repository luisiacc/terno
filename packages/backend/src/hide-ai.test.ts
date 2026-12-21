/** Plan 505: "Hide AI and Pro offers": nothing of AI runs or says anything, and everything set up is there again after. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AiError, createAi, type CompletionRequest, type ModelTransport, type ProviderConfig } from "@terno/ai";
import { AI_JOBS } from "@terno/core";
import { createMemoryTransportPair, RpcClient, type AppSettings } from "@terno/core/rpc";
import { demoRegistry } from "@terno/mail";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { exportMailbox, importMailbox } from "./import";
import { aiAllowed, readSettings, readSmartCategorize, readStoredSettings } from "./settings";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of cleanups.splice(0)) await c();
});

/** Holds every request until its signal says stop. */
const hanging = (): ModelTransport => ({
  complete: (req: CompletionRequest) =>
    new Promise((_, reject) => {
      const stop = () => reject(new AiError("stopped", "cancelled"));
      // stopped before it went: refused, as fetch does
      if (req.signal.aborted) stop();
      else req.signal.addEventListener("abort", stop);
    }),
});
const request: CompletionRequest = { system: "s", messages: [{ role: "user", content: "x" }], output: "text", maxTokens: 100, signal: new AbortController().signal };

async function start() {
  const dir = mkdtempSync(join(tmpdir(), "terno-hide-ai-"));
  const built: ProviderConfig[] = [];
  const held: ModelTransport[] = [];
  const backend = new Backend({
    dbPath: join(dir, "u.db"),
    version: "t",
    cipher: plaintextCipher,
    providers: demoRegistry,
    autoSync: false,
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    aiFactory: (config, options) => {
      built.push(config);
      held.push(options.wrapTransport!(hanging()));
      return createAi(config, { ...options, transport: hanging() });
    },
  });
  await backend.store.ready;
  const connect = (clientId: string) => {
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId, origin: "renderer" });
    return new RpcClient(c);
  };
  const client = connect("renderer");
  cleanups.push(async () => {
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  /** an AI of the user's own, with every feature on */
  const setUp = async () => {
    await client.call("settings.update", {
      ai: { provider: "ollama", baseURL: "http://127.0.0.1:9/v1", model: "qwen" },
      aiCategorize: true,
      summaries: { enabled: true },
      ask: { enabled: true },
      replies: { enabled: true },
      followups: { enabled: true },
      dated: { enabled: true },
      today: { show: true, notify: true, digest: true },
    });
  };
  const hide = (hideAi = true) => client.call("settings.update", { hideAi });
  return { backend, client, connect, built, held, setUp, hide };
}

/** every AI feature's own switch */
const switches = (s: AppSettings) => [s.aiCategorize, s.summaries.enabled, s.ask.enabled, s.replies.enabled, s.followups.enabled, s.dated.enabled, s.today.show, s.today.notify, s.today.digest];

describe("AI hidden (plan 505)", () => {
  it("is off until turned on", async () => {
    const t = await start();
    const { settings } = await t.client.call("app.bootstrap", {});
    expect(settings.hideAi).toBe(false);
    expect(settings.ai.hidden).toBeUndefined();
  });

  it("runs no job, filters and categorizing included, and says where to show it again; shown, they run", async () => {
    const t = await start();
    await t.setUp();
    await t.hide();
    for (const job of AI_JOBS) await expect(t.backend.aiService.forTask(job, { foreground: true }), job).rejects.toMatchObject({ kind: "not_configured", i18n: { key: "errors.ai.hidden" } });
    expect(t.built).toEqual([]);
    expect(await aiAllowed(t.backend.store)).toBe(false);
    expect(await readSmartCategorize(t.backend.store)).toBe(false);
    await t.hide(false);
    await t.backend.aiService.forTask("summary");
    expect(t.built).toHaveLength(1);
    expect(await aiAllowed(t.backend.store)).toBe(true);
    expect(await readSmartCategorize(t.backend.store)).toBe(true);
  });

  it("every feature reads as off, and nothing saved changes: shown again, each is as it was left", async () => {
    const t = await start();
    await t.setUp();
    const before = await readSettings(t.backend.store);
    expect(switches(before)).toEqual(Array(9).fill(true));
    const hidden = await t.hide();
    expect(hidden.ai.hidden).toBe(true);
    expect(switches(hidden)).toEqual(Array(9).fill(false));
    expect(switches(await readStoredSettings(t.backend.store))).toEqual(Array(9).fill(true));
    // another setting changed meanwhile doesn't write the reading down
    await t.client.call("settings.update", { tips: false, today: { prepareAt: "07:00" } });
    const after = await t.hide(false);
    expect(switches(after)).toEqual(Array(9).fill(true));
    expect(after.today.prepareAt).toBe("07:00");
    expect(after.ai).toEqual(before.ai);
  });

  it("what's in flight stops", async () => {
    const t = await start();
    await t.setUp();
    await t.backend.aiService.forTask("summary");
    const running = t.held.at(-1)!.complete(request);
    const stopped = expect(running).rejects.toSatisfy((e: unknown) => (e as AiError).kind === "cancelled" || (e as Error).name === "AbortError");
    await t.hide();
    await stopped;
  });

  it("a job whose read of the switch was still out when it turned doesn't start", async () => {
    const t = await start();
    await t.setUp();
    const settings = t.backend.store.settings as unknown as { get: (...a: unknown[]) => Promise<unknown> };
    const get = settings.get.bind(settings);
    let release = () => {};
    const wait = new Promise<void>((r) => (release = r));
    const spy = vi.spyOn(settings, "get").mockImplementationOnce(async (...a) => {
      const value = await get(...a);
      await wait;
      return value;
    });
    const starting = expect(t.backend.aiService.forTask("writing")).rejects.toMatchObject({ i18n: { key: "errors.ai.hidden" } });
    await vi.waitFor(() => expect(spy).toHaveBeenCalled());
    await t.hide();
    release();
    await starting;
    expect(t.built).toEqual([]);
  });

  it("each AI job hears it as its own switch going off, and every window hears the setting", async () => {
    const t = await start();
    await t.setUp();
    const other = t.connect("other");
    const heard: boolean[] = [];
    other.on("settings", (s) => heard.push(s.hideAi));
    const followups = vi.spyOn(t.backend.followups, "settingsChanged");
    const summaries = vi.spyOn(t.backend.summaries, "settingsChanged");
    const today = vi.spyOn(t.backend.today, "settingsChanged");
    const refresh = vi.spyOn(t.backend.attention, "refresh");
    await t.hide();
    expect(followups.mock.lastCall![0].followups.enabled).toBe(false);
    expect(summaries.mock.lastCall![0].summaries.enabled).toBe(false);
    expect(today).toHaveBeenCalled();
    // the Dock's number may have counted What matters
    expect(refresh).toHaveBeenCalled();
    await vi.waitFor(() => expect(heard).toContain(true));
  });

  it("an export carries it; an import can hide AI, everywhere at once, and never shows it again", async () => {
    const a = await start();
    const shown = await exportMailbox(a.backend);
    await a.hide();
    const hidden = await exportMailbox(a.backend);
    const b = await start();
    await b.setUp();
    const heard: boolean[] = [];
    b.client.on("settings", (s) => heard.push(s.hideAi));
    const summaries = vi.spyOn(b.backend.summaries, "settingsChanged");
    await importMailbox(b.backend, hidden);
    expect((await readSettings(b.backend.store)).hideAi).toBe(true);
    expect(summaries.mock.calls[0]![0].summaries.enabled).toBe(false);
    await vi.waitFor(() => expect(heard).toContain(true));
    await importMailbox(b.backend, shown);
    expect((await readSettings(b.backend.store)).hideAi).toBe(true);
  });
});
