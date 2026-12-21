// @vitest-environment jsdom
import type { AppSettings } from "@terno/core/rpc";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { client } from "~/rpc/connection";
import { useAiDraftUi } from "~/lib/ai-draft-state";
import { useApp } from "~/state/app";
import { AiTab } from "./ai-tab";

/** Plan 168: Terno picks the model on Claude, OpenAI, Pro and Dev mode; only a local server or a service of the user's keeps a model field. */

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.mock("~/rpc/connection", () => ({ client: { call: vi.fn(), on: vi.fn(() => () => {}) } }));
vi.hoisted(() => Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }));

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  vi.useRealTimers();
});

async function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  return host;
}

const key = { hasKey: true, keyHint: "abcd", keyUnreadable: false, keyConfirmed: true, keyOrigin: null };
const settings = (over: Partial<AppSettings["ai"]> = {}) =>
  ({
    summaries: { enabled: true },
    ask: { enabled: true },
    followups: { enabled: false, nudgeAfterDays: 3 },
    dated: { enabled: false, enabledAt: null },
    replies: { enabled: false },
    today: { digest: false, show: true },
    devAi: false,
    ai: { provider: "anthropic", model: "claude-opus-5-5", baseURL: null, preset: null, local: false, hasKey: true, keyHint: "abcd", keyOrigin: null, keyConfirmed: true, keyUnreadable: false, capabilities: null, keys: { anthropic: key }, profiles: {}, monthlyLimitUsd: 20, ...over },
  }) as unknown as AppSettings;

const calls = () => vi.mocked(client.call).mock.calls;
const answer = (tests: Record<string, unknown> = {}) =>
  vi.mocked(client.call).mockImplementation((async (method: string, params: { provider?: string }) => {
    if (method === "ai.providers") return { providers: [{ id: "anthropic", needsKey: true }, { id: "openai", needsKey: true }, { id: "ollama", needsKey: false }], presets: [] };
    if (method === "ai.test") return tests[params.provider!] ?? { ok: true, latencyMs: 120, capabilities: { output: "json_schema" } };
    if (method === "ai.listModels") return { models: [{ id: "qwen3:8b" }], tookMs: 1 };
    if (method === "today.notNewsletters") return { senders: [] };
    if (method === "writing.prefs.get") return { global: { enabled: true, instructions: "", useSentMail: true }, accounts: {} };
    if (method === "ai.usage") return { today: { requests: 0, usd: 0 }, month: { requests: 0, usd: 0 }, monthAsk: { requests: 0, usd: 0 }, monthBackgroundUsd: 0, estimated: false };
    return {};
  }) as never);

const $ = (host: HTMLElement, id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

describe("Settings → AI", () => {
  beforeEach(() => {
    vi.mocked(client.call).mockReset();
    answer();
  });

  it("Claude or OpenAI: both key rows, the routing line, and no model field or list, whatever model was saved", async () => {
    const s = settings({ keys: { anthropic: key, openai: { ...key, keyHint: "wxyz" } } });
    useApp.setState({ devAi: null, settings: s } as never);
    const host = await render(<AiTab settings={s} update={vi.fn() as never} />);
    expect($(host, "ai-provider")!.textContent).toContain("Claude or OpenAI");
    expect($(host, "ai-key-row-anthropic")).not.toBeNull();
    expect($(host, "ai-key-row-openai")).not.toBeNull();
    expect($(host, "ai-model")).toBeNull();
    expect($(host, "ai-models")).toBeNull();
    expect($(host, "ai-routing")!.textContent).toBe("“What matters”, summaries, follow-ups and the newsletter digest run on OpenAI; drafting, Ask your mail and rules on Claude (Anthropic). Terno picks the model for each.");
    // nothing asks which models exist there: Terno doesn't offer them
    await act(async () => new Promise((r) => setTimeout(r, 450)));
    expect(calls().some(([method]) => method === "ai.listModels")).toBe(false);
  });

  it("plan 505: the switch comes first, off; on, it's all there is, and a subscriber is told the plan goes on", async () => {
    const s = settings();
    const free = { plan: { tier: "free" }, offer: { available: true, tiers: [], revision: null } };
    useApp.setState({ devAi: null, settings: s, plan: free } as never);
    const update = vi.fn(async () => {});
    const host = await render(<AiTab settings={{ ...s, hideAi: false }} update={update as never} />);
    const toggle = $(host, "ai-hide-switch")!;
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect($(host, "ai-hide")!.compareDocumentPosition($(host, "ai-provider")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => toggle.click());
    expect(update).toHaveBeenCalledWith({ hideAi: true });
    cleanup!();
    const hidden = { ...s, hideAi: true, ai: { ...s.ai, hidden: true } } as AppSettings;
    useApp.setState({ settings: hidden } as never);
    const alone = await render(<AiTab settings={hidden} update={update as never} />);
    expect(alone.querySelectorAll("[data-find], [data-setting], [role=switch]").length).toBeGreaterThan(0);
    expect([...alone.querySelectorAll("[role=switch]")].map((e) => (e as HTMLElement).dataset.testid)).toEqual(["ai-hide-switch"]);
    expect($(alone, "ai-provider")).toBeNull();
    expect($(alone, "ai-hide-pro")).toBeNull();
    cleanup!();
    useApp.setState({ plan: { ...free, plan: { tier: "pro" } } } as never);
    const pro = await render(<AiTab settings={hidden} update={update as never} />);
    expect($(pro, "ai-hide-pro")!.textContent).toContain("Your Terno Pro subscription continues.");
  });

  it("plan 505: hidden from another device, an open Writing style page stays with what was typed until it's left (Codex's code review, 4)", async () => {
    const s = { ...settings(), hideAi: false } as AppSettings;
    const hidden = { ...s, hideAi: true, ai: { ...s.ai, hidden: true } } as AppSettings;
    useApp.setState({ devAi: null, settings: s, accounts: [] } as never);
    useAiDraftUi.setState({ stylePage: true });
    const profile = { scopeKey: "you", scope: "you", label: null, language: "en", habits: { greetings: [{ text: "Hi", share: 1 }], signOffs: [] }, phrases: ["speak soon"], judgment: null, samples: 40, newSince: 0, edited: false, updatedAt: 1 };
    const others = vi.mocked(client.call).getMockImplementation()!;
    vi.mocked(client.call).mockImplementation((async (method: string, params: { scope?: string }) => (method === "writing.profiles.list" ? { profiles: params.scope === "you" ? [profile] : [], nextCursor: null, total: 1 } : (others as (...a: unknown[]) => unknown)(method, params))) as never);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    cleanup = () => {
      act(() => root.unmount());
      host.remove();
    };
    const draw = (x: AppSettings) => act(async () => (useApp.setState({ settings: x } as never), root.render(<AiTab settings={x} update={vi.fn() as never} />)));
    await draw(s);
    expect($(host, "ai-hide")).toBeNull();
    const page = $(host, "writing-style");
    expect(page).not.toBeNull();
    await draw(hidden);
    // the same page, never a new one: an editor open in it keeps its words
    expect($(host, "writing-style")).toBe(page);
    await act(async () => useAiDraftUi.setState({ stylePage: false }));
    expect($(host, "writing-style")).toBeNull();
    expect([...host.querySelectorAll<HTMLElement>("[role=switch]")].map((e) => e.dataset.testid)).toEqual(["ai-hide-switch"]);
  });

  // the owner: typing "ol" on the closed control switched to Ollama unseen, and the local model froze the machine
  it("the provider changes only by a pick from the open list, never by typing on the closed control", async () => {
    const s = settings({ keys: { anthropic: key, openai: { ...key, keyHint: "wxyz" } } });
    useApp.setState({ devAi: null, settings: s } as never);
    const update = vi.fn(async () => {});
    const host = await render(<AiTab settings={s} update={update as never} />);
    const trigger = $(host, "ai-provider")!;
    act(() => trigger.focus());
    for (const key of "ollama") act(() => void trigger.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
    await act(async () => {});
    expect(update).not.toHaveBeenCalled();
    expect(trigger.textContent).toContain("Claude or OpenAI");
    // a pick from the list (an item press, by click or Enter) still chooses it
    const ollama = document.querySelector<HTMLElement>('[data-testid="ai-choice-ollama"]')!;
    await act(async () => ollama.click());
    expect(update).toHaveBeenCalledWith({ ai: { provider: "ollama" } });
  });

  it("with no key yet, says either will do; a key saved for OpenAI goes to OpenAI", async () => {
    const s = settings({ provider: "anthropic", hasKey: false, keyHint: null, keys: {} });
    useApp.setState({ devAi: null, settings: s } as never);
    const host = await render(<AiTab settings={s} update={vi.fn() as never} />);
    expect($(host, "ai-routing")!.textContent).toBe("Add either key, or both. Terno picks the model for each feature.");
    expect(($(host, "ai-test") as HTMLButtonElement).disabled).toBe(true);
    const input = $(host, "ai-key-openai") as HTMLInputElement;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "sk-test-not-a-real-key");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    vi.mocked(client.call).mockImplementationOnce((async () => s) as never);
    await act(async () => input.form!.requestSubmit());
    expect(calls().find(([method]) => method === "ai.setKey")?.[1]).toEqual({ provider: "openai", preset: undefined, value: "sk-test-not-a-real-key" });
  });

  it("Test connection tries each saved key on the model Terno would use there, and says which one failed", async () => {
    answer({ openai: { ok: false, latencyMs: 80, error: { kind: "auth", message: "That key was refused" } } });
    const s = settings({ keys: { anthropic: key, openai: key } });
    useApp.setState({ devAi: null, settings: s } as never);
    const host = await render(<AiTab settings={s} update={vi.fn() as never} />);
    await act(async () => $(host, "ai-test")!.click());
    const asked = calls().filter(([method]) => method === "ai.test").map(([, p]) => p);
    expect(asked).toEqual([
      { provider: "anthropic", model: "claude-sonnet-5-5", baseURL: undefined, preset: undefined },
      // with both keys OpenAI runs only Luna, so that's what its key is tested on (Codex review)
      { provider: "openai", model: "gpt-6-luna", baseURL: undefined, preset: undefined },
    ]);
    expect($(host, "ai-test-result")!.textContent!.trim()).toMatch(/^Claude \(Anthropic\): Connected · 120 ms/);
    expect($(host, "ai-test-error")!.textContent).toMatch(/^OpenAI: That key was refused/);
  });

  it("with only an OpenAI key, its test is on Sol, drafting's model there", async () => {
    answer({});
    const s = settings({ hasKey: false, keys: { openai: key } });
    useApp.setState({ devAi: null, settings: s } as never);
    const host = await render(<AiTab settings={s} update={vi.fn() as never} />);
    await act(async () => $(host, "ai-test")!.click());
    expect(calls().filter(([method]) => method === "ai.test").map(([, p]) => (p as { model: string }).model)).toEqual(["gpt-6-sol"]);
  });

  it("a key confirmed for its endpoint makes an old test's failure stale (Codex code review)", async () => {
    answer({ anthropic: { ok: false, latencyMs: 80, error: { kind: "not_configured", message: "Saved for another endpoint" } } });
    const moved = settings({ keyConfirmed: false, keys: { anthropic: { ...key, keyConfirmed: false, keyOrigin: "https://old.example.test" } } });
    useApp.setState({ devAi: null, settings: moved } as never);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<AiTab settings={moved} update={vi.fn() as never} />));
    cleanup = () => {
      act(() => root.unmount());
      host.remove();
    };
    await act(async () => $(host, "ai-test")!.click());
    expect($(host, "ai-test-error")).not.toBeNull();
    const confirmed = settings({ keys: { anthropic: { ...key, keyOrigin: "https://api.anthropic.com" } } });
    await act(async () => root.render(<AiTab settings={confirmed} update={vi.fn() as never} />));
    expect($(host, "ai-test-error")).toBeNull();
  });

  it("a local server keeps its model field and the list of what's installed: Terno can't know it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const s = settings({ provider: "ollama", model: "qwen3:8b", local: true, hasKey: false, keyHint: null, baseURL: null, keys: {} });
    useApp.setState({ devAi: null, settings: s } as never);
    const host = await render(<AiTab settings={s} update={vi.fn() as never} />);
    expect(($(host, "ai-model") as HTMLInputElement).value).toBe("qwen3:8b");
    expect($(host, "ai-key-row-anthropic")).toBeNull();
    expect($(host, "ai-routing")).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(450));
    expect(calls().some(([method, p]) => method === "ai.listModels" && (p as { provider: string }).provider === "ollama")).toBe(true);
    expect(host.querySelectorAll('[data-testid="ai-model-option"]')).toHaveLength(1);
  });

  it("Dev mode's Pro AI: no provider, key or model to choose, and the line saying who runs what", async () => {
    const s = settings({ fromEnv: true, keys: { anthropic: key, openai: key, jev: key } });
    useApp.setState({ devAi: { anthropic: true, openai: true, jev: true }, settings: { ...s, devAi: true } } as never);
    const host = await render(<AiTab settings={{ ...s, devAi: true }} update={vi.fn() as never} />);
    for (const id of ["ai-provider", "ai-model", "ai-key-anthropic", "ai-key-openai", "ai-test"]) expect($(host, id), id).toBeNull();
    expect($(host, "ai-routing")!.textContent).toBe("“What matters”, summaries, follow-ups and the newsletter digest run on OpenAI; drafting, Ask your mail and rules on Claude (Anthropic). Terno picks the model for each. Smart categories run on JEV, and so does finding a file someone wants again when you open a reply to a person you sent files to: it gets their message and those files’ names and dates.");
    expect(host.querySelector('[data-testid$="-target"]')).toBeNull();
  });
});

describe("Settings → AI under Pro (plan 298)", () => {
  beforeEach(() => {
    vi.mocked(client.call).mockReset();
    answer();
  });
  const PROVIDER_CONTROLS = ["ai-provider", "ai-model", "ai-key-anthropic", "ai-key-openai", "ai-key", "ai-endpoint", "ai-test", "ai-limit", "ai-usage", "ai-categorize", "jev-key-row"];

  it("Terno AI on: the one note, the features, and none of the provider, key, model or ceiling controls; nothing asked of a provider", async () => {
    // a local model and a JEV key saved before Pro: kept, and not shown
    const s = settings({ provider: "ollama", model: "qwen3:8b", baseURL: "http://127.0.0.1:11434/v1", local: true, keys: { jev: key }, managed: { state: "on", pausedUntil: null } });
    useApp.setState({ devAi: null, settings: s } as never);
    const host = await render(<AiTab settings={s} update={vi.fn() as never} />);
    expect($(host, "ai-managed-note")!.textContent).toContain("AI runs on Terno AI with Pro.");
    for (const id of PROVIDER_CONTROLS) expect($(host, id), id).toBeNull();
    expect($(host, "ai-managed-paused")).toBeNull();
    expect($(host, "ai-summaries")).not.toBeNull();
    await act(async () => new Promise((r) => setTimeout(r, 450)));
    expect(calls().some(([method]) => method === "ai.listModels" || method === "ai.test" || method === "ai.usage")).toBe(false);
  });

  it("paused by the guard: until when, and that the mail is fine", async () => {
    const until = new Date(2026, 11, 12, 12).getTime();
    const s = settings({ managed: { state: "paused", pausedUntil: until } });
    useApp.setState({ devAi: null, settings: s } as never);
    const host = await render(<AiTab settings={s} update={vi.fn() as never} />);
    expect($(host, "ai-managed-paused")!.textContent).toBe("You’ve used all of this month’s Terno AI. What matters, follow-ups, summaries, Reply ready and the other AI features are paused until December 12, when it renews. Your mail is fine.");
    for (const id of PROVIDER_CONTROLS) expect($(host, id), id).toBeNull();
  });

  it("plan 308: paused, with a plan up sold, the note offers it", async () => {
    const until = new Date(2026, 11, 12, 12).getTime();
    const s = settings({ managed: { state: "paused", pausedUntil: until } });
    const upgrade = { id: "pro_plus", rank: 20, name: "Pro+", tagline: null, benefits: null, monthly: { amount: 30, currency: "USD" }, yearly: null };
    useApp.setState({ devAi: null, settings: s, plan: { plan: { tier: "pro", renews: true, periodEnd: null, tierId: "pro", name: null, interval: "month" }, offer: { available: true, tiers: [], revision: 2 }, upgrade } } as never);
    const host = await render(<AiTab settings={s} update={vi.fn() as never} />);
    expect($(host, "ai-managed-paused-upgrade")!.textContent).toBe("Get more with Pro+");
  });

  // Astra's review (2): revision 7
  it("Pro ended: the own provider shown as it was, with the question before any mail goes to it again", async () => {
    const s = settings({ managed: { state: "ownNeedsConfirm", pausedUntil: null } });
    const confirmed = settings({ managed: { state: "off", pausedUntil: null } });
    const others = vi.mocked(client.call).getMockImplementation()!;
    vi.mocked(client.call).mockImplementation(((method: string, params: never) => (method === "ai.confirmOwn" ? Promise.resolve(confirmed) : others(method as never, params))) as never);
    useApp.setState({ devAi: null, settings: s } as never);
    const host = await render(<AiTab settings={s} update={vi.fn() as never} />);
    expect($(host, "ai-own-confirm")!.textContent).toContain("Pro has ended. Your own AI provider is set up again; use it?");
    expect($(host, "ai-provider")).not.toBeNull();
    expect($(host, "ai-managed")).toBeNull();
    await act(async () => $(host, "ai-own-confirm-use")!.click());
    expect(calls().some(([method]) => method === "ai.confirmOwn")).toBe(true);
    expect(useApp.getState().settings?.ai.managed?.state).toBe("off");
  });

  it("before the user's yes: the way to give it, in My Account where the card says what each feature sends", async () => {
    const s = settings({ managed: { state: "needsConsent", pausedUntil: null } });
    useApp.setState({ devAi: null, settings: s, settingsTab: "ai" } as never);
    const host = await render(<AiTab settings={s} update={vi.fn() as never} />);
    for (const id of PROVIDER_CONTROLS) expect($(host, id), id).toBeNull();
    await act(async () => $(host, "ai-managed-consent-open")!.click());
    expect(useApp.getState().settingsTab).toBe("account");
    // the yes is the card's to ask: nothing here gives it
    expect(calls().some(([method]) => method === "plan.consentAi")).toBe(false);
  });
});
