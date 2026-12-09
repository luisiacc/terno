import { describe, expect, it, vi } from "vitest";
import { AT_LOGIN_FLAG, LoginItem, atLogin, canOpenAtLogin, type LoginItemApp, type LoginItemHost } from "./login-item";
import { WINDOWS_APP_ID } from "./tray";

const host = (over: Partial<LoginItemHost> = {}): LoginItemHost => ({ platform: "win32", packaged: true, demo: false, testBuild: false, explicitProfile: false, exePath: "C:\\Users\\me\\AppData\\Local\\Programs\\Terno\\Terno.exe", ...over });

type Item = NonNullable<ReturnType<LoginItemApp["getLoginItemSettings"]>["launchItems"]>[number];
function fakeApp(items: Item[] = []) {
  const app = {
    items,
    getLoginItemSettings: vi.fn(() => ({ openAtLogin: app.items.length > 0, launchItems: app.items })),
    setLoginItemSettings: vi.fn((s: Parameters<LoginItemApp["setLoginItemSettings"]>[0]) => {
      app.items = s.openAtLogin ? [{ name: s.name!, path: s.path!, args: s.args!, scope: "user", enabled: true }] : [];
    }),
  };
  return app;
}

describe("plan 366: opening at sign-in (Windows)", () => {
  it("is offered only to a packaged Windows Terno on the user's own profile", () => {
    expect(canOpenAtLogin(host())).toBe(true);
    for (const over of [{ platform: "darwin" as const }, { platform: "linux" as const }, { packaged: false }, { demo: true }, { testBuild: true }, { explicitProfile: true }])
      expect(canOpenAtLogin(host(over)), JSON.stringify(over)).toBe(false);
  });

  it("off by default; turning it on writes Terno's own entry (its name, this exe, the flag), off removes it", () => {
    const app = fakeApp();
    const item = new LoginItem(app, host());
    expect(item.state()).toEqual({ can: true, on: false, blocked: false });
    expect(item.set(true)).toEqual({ can: true, on: true, blocked: false });
    expect(app.setLoginItemSettings).toHaveBeenLastCalledWith({ openAtLogin: true, path: host().exePath, args: [AT_LOGIN_FLAG], name: WINDOWS_APP_ID });
    expect(item.set(false)).toEqual({ can: true, on: false, blocked: false });
  });

  it("reads only Terno's user entry: disabled in Windows' Startup apps is blocked; a machine-wide or another app's isn't Terno's (Codex critique #8)", () => {
    const mine = { name: WINDOWS_APP_ID, path: host().exePath, args: [AT_LOGIN_FLAG], scope: "user", enabled: false };
    expect(new LoginItem(fakeApp([mine]), host()).state()).toEqual({ can: true, on: true, blocked: true });
    const others = [{ ...mine, scope: "machine", enabled: true }, { ...mine, name: "Other", enabled: true }];
    expect(new LoginItem(fakeApp(others), host()).state()).toEqual({ can: true, on: false, blocked: false });
  });

  it("nowhere else: no read, no write", () => {
    const app = fakeApp();
    const item = new LoginItem(app, host({ platform: "darwin" }));
    expect(item.state()).toEqual({ can: false, on: false, blocked: false });
    expect(item.set(true)).toEqual({ can: false, on: false, blocked: false });
    expect(app.getLoginItemSettings).not.toHaveBeenCalled();
    expect(app.setLoginItemSettings).not.toHaveBeenCalled();
  });

  it("a registry that refuses reads as off", () => {
    const app = fakeApp();
    app.getLoginItemSettings.mockImplementation(() => { throw new Error("denied"); });
    expect(new LoginItem(app, host()).state()).toEqual({ can: true, on: false, blocked: false });
  });

  it("a launch at sign-in is Windows' with the flag; a Mac never reads it", () => {
    expect(atLogin("win32", ["Terno.exe", AT_LOGIN_FLAG])).toBe(true);
    expect(atLogin("win32", ["Terno.exe"])).toBe(false);
    expect(atLogin("darwin", ["Terno", AT_LOGIN_FLAG])).toBe(false);
  });
});
