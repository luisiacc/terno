import { describe, expect, it, vi } from "vitest";
import { AT_LOGIN_FLAG, LoginItem, StoreLoginItem, atLogin, canOpenAtLogin, stateOfStartupTask, type LoginItemApp, type LoginItemHost } from "./login-item";
import type { StartupState } from "./store-package";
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

describe("plan 368: opening at sign-in, the Store's copy (its startup task)", () => {
  const storeHost = { platform: "win32" as const, packaged: true, demo: false, testBuild: false, explicitProfile: false };
  function fakeTask(state: StartupState | null, after: Partial<Record<"on" | "off", StartupState | null>> = {}) {
    const task = {
      state,
      startupState: vi.fn(async () => task.state),
      setStartup: vi.fn(async (on: boolean) => {
        task.state = (on ? after.on : after.off) ?? (on ? "enabled" : "disabled");
        return task.state;
      }),
    };
    return task;
  }

  it("Windows' states as the row shows them: what the user turned off in Windows, and policy, are never Terno's switch", () => {
    expect(stateOfStartupTask("enabled")).toEqual({ can: true, on: true, blocked: false });
    expect(stateOfStartupTask("disabled")).toEqual({ can: true, on: false, blocked: false });
    expect(stateOfStartupTask("disabled-by-user")).toEqual({ can: true, on: true, blocked: true, managed: "windows" });
    expect(stateOfStartupTask("enabled-by-policy")).toEqual({ can: true, on: true, blocked: false, managed: "policy" });
    expect(stateOfStartupTask("disabled-by-policy")).toEqual({ can: true, on: false, blocked: false, managed: "policy" });
    // Windows didn't answer: no row, so a change can't look done
    expect(stateOfStartupTask(null)).toEqual({ can: false, on: false, blocked: false });
  });

  it("turns the task on and off, answering what Windows says after, not what was asked", async () => {
    const task = fakeTask("disabled");
    const item = new StoreLoginItem(task, storeHost);
    expect(await item.set(true)).toEqual({ can: true, on: true, blocked: false });
    expect(task.setStartup).toHaveBeenLastCalledWith(true);
    expect(await item.set(false)).toEqual({ can: true, on: false, blocked: false });
    // Windows refused (it stays off): the row says off
    const refusing = fakeTask("disabled", { on: "disabled" });
    expect(await new StoreLoginItem(refusing, storeHost).set(true)).toEqual({ can: true, on: false, blocked: false });
  });

  it("two windows asking opposite things at once: the later ask wins, each read after the change before it (Codex code review #4)", async () => {
    const task = fakeTask("disabled");
    const item = new StoreLoginItem(task, storeHost);
    const [first, second] = await Promise.all([item.set(true), item.set(false)]);
    expect(first.on).toBe(true);
    expect(second.on).toBe(false);
    expect(task.state).toBe("disabled");
    expect(task.setStartup.mock.calls).toEqual([[true], [false]]);
  });

  it("never asks Windows to change a task the user or policy holds, or one already as asked", async () => {
    for (const [state, want] of [["disabled-by-user", true], ["enabled-by-policy", false], ["disabled-by-policy", true], ["enabled", true], ["disabled", false]] as const) {
      const task = fakeTask(state);
      await new StoreLoginItem(task, storeHost).set(want);
      expect(task.setStartup, state).not.toHaveBeenCalled();
    }
  });

  it("isn't offered to the demo, a test build or a test's profile: Windows isn't even asked", async () => {
    for (const over of [{ demo: true }, { testBuild: true }, { explicitProfile: true }, { packaged: false }]) {
      const task = fakeTask("disabled");
      const item = new StoreLoginItem(task, { ...storeHost, ...over });
      expect(await item.state()).toEqual({ can: false, on: false, blocked: false });
      expect(await item.set(true)).toEqual({ can: false, on: false, blocked: false });
      expect(task.startupState).not.toHaveBeenCalled();
    }
  });
});
