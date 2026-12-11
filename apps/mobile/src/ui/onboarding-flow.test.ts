import { describe, expect, it, vi } from "vitest";

vi.mock("../host/onboarding-record", () => ({ onboardingRecord: { note() {} } }));
const { closeOnce } = await import("./onboarding-flow");

describe("plan 400: Show Setup Again's Close (Astra's code review, 4)", () => {
  it("goes back once, and only while the preview is in front", () => {
    let focused = true;
    const goBack = vi.fn();
    const close = closeOnce({ isFocused: () => focused, goBack });
    focused = false;
    // a sign-in that ended with another screen over the preview
    close();
    expect(goBack).not.toHaveBeenCalled();
    focused = true;
    close();
    close();
    expect(goBack).toHaveBeenCalledOnce();
  });
});
