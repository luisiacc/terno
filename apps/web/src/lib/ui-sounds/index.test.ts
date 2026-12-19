// @vitest-environment jsdom
/**
 * Plan 444: interface sounds listen only while on, play the classified file through one gain at 10 % on the press
 * (not the release), stay quiet for the keyboard and for the presses that open a menu, rest when idle, and let
 * everything go when turned off.
 */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettings } from "@terno/core/rpc";
import { uiFeedback } from "@terno/ui/lib/ui-feedback";
import { setApp } from "~/state/app";
import { installUiSounds, useUiSounds } from "./index";
import { REST_MS, VOLUME } from "./player";
import { useSendTap } from "../sounds";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
// a Mac, where Control-press is a right-click (read once, as the app loads)
vi.hoisted(() => {
  Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
  // (the setup's own sounds come with the app's appearance, which reads it)
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});

type Source = { buffer: { url: string } | null; connect: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn> };
class FakeContext {
  state: "running" | "suspended" | "closed" = "running";
  destination = {};
  gain = { gain: { value: 1 }, connect: vi.fn() };
  sources: Source[] = [];
  options: unknown;
  constructor(options: unknown) {
    this.options = options;
    made.push(this);
  }
  createGain() {
    return this.gain;
  }
  decodeAudioData = vi.fn(async (b: ArrayBuffer) => ({ url: new TextDecoder().decode(b) }));
  createBufferSource() {
    if (failSources) throw new Error("no device");
    const s: Source = { buffer: null, connect: vi.fn(), start: vi.fn() };
    this.sources.push(s);
    return s;
  }
  suspend = vi.fn(async () => void (this.state = "suspended"));
  resume = vi.fn(async () => void (this.state = "running"));
  close = vi.fn(async () => void (this.state = "closed"));
}

const made: FakeContext[] = [];
let failSources = false;
let uninstall: (() => void) | null = null;

beforeEach(() => {
  made.length = 0;
  failSources = false;
  vi.stubGlobal("AudioContext", FakeContext);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ arrayBuffer: async () => new TextEncoder().encode(String(url)).buffer })));
  document.body.innerHTML = `<div role="option" id="row">Ana</div><button data-ui-sound="button" id="send">Send</button><input id="field">`;
});
afterEach(() => {
  uninstall?.();
  uninstall = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setApp({ settings: null });
});

const press = (el: Element, { button = 0, ctrlKey = false, isPrimary = true } = {}) => {
  const e = new MouseEvent("pointerdown", { bubbles: true, button, ctrlKey });
  Object.defineProperty(e, "isPrimary", { value: isPrimary });
  el.dispatchEvent(e);
};
const click = (el: Element, detail = 1) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, detail }));
const release = (el: Element) => {
  const e = new MouseEvent("pointerup", { bubbles: true });
  Object.defineProperty(e, "isPrimary", { value: true });
  el.dispatchEvent(e);
  el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  click(el);
};
const played = () => made[0]!.sources.map((s) => s.buffer!.url.match(/(click|menu|button)\.wav/)![1]);

async function installed() {
  uninstall = installUiSounds();
  await vi.waitFor(() => expect(made[0]?.decodeAudioData).toHaveBeenCalledTimes(3));
  await Promise.resolve();
  return made[0]!;
}

describe("installUiSounds", () => {
  it("decodes the three files at once and plays through one gain at 10 %", async () => {
    const ctx = await installed();
    expect(ctx.options).toEqual({ latencyHint: "interactive" });
    expect(ctx.gain.gain.value).toBe(VOLUME);
    expect(VOLUME).toBe(0.1);
    expect(ctx.gain.connect).toHaveBeenCalledWith(ctx.destination);
    press(document.getElementById("row")!);
    press(document.getElementById("send")!);
    expect(played()).toEqual(["click", "button"]);
    expect(ctx.sources.every((s) => s.connect.mock.calls[0]![0] === ctx.gain && s.start.mock.calls.length === 1)).toBe(true);
  });

  it("a menu opened by the pointer taps once, through the ui package's channel", async () => {
    await installed();
    uiFeedback("menu");
    expect(played()).toEqual(["menu"]);
  });

  it("sounds on the press, not the release: letting go adds nothing", async () => {
    await installed();
    const row = document.getElementById("row")!;
    press(row);
    expect(played()).toEqual(["click"]);
    release(row);
    expect(played()).toEqual(["click"]);
  });

  it("the keyboard, a right press, Control-press on a Mac, a second finger and a press in a field are silent", async () => {
    await installed();
    const send = document.getElementById("send")!;
    click(send, 0); // Enter or Space on a focused button
    press(send, { button: 2 }); // its menu's tap is the menu's own
    press(send, { ctrlKey: true });
    press(send, { isPrimary: false });
    press(document.getElementById("field")!);
    expect(made[0]!.sources).toHaveLength(0);
    // the next plain press sounds again
    press(send);
    expect(played()).toEqual(["button"]);
  });

  it("a sound asked for while the files still decode plays when they land, if soon (Codex code review #8)", async () => {
    let land: () => void = () => {};
    const held = new Promise<void>((r) => (land = r));
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ arrayBuffer: async () => (await held, new TextEncoder().encode(String(url)).buffer) })));
    uninstall = installUiSounds();
    const ctx = made[0]!;
    uiFeedback("menu"); // a right-click the moment it turned on
    land();
    await vi.waitFor(() => expect(ctx.sources).toHaveLength(1));
    expect(played()).toEqual(["menu"]);
  });

  it("…but not one asked for long before they land", async () => {
    let land: () => void = () => {};
    const held = new Promise<void>((r) => (land = r));
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ arrayBuffer: async () => (await held, new TextEncoder().encode(String(url)).buffer) })));
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    uninstall = installUiSounds();
    const ctx = made[0]!;
    uiFeedback("menu");
    now.mockReturnValue(2000);
    land();
    await vi.waitFor(() => expect(ctx.decodeAudioData).toHaveBeenCalledTimes(3));
    await new Promise((r) => setTimeout(r, 0));
    expect(ctx.sources).toHaveLength(0);
    now.mockRestore();
  });

  it("rests a few seconds after it last woke, and a press wakes it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const ctx = await installed();
    vi.advanceTimersByTime(REST_MS);
    expect(ctx.suspend).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(ctx.state).toBe("suspended");
    // a press that makes no sound wakes it too, and it rests again after (Codex critique #8)
    press(document.getElementById("field")!);
    expect(ctx.resume).toHaveBeenCalledOnce();
    await Promise.resolve();
    vi.advanceTimersByTime(REST_MS - 1);
    expect(ctx.suspend).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1);
    expect(ctx.suspend).toHaveBeenCalledTimes(2);
  });

  it("a sound that can't play never throws out of the press", async () => {
    await installed();
    failSources = true;
    expect(() => press(document.getElementById("row")!)).not.toThrow();
    expect(() => uiFeedback("menu")).not.toThrow();
  });

  it("turned off, it stops listening and closes the context", async () => {
    const ctx = await installed();
    uninstall!();
    uninstall = null;
    expect(ctx.close).toHaveBeenCalledOnce();
    press(document.getElementById("row")!);
    uiFeedback("menu");
    expect(ctx.sources).toHaveLength(0);
  });
});

describe("useUiSounds", () => {
  it("installs only while the setting is on: off makes no context and fetches nothing", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    const Probe = () => (useUiSounds(), null);
    const settings = (uiSounds: boolean) => act(() => setApp({ settings: { uiSounds } as AppSettings }));
    await settings(false);
    await act(async () => root.render(createElement(Probe)));
    expect(made).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
    await settings(true);
    expect(made).toHaveLength(1);
    await settings(false);
    expect(made[0]!.close).toHaveBeenCalledOnce();
    act(() => root.unmount());
  });
});

describe("useSendTap", () => {
  it("a control that sends now taps nothing while the whoosh is on; one that schedules keeps its tap (Codex code review #3)", async () => {
    const seen: string[] = [];
    const Probe = ({ later }: { later: boolean }) => (seen.push(useSendTap("button", later)), null);
    const root = createRoot(document.createElement("div"));
    for (const [sendSound, later, want] of [[true, false, "none"], [true, true, "button"], [false, false, "button"]] as const) {
      await act(async () => setApp({ settings: { sendSound } as AppSettings }));
      await act(async () => root.render(createElement(Probe, { later })));
      expect(seen.at(-1)).toBe(want);
    }
    act(() => root.unmount());
  });
});
