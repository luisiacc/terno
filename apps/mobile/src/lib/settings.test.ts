import { describe, expect, it } from "vitest";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { accountRows, aiStateLine, aiSwitches, languageName, perAppLanguage, thisDevice, whoAmI, windowRows } from "./settings";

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

describe("Settings' pages (plan 383)", () => {
  it("names the device and the language Terno shows, in that language", () => {
    setLocale("en", en);
    expect([thisDevice("ios"), thisDevice("android"), languageName()]).toEqual(["this iPhone", "this phone", "English"]);
    setLocale("es", es);
    expect([thisDevice("ios"), languageName()]).toEqual(["este iPhone", "Español"]);
    setLocale("en", en);
  });

  it("Download mail from: the usual windows for all accounts; for one, the general one first, and its own kept", () => {
    setLocale("en", en);
    expect(windowRows(180, 180, false).map((r) => [r.days, r.on])).toEqual([[30, false], [90, false], [180, true], [365, false], [730, false]]);
    const own = windowRows(180, null, true);
    expect(own[0]).toEqual({ days: null, label: "Same as all accounts", line: "The last 180 days", on: true });
    expect(own.filter((r) => r.on)).toHaveLength(1);
    // an account's window that's none of the usual ones is still a choice, and checked (Neon's review, 12)
    expect(windowRows(180, 1095, true).filter((r) => r.on).map((r) => r.days)).toEqual([1095]);
  });

  it("an account's rows: all-accounts Inbox with several (or while it's out), follow-ups only while its AI is on", () => {
    expect(accountRows({ unified: true }, 1, true)).toEqual({ allInbox: false, ai: true, followups: true });
    expect(accountRows({ unified: false }, 1, true).allInbox).toBe(true);
    expect(accountRows({ unified: true }, 2, false)).toEqual({ allInbox: true, ai: false, followups: false });
    expect(accountRows({ unified: true, ai: false }, 2, true).followups).toBe(false);
  });
});

describe("General's Language row (plan 383, Astra's review 10)", () => {
  it("sends the person to a language for Terno alone only where the system has one: iOS, Android 13 and later", () => {
    expect(perAppLanguage("ios", "18.2")).toBe(true);
    expect(perAppLanguage("android", 33)).toBe(true);
    expect(perAppLanguage("android", 32)).toBe(false);
  });
});
