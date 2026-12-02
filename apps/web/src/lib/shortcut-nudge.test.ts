import type { AppSettings } from "@terno/core/rpc";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const store = new Map<string, string>();
  (globalThis as Record<string, unknown>).localStorage = { setItem: (k: string, v: string) => void store.set(k, v), getItem: (k: string) => store.get(k) ?? null, removeItem: (k: string) => void store.delete(k), clear: () => store.clear() };
});
import { setApp } from "~/state/app";
import { clicked, closeNudge, commandOfKeys, installShortcutNudges, keyUsed, NUDGE_AFTER, useNudge } from "./shortcut-nudge";
import { admit, resetTips } from "./tips";

/** A button as the listener sees it: its key, whether it's still in the page, whether it's disabled. */
function button(keys: string, { connected = true, disabled = false } = {}) {
  return { dataset: { shortcut: keys }, isConnected: connected, matches: () => disabled } as unknown as HTMLElement;
}
const now = (run: () => void) => run();
const settings = (over: Partial<AppSettings> = {}) => setApp({ settings: { tips: true, characterKeys: true, ...over } as AppSettings });
const clicks = (el: HTMLElement, n: number) => {
  for (let i = 0; i < n; i++) clicked(el, now);
};

beforeEach(() => settings());
afterEach(() => {
  resetTips();
  closeNudge();
  setApp({ settings: null });
});

describe("the key after the mouse (plan 333)", () => {
  it("names the key on the third click of the same command, once", () => {
    const star = button("s");
    clicks(star, NUDGE_AFTER - 1);
    expect(useNudge.getState().shown).toBeNull();
    clicked(star, now);
    expect(useNudge.getState().shown).toEqual({ anchor: star, keys: "s" });
    closeNudge();
    // a new day: Star's was said already
    localStorage.removeItem("terno:tips-last");
    clicks(star, NUDGE_AFTER);
    expect(useNudge.getState().shown).toBeNull();
  });

  it("knows the command a button's key runs, and skips a key with none or Escape", () => {
    expect(commandOfKeys("e")).toBe("thread.archive");
    expect(commandOfKeys("not a key")).toBeNull();
    clicks(button("escape"), NUDGE_AFTER);
    clicks(button("not a key"), NUDGE_AFTER);
    expect(useNudge.getState().shown).toBeNull();
  });

  it("never names a key already used for its command", () => {
    keyUsed("thread.star");
    clicks(button("s"), NUDGE_AFTER);
    expect(useNudge.getState().shown).toBeNull();
  });

  it("says nothing with Tips off, nor single keys turned off in Settings", () => {
    settings({ tips: false });
    clicks(button("s"), NUDGE_AFTER);
    expect(useNudge.getState().shown).toBeNull();
    settings({ characterKeys: false });
    clicks(button("s"), NUDGE_AFTER);
    expect(useNudge.getState().shown).toBeNull();
    // a chord is still a key to name
    clicks(button("mod+g"), NUDGE_AFTER);
    expect(useNudge.getState().shown?.keys).toBe("mod+g");
  });

  it("skips a disabled button, and one gone by the next frame without spending the day", () => {
    clicks(button("s", { disabled: true }), NUDGE_AFTER);
    expect(useNudge.getState().shown).toBeNull();
    clicks(button("e", { connected: false }), NUDGE_AFTER);
    expect(useNudge.getState().shown).toBeNull();
    // the day is still free, and the next click on a button that stays says it
    const archive = button("e");
    clicked(archive, now);
    expect(useNudge.getState().shown).toEqual({ anchor: archive, keys: "e" });
  });

  it("waits for a free day: another hint had it", () => {
    admit();
    clicks(button("s"), NUDGE_AFTER);
    expect(useNudge.getState().shown).toBeNull();
  });
});

describe("another window (Codex code review #7)", () => {
  it("reads the counts again after another window wrote them, never writing its own stale copy over them", () => {
    const listeners: Record<string, (e: unknown) => void> = {};
    const g = globalThis as unknown as { window?: unknown; document?: unknown };
    const hadWindow = "window" in g;
    const hadDocument = "document" in g;
    g.window ??= { addEventListener: (t: string, f: (e: unknown) => void) => void (listeners[t] = f), removeEventListener: () => {} };
    g.document ??= { addEventListener: () => {}, removeEventListener: () => {} };
    const uninstall = installShortcutNudges();
    const star = button("s");
    clicks(star, NUDGE_AFTER - 1);
    // another window: S pressed there
    localStorage.setItem("terno:shortcut-nudges", JSON.stringify({ clicks: {}, done: ["thread.star"] }));
    listeners.storage?.({ key: "terno:shortcut-nudges" });
    clicked(star, now);
    expect(useNudge.getState().shown).toBeNull();
    uninstall();
    if (!hadWindow) delete g.window;
    if (!hadDocument) delete g.document;
  });
});
