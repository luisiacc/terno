import { describe, expect, it } from "vitest";
import { aiStateLine, aiSwitches, whoAmI } from "./settings";

const account = (email: string, displayName = "", senderName = "") => ({ email, displayName, senderName }) as never;

describe("whoAmI", () => {
  it("the owner, else the first account's sending name, else nobody", () => {
    expect(whoAmI({ owner: { displayName: "Luis A", email: "l@x.test" } as never, accounts: [account("a@x.test", "Work")] })).toEqual({ name: "Luis A", email: "l@x.test" });
    expect(whoAmI({ owner: null, accounts: [account("a@x.test", "Work", "Ana Ruiz")] })).toEqual({ name: "Ana Ruiz", email: "a@x.test" });
    expect(whoAmI({ owner: null, accounts: [account("a@x.test")] })).toEqual({ name: "a@x.test", email: "a@x.test" });
    expect(whoAmI({ owner: null, accounts: [] })).toBeNull();
  });
});

describe("Settings → AI (plan 380 §7)", () => {
  const ai = (o: object = {}) => ({ provider: "ollama", model: "m", needsKey: false, hasKey: false, keyConfirmed: false, keyUnreadable: false, keys: {}, ...o }) as never;

  it("Terno AI's state in a line: on, paused until it renews, waiting for your yes, or that it comes with Pro; the sample mail's demo model", () => {
    expect(aiStateLine(ai({ managed: { state: "on", pausedUntil: null } }), false)).toBe("AI runs on Terno AI with Pro.");
    expect(aiStateLine(ai({ managed: { state: "paused", pausedUntil: new Date(2026, 11, 31).getTime() } }), false)).toMatch(/paused until December 31/);
    expect(aiStateLine(ai({ managed: { state: "needsConsent", pausedUntil: null } }), false)).toMatch(/turn it on in My Account/);
    expect(aiStateLine(ai({ provider: "none" }), false)).toMatch(/comes with Terno Pro/);
    expect(aiStateLine(ai({ managed: { state: "on", pausedUntil: null } }), true)).toMatch(/offline demo model/);
  });

  it("the features' switches, each saving its own setting; none where AI isn't offered (a Free mailbox)", () => {
    const settings = { ai: ai(), summaries: { enabled: true }, replies: { enabled: false }, ask: { enabled: true }, followups: { enabled: false } } as never;
    const switches = aiSwitches({ devAi: null, settings });
    expect(switches.map((s) => [s.id, s.on])).toEqual([["summaries", true], ["replies", false], ["ask", true], ["followups", false]]);
    expect(switches[1]!.change(true)).toEqual({ replies: { enabled: true } });
    expect(switches[2]!.change(false)).toEqual({ ask: { enabled: false } });
    expect(aiSwitches({ devAi: null, settings: { ...(settings as object), ai: ai({ provider: "none" }) } as never })).toEqual([]);
  });
});
