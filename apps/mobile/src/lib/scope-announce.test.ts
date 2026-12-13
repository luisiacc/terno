import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ AccessibilityInfo: { announceForAccessibilityWithOptions() {} } }));
const { scopeAnnouncer } = await import("./scope-announce");

describe("the Inbox's new scope, spoken once a pick has taken (plan 429, Astra's code review)", () => {
  it("says the settled scope in the title's words, once, after a pick that changed it", () => {
    const a = scopeAnnouncer();
    a.picked("all");
    expect(a.settled("acme", "Inbox, Acme Studio")).toBe("Inbox, Acme Studio");
    // once: a later render with the same scope says nothing
    expect(a.settled("acme", "Inbox, Acme Studio")).toBeNull();
  });

  it("says nothing for a pick that left the scope as it was: the row already chosen, or a choice resolving to it", () => {
    const a = scopeAnnouncer();
    a.picked("acme");
    expect(a.settled("acme", "Inbox, Acme Studio")).toBeNull();
    // and it isn't left armed for a later change that didn't come from the menu (a notification opening an account)
    expect(a.settled("personal", "Inbox, Personal")).toBeNull();
  });

  it("says nothing without a pick", () => {
    expect(scopeAnnouncer().settled("acme", "Inbox, Acme Studio")).toBeNull();
  });
});
