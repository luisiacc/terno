import type { AiSettings, AppSettings } from "@terno/core/rpc";
import { describe, expect, it } from "vitest";
import { accountAi, accountAiSwitchOffered, aiAllowed, aiFeaturesOffered, aiHidden, askOffered, categoryNoteOffered, draftingOffered, followupsOffered, repliesOffered, schedulingArrivalsOffered, summariesOffered, todayOffered } from "./ai-offer";

describe("what the AI features offer (plan 147)", () => {
  const set = (over: Partial<AiSettings> = {}) => ({ provider: "none", model: "", preset: null, baseURL: null, local: false, hasKey: false, keyConfirmed: false, keyUnreadable: false, keys: {}, ...over }) as AiSettings;
  const settings = (ai: AiSettings, over: Partial<AppSettings> = {}) => ({ ai, ask: { enabled: true }, followups: { enabled: true }, replies: { enabled: true }, devAi: false, ...over }) as AppSettings;
  const writing = [summariesOffered, draftingOffered, askOffered, todayOffered];
  const every = [...writing, followupsOffered, repliesOffered];
  const ownKey = set({ provider: "anthropic", model: "m", hasKey: true, keyConfirmed: true, keys: { anthropic: { hasKey: true, keyHint: null } } });

  it("plan 519: live mail is read early only where some account's own switch is on (Astra's review)", () => {
    const s = (ai: boolean[]) => ({ devAi: null, settings: settings(ownKey), accounts: ai.map((on, id) => ({ id, ai: on, feed: true })) });
    expect(schedulingArrivalsOffered(s([false, true]))).toBe(true);
    expect(schedulingArrivalsOffered(s([false, false]))).toBe(false);
    expect(schedulingArrivalsOffered(s([]))).toBe(false);
    expect(schedulingArrivalsOffered({ devAi: null, settings: settings(set()), accounts: [{ id: 1, ai: true, feed: true }] })).toBe(false);
  });

  it("a free install with nothing set up sees no writing feature", () => {
    for (const offered of writing) expect(offered({ devAi: null, settings: settings(set()) })).toBe(false);
    for (const offered of every) expect(offered({ devAi: null, settings: null })).toBe(false);
  });

  it("the user's own key or local model shows them, with no Pro (plan 85 decision 9)", () => {
    for (const offered of every) {
      expect(offered({ devAi: null, settings: settings(ownKey) })).toBe(true);
      expect(offered({ devAi: null, settings: settings(set({ provider: "ollama", model: "m", local: true })) })).toBe(true);
    }
  });

  it("on a local build the switch decides, whatever the profile has saved", () => {
    const devAi = { anthropic: true, openai: true, jev: true };
    for (const offered of every) {
      expect(offered({ devAi, settings: settings(ownKey) })).toBe(false);
      expect(offered({ devAi, settings: settings(set({ provider: "fake", model: "demo", local: true })) })).toBe(false);
      expect(offered({ devAi, settings: settings(ownKey, { devAi: true }) })).toBe(true);
    }
    // the switch on with only JEV's key: the overlay has no writing provider
    for (const offered of writing) expect(offered({ devAi, settings: settings(set({ keys: { jev: { hasKey: true, keyHint: null } } }), { devAi: true }) })).toBe(false);
  });

  it("plan 168: on Claude or OpenAI, either key is enough, whichever of the two is stored; AI off with a key stays off", () => {
    const openai = { hasKey: true, keyHint: null };
    for (const offered of every) expect(offered({ devAi: null, settings: settings(set({ provider: "anthropic", keys: { openai } })) })).toBe(true);
    for (const offered of writing) expect(offered({ devAi: null, settings: settings(set({ keys: { openai } })) })).toBe(false);
  });

  it("plan 298: Terno AI, by the backend's readiness: on or paused shows them with nothing set up (a local build's switch off too); before the yes, none", () => {
    const devAi = { anthropic: true, openai: true, jev: true };
    const managed = (state: "on" | "paused" | "needsConsent") => settings(set({ managed: { state, pausedUntil: state === "paused" ? 1 : null } }));
    for (const offered of every) {
      for (const state of ["on", "paused"] as const) {
        expect(offered({ devAi: null, settings: managed(state) }), state).toBe(true);
        expect(offered({ devAi, settings: managed(state) }), state).toBe(true);
      }
    }
    for (const offered of writing) expect(offered({ devAi: null, settings: managed("needsConsent") })).toBe(false);
  });

  it("plan 505: hidden, nothing is offered, whatever runs it: a key, a local model, Dev mode, Terno AI", () => {
    const devAi = { anthropic: true, openai: true, jev: true };
    for (const ai of [ownKey, set({ provider: "ollama", model: "m", local: true }), set({ managed: { state: "on", pausedUntil: null } }), set({ managed: { state: "needsConsent", pausedUntil: null } })]) {
      for (const dev of [null, devAi]) {
        const state = { devAi: dev, settings: settings({ ...ai, hidden: true }, { devAi: true, hideAi: true }), accounts: [] };
        expect(aiHidden(state)).toBe(true);
        for (const offered of [...every, aiAllowed, aiFeaturesOffered, categoryNoteOffered, accountAiSwitchOffered]) expect(offered(state), offered.name).toBe(false);
      }
    }
    expect(aiHidden({ settings: settings(ownKey) })).toBe(false);
  });

  it("each feature's own switch still holds", () => {
    expect(askOffered({ devAi: null, settings: settings(ownKey, { ask: { enabled: false } as AppSettings["ask"] }) })).toBe(false);
    expect(followupsOffered({ devAi: null, settings: settings(ownKey, { followups: { enabled: false } as AppSettings["followups"] }) })).toBe(false);
    expect(repliesOffered({ devAi: null, settings: settings(ownKey, { replies: { enabled: false } as AppSettings["replies"] }) })).toBe(false);
  });

  it("plan 211: on a conversation, its account's own AI switch too; an account not known, or none named, is on", () => {
    const accounts = [{ id: 1, ai: false }, { id: 2, ai: true }, { id: 3 }];
    for (const offered of [summariesOffered, followupsOffered, repliesOffered, draftingOffered]) {
      const s = { devAi: null, settings: settings(ownKey), accounts };
      expect([offered(s, 1), offered(s, 2), offered(s, 3), offered(s, 9), offered(s)]).toEqual([false, true, true, true, true]);
    }
    expect(aiAllowed({ devAi: null, settings: settings(ownKey), accounts }, 1)).toBe(false);
    expect(accountAi({ accounts }, null)).toBe(true);
  });

  it("plan 319: a category's note is offered wherever categorizing can run: a JEV key alone will do, nothing set up won't", () => {
    expect(categoryNoteOffered({ devAi: null, settings: settings(set()) })).toBe(false);
    expect(categoryNoteOffered({ devAi: null, settings: null })).toBe(false);
    expect(categoryNoteOffered({ devAi: null, settings: settings(ownKey) })).toBe(true);
    expect(categoryNoteOffered({ devAi: null, settings: settings(set({ keys: { jev: { hasKey: true, keyHint: null } } })) })).toBe(true);
    // a local build's switch off: no AI at all
    expect(categoryNoteOffered({ devAi: { anthropic: true }, settings: settings(ownKey) })).toBe(false);
  });

  it("plan 434's revision: an account's Use AI switch is there wherever its mail can reach a model, a JEV key alone included", () => {
    const jevOnly = set({ keys: { jev: { hasKey: true, keyHint: null } } });
    expect(draftingOffered({ devAi: null, settings: settings(jevOnly) })).toBe(false);
    expect(accountAiSwitchOffered({ devAi: null, settings: settings(jevOnly) })).toBe(true);
    expect(accountAiSwitchOffered({ devAi: null, settings: settings(ownKey) })).toBe(true);
    expect(accountAiSwitchOffered({ devAi: null, settings: settings(set()) })).toBe(false);
  });
});
