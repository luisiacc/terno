import { describe, expect, it, vi } from "vitest";
import { connectionAnnouncer } from "./connection-announce";

describe("plan 381 §7 (Astra's review, 15): the offline line to VoiceOver", () => {
  it("says each state once while it's in front, nothing for the same state on another screen, and again after it cleared", () => {
    const say = vi.fn();
    const announce = connectionAnnouncer(say);
    announce("Offline", true);
    announce("Offline", true);
    // the countdown beside it changes; the state doesn't
    announce("Offline", true);
    announce("Reconnecting…", true);
    // behind (another screen, the app away): said once it's in front
    announce("Offline", false);
    announce("Offline", true);
    announce(null, true);
    announce("Offline", true);
    expect(say.mock.calls.map(([text]) => text)).toEqual(["Offline", "Reconnecting…", "Offline", "Offline"]);
  });
});
