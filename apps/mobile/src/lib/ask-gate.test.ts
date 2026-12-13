import { beforeAll, describe, expect, it } from "vitest";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import type { AppleOfferView } from "@terno/client/apple-purchase";
import { askGate } from "./ask-gate";

const ai = (o: object = {}) => ({ provider: "ollama", model: "m", needsKey: false, hasKey: false, keyConfirmed: false, keyUnreadable: false, keys: {}, ...o }) as never;
const offer = (o: { ai?: object; ask?: boolean } = {}) => ({ devAi: null, settings: { ai: ai(o.ai), ask: { enabled: o.ask ?? true } } as never });
const none: AppleOfferView = { kind: "none" };
const free = { ai: { provider: "none" } };

describe("plan 431: what the Ask tab shows (Neon's critique, 4)", () => {
  beforeAll(() => setLocale("en", en));

  it("Ask itself where it's offered", () => {
    expect(askGate(offer(), none)).toEqual({ kind: "open" });
  });

  it("switched off where it could run: the way is its switch", () => {
    expect(askGate(offer({ ask: false }), none)).toEqual({ kind: "closed", line: "Ask is turned off.", way: "turnOn" });
  });

  it("Terno AI waiting for your yes: My Account", () => {
    expect(askGate(offer({ ai: { provider: "none", managed: { state: "needsConsent", pausedUntil: null } } }), none)).toMatchObject({ way: "consent", line: expect.stringMatching(/My Account/) });
  });

  it("without AI: Pro's offer where it's sold or shown (the sample mail), a line alone where it can't help", () => {
    expect(askGate(offer(free), { kind: "sell", price: "$15", missing: false })).toEqual({ kind: "closed", line: "Ask comes with Terno Pro.", way: "pro" });
    expect(askGate(offer(free), { kind: "sample", price: null })).toMatchObject({ way: "pro" });
    expect(askGate(offer(free), { kind: "noStore" })).toMatchObject({ way: null, line: expect.stringMatching(/can’t be bought in the app/) });
    expect(askGate(offer(free), { kind: "closed" })).toMatchObject({ way: null, line: expect.stringMatching(/isn’t on sale/) });
    expect(askGate(offer(free), { kind: "confirming" })).toMatchObject({ way: null, line: expect.stringMatching(/being confirmed/) });
  });

  it("anything else: Settings → AI", () => {
    expect(askGate(offer(free), none)).toMatchObject({ way: "settings" });
    // a local build with Dev mode's AI off
    expect(askGate({ ...offer(), devAi: {} }, none)).toMatchObject({ way: "settings" });
  });
});
