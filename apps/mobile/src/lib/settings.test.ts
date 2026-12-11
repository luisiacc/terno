import type { AppSettings } from "@terno/core/rpc";
import { describe, expect, it } from "vitest";
import { changeSettings, whoAmI } from "./settings";

const account = (email: string, displayName = "", senderName = "") => ({ email, displayName, senderName }) as never;

describe("whoAmI", () => {
  it("the owner, else the first account's sending name, else nobody", () => {
    expect(whoAmI({ owner: { displayName: "Luis A", email: "l@x.test" } as never, accounts: [account("a@x.test", "Work")] })).toEqual({ name: "Luis A", email: "l@x.test" });
    expect(whoAmI({ owner: null, accounts: [account("a@x.test", "Work", "Ana Ruiz")] })).toEqual({ name: "Ana Ruiz", email: "a@x.test" });
    expect(whoAmI({ owner: null, accounts: [account("a@x.test")] })).toEqual({ name: "a@x.test", email: "a@x.test" });
    expect(whoAmI({ owner: null, accounts: [] })).toBeNull();
  });
});

describe("changeSettings", () => {
  const base = { undoSend: true, undoSendSeconds: 5, remoteImages: "ask", htmlMailAppearance: "auto" } as AppSettings;
  it("shows the change at once, then the engine's answer", async () => {
    let shown = base;
    const answer = { ...base, remoteImages: "always" } as AppSettings;
    const client = { call: async () => answer, on: () => () => {} } as never;
    const seen: AppSettings[] = [];
    const ok = await changeSettings(client, base, { remoteImages: "always" }, (s) => seen.push((shown = s)), () => shown);
    expect(ok).toBe(true);
    expect(seen[0]?.remoteImages).toBe("always");
    expect(shown).toBe(answer);
  });
  it("a refused change puts back only its own keys, keeping one made meanwhile", async () => {
    let shown = base;
    const client = {
      call: async () => {
        shown = { ...shown, htmlMailAppearance: "paper" };
        throw new Error("no");
      },
      on: () => () => {},
    } as never;
    const ok = await changeSettings(client, base, { undoSendSeconds: 20 }, (s) => (shown = s), () => shown);
    expect(ok).toBe(false);
    expect(shown.undoSendSeconds).toBe(5);
    expect(shown.htmlMailAppearance).toBe("paper");
  });
});
