import { describe, expect, it } from "vitest";
import { canBeDefault, DefaultMail, type DefaultMailHost, type ProtocolApp } from "./default-mail";

const MAC: DefaultMailHost = { platform: "darwin", packaged: true, demo: false, testBuild: false, explicitProfile: false };

function fakeApp(o: { isDefault?: boolean; name?: string; set?: boolean | "throw" } = {}) {
  const calls: string[] = [];
  let isDefault = o.isDefault ?? false;
  const app: ProtocolApp = {
    isDefaultProtocolClient: (p) => (calls.push(`is:${p}`), isDefault),
    setAsDefaultProtocolClient: (p) => {
      calls.push(`set:${p}`);
      if (o.set === "throw") throw new Error("LaunchServices");
      if (o.set !== false) isDefault = true;
      return o.set !== false;
    },
    getApplicationNameForProtocol: (u) => (calls.push(`name:${u}`), isDefault ? "Terno.app" : (o.name ?? "Mail.app")),
  };
  return { app, calls };
}

describe("Terno as the default email app (plan 313)", () => {
  it("only a packaged Mac app with the user's mail can be: never a dev run, the demo, a test build, a test's profile, Linux or Windows", () => {
    expect(canBeDefault(MAC)).toBe(true);
    for (const h of [{ packaged: false }, { demo: true }, { testBuild: true }, { explicitProfile: true }, { platform: "linux" as const }, { platform: "win32" as const }]) expect(canBeDefault({ ...MAC, ...h }), JSON.stringify(h)).toBe(false);
  });

  it("says whether it is, and names the app that is, without its .app", () => {
    expect(new DefaultMail(fakeApp().app, MAC).state()).toEqual({ can: true, isDefault: false, current: "Mail" });
    expect(new DefaultMail(fakeApp({ isDefault: true }).app, MAC).state()).toEqual({ can: true, isDefault: true, current: "Terno" });
    expect(new DefaultMail(fakeApp({ name: "" }).app, MAC).state().current).toBeNull();
  });

  it("where it can't be (a copy on a test's profile too), nothing reaches LaunchServices, not even a read", () => {
    const { app, calls } = fakeApp();
    const d = new DefaultMail(app, { ...MAC, explicitProfile: true });
    expect(d.state()).toEqual({ can: false, isDefault: false, current: null });
    expect(d.make().ok).toBe(false);
    expect(calls).toEqual([]);
  });

  it("make: asks for mailto, then reads the state again; a refusal or a throw is not ok", () => {
    const made = fakeApp();
    expect(new DefaultMail(made.app, MAC).make()).toEqual({ ok: true, state: { can: true, isDefault: true, current: "Terno" } });
    expect(made.calls[0]).toBe("set:mailto");
    expect(new DefaultMail(fakeApp({ set: false }).app, MAC).make()).toMatchObject({ ok: false, state: { isDefault: false } });
    expect(new DefaultMail(fakeApp({ set: "throw" }).app, MAC).make().ok).toBe(false);
  });
});
