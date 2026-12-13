import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ os: "ios", state: "active", haptics: true, calls: [] as string[], native: false }));
// the iOS module, where it's built (plan 437 §11)
vi.mock("../../modules/terno-feedback", () => ({
  get feedbackNative() {
    return h.native
      ? { impact: async (k: string) => void h.calls.push(`native:${k}`), prepare: async (k: string) => void h.calls.push(`ready:${k}`) }
      : null;
  },
}));
vi.mock("../host/feedback-record", () => ({ feedbackRecord: { get: () => ({ haptics: h.haptics, sounds: true }) } }));
vi.mock("react-native", () => ({
  Platform: { get OS() { return h.os; } },
  AppState: { get currentState() { return h.state; } },
}));
vi.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light", Medium: "medium", Soft: "soft" },
  NotificationFeedbackType: { Success: "success", Warning: "warning", Error: "error" },
  AndroidHaptics: { Gesture_Start: "gesture-start", Gesture_End: "gesture-end", Confirm: "confirm", Reject: "reject", Segment_Tick: "segment-tick", Context_Click: "context-click", Virtual_Key: "virtual-key", Keyboard_Tap: "keyboard-tap", Clock_Tick: "clock-tick" },
  impactAsync: async (s: string) => void h.calls.push(`impact:${s}`),
  notificationAsync: async (s: string) => void h.calls.push(`notify:${s}`),
  selectionAsync: async () => void h.calls.push("selection"),
  performAndroidHapticsAsync: async (s: string) => void h.calls.push(`android:${s}`),
}));

describe("plan 399 §5: one haptic vocabulary", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    h.calls = [];
    h.state = "active";
    h.haptics = true;
    h.native = false;
  });

  it("plan 437: soft down and crisp up, an opening, a back; on Android constants every version has (Astra's plan review, 8)", async () => {
    h.os = "ios";
    const ios = (await import("./haptics")).haptic;
    ios.press();
    ios.pop();
    ios.open();
    ios.back();
    h.os = "android";
    vi.resetModules();
    const android = (await import("./haptics")).haptic;
    android.press();
    android.pop();
    android.open();
    android.back();
    expect(h.calls).toEqual(["impact:soft", "impact:light", "impact:light", "impact:soft", "android:virtual-key", "android:keyboard-tap", "android:context-click", "android:clock-tick"]);
  });

  it("plan 437: Haptics off in Settings, nothing at all, the old moments too", async () => {
    h.os = "ios";
    h.haptics = false;
    const { haptic } = await import("./haptics");
    for (const moment of Object.values(haptic)) moment();
    expect(h.calls).toEqual([]);
    h.haptics = true;
    haptic.act();
    expect(h.calls).toEqual(["impact:light"]);
  });

  it("iOS's generators on iPhone, Android's own constants on Android", async () => {
    h.os = "ios";
    const ios = (await import("./haptics")).haptic;
    ios.armed();
    ios.destructive();
    ios.warning();
    h.os = "android";
    vi.resetModules();
    const android = (await import("./haptics")).haptic;
    android.armed();
    android.destructive();
    android.warning();
    expect(h.calls).toEqual(["impact:light", "impact:medium", "notify:warning", "android:gesture-start", "android:confirm", "android:reject"]);
  });

  it("the reel's landing is a firmer impact than an act's, its own on Android (plan 400, Astra's review, 19)", async () => {
    h.os = "ios";
    (await import("./haptics")).haptic.landed();
    h.os = "android";
    vi.resetModules();
    (await import("./haptics")).haptic.landed();
    expect(h.calls).toEqual(["impact:medium", "android:context-click"]);
  });

  it("the same moment twice within a beat is felt once; nothing while the app is in the background", async () => {
    h.os = "ios";
    const { haptic } = await import("./haptics");
    haptic.act();
    haptic.act();
    vi.advanceTimersByTime(100);
    haptic.act();
    h.state = "background";
    vi.advanceTimersByTime(100);
    haptic.act();
    expect(h.calls).toEqual(["impact:light", "impact:light"]);
  });

  it("plan 437 §11: on iOS through the module's held generators, each moment its kind; expo-haptics only where it isn't built", async () => {
    h.os = "ios";
    h.native = true;
    const { haptic } = await import("./haptics");
    haptic.press();
    haptic.pop();
    haptic.open();
    haptic.back();
    haptic.tab();
    haptic.destructive();
    haptic.selection();
    haptic.success();
    haptic.error();
    expect(h.calls).toEqual(["native:soft", "native:light", "native:light", "native:soft", "native:light", "native:medium", "native:selection", "native:success", "native:error"]);
  });

  it("plan 437 §11: readying a moment prepares its kind's generator, never feels it; nothing with Haptics off, behind, or without the module", async () => {
    h.os = "ios";
    h.native = true;
    const { readyHaptic } = await import("./haptics");
    readyHaptic("pop");
    readyHaptic("back");
    h.haptics = false;
    readyHaptic("pop");
    h.haptics = true;
    h.state = "background";
    readyHaptic("pop");
    h.state = "active";
    h.native = false;
    readyHaptic("pop");
    h.os = "android";
    vi.resetModules();
    (await import("./haptics")).readyHaptic("pop");
    expect(h.calls).toEqual(["ready:light", "ready:soft"]);
  });

  it("plan 437 §12: the back's kind for the module to feel at the pop's start, only when it may be felt now; never felt here", async () => {
    h.os = "ios";
    h.native = true;
    const { nativeHaptic } = await import("./haptics");
    const asked = [nativeHaptic("back")];
    h.haptics = false;
    asked.push(nativeHaptic("back"));
    h.haptics = true;
    h.state = "background";
    asked.push(nativeHaptic("back"));
    h.state = "active";
    h.native = false;
    asked.push(nativeHaptic("back"));
    expect([asked, h.calls]).toEqual([["soft", null, null, null], []]);
  });
});
