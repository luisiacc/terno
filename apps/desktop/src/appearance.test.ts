import { describe, expect, it } from "vitest";
import { WINDOW_CONTROLS_HEIGHT, parseAppearance, titleBarOverlay, windowFrame, windowVibrancy } from "./appearance";

describe("main: native vibrancy", () => {
  it("follows the renderer's theme on macOS, defaulting to on", () => {
    expect(windowVibrancy(true, null, false)).toBe(true);
    expect(windowVibrancy(true, { vibrancy: false }, false)).toBe(false);
    expect(windowVibrancy(false, { vibrancy: true }, false)).toBe(false);
  });

  it("is off whenever the OS asks for reduced transparency, whatever the renderer sent", () => {
    expect(windowVibrancy(true, { vibrancy: true }, true)).toBe(false);
    expect(windowVibrancy(true, null, true)).toBe(false);
  });
});

describe("main: appearance messages", () => {
  it("accepts an opaque background and normalizes case", () => {
    expect(parseAppearance({ themeSource: "dark", background: "#2E3440", vibrancy: false })).toEqual({ themeSource: "dark", background: "#2e3440", vibrancy: false });
  });

  it("keeps a message whose background is translucent: the alpha is dropped, not the message", () => {
    expect(parseAppearance({ themeSource: "light", background: "#aabbcc80", vibrancy: false })).toEqual({ themeSource: "light", background: "#aabbcc", vibrancy: false });
    expect(parseAppearance({ themeSource: "light", background: "#abc8", vibrancy: true })).toEqual({ themeSource: "light", background: "#aabbcc", vibrancy: true });
  });

  it("refuses anything else", () => {
    for (const bad of [null, "x", { themeSource: "sepia", background: "#000000", vibrancy: true }, { themeSource: "dark", background: "red", vibrancy: true }, { themeSource: "dark", background: "#00000", vibrancy: true }, { themeSource: "dark", background: "#000000", vibrancy: "yes" }]) {
      expect(parseAppearance(bad)).toBeNull();
    }
  });
});

describe("plan 366: Windows' window buttons", () => {
  it("a message may carry the theme's text (Windows sends it); without one it is exactly as before; a bad one is dropped alone", () => {
    const base = { themeSource: "dark", background: "#1C1D22", vibrancy: false };
    expect(parseAppearance(base)).toEqual({ themeSource: "dark", background: "#1c1d22", vibrancy: false });
    expect(parseAppearance({ ...base, foreground: "#ECECEEFF" })).toEqual({ themeSource: "dark", background: "#1c1d22", vibrancy: false, foreground: "#ececee" });
    expect(parseAppearance({ ...base, foreground: "white" })).toEqual({ themeSource: "dark", background: "#1c1d22", vibrancy: false });
  });

  it("macOS keeps its inset traffic lights and Linux its system title bar; Windows hides its bar and draws only its buttons, transparent, in the theme's text, as tall as the panes' title bands", () => {
    expect(windowFrame("darwin", { foreground: "#ffffff" }, true)).toEqual({ titleBarStyle: "hiddenInset" });
    expect(windowFrame("linux", { foreground: "#ffffff" }, true)).toEqual({ titleBarStyle: "default" });
    expect(windowFrame("win32", { foreground: "#222222" }, false)).toEqual({ titleBarStyle: "hidden", titleBarOverlay: { color: "#00000000", symbolColor: "#222222", height: 52 } });
    expect(WINDOW_CONTROLS_HEIGHT).toBe(52);
    // before the page has said: the mode's default text
    expect(titleBarOverlay(null, true).symbolColor).toBe("#ececee");
    expect(titleBarOverlay(null, false).symbolColor).toBe("#1c1d22");
  });
});
