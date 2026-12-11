import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ os: "ios", state: "active", calls: [] as string[] }));
vi.mock("react-native", () => ({
  Platform: { get OS() { return h.os; } },
  AppState: { get currentState() { return h.state; } },
}));
vi.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" },
  NotificationFeedbackType: { Success: "success", Warning: "warning", Error: "error" },
  AndroidHaptics: { Gesture_Start: "gesture-start", Gesture_End: "gesture-end", Confirm: "confirm", Reject: "reject", Segment_Tick: "segment-tick", Context_Click: "context-click" },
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
});
