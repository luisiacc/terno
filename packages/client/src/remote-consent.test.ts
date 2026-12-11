import { describe, expect, it } from "vitest";
import { remoteAllowed, spamConversation } from "./remote-consent";

describe("remote consent", () => {
  it("never loads on its own in spam, a click still does", () => {
    expect(remoteAllowed(1, { remoteImages: "always" }, new Set())).toBe(true);
    expect(remoteAllowed(1, { remoteImages: "always", spam: true }, new Set())).toBe(false);
    expect(remoteAllowed(1, { remoteImages: "always", spam: true }, new Set([1]))).toBe(true);
  });

  it("a conversation with one message in Spam is spam for all of it", () => {
    expect(spamConversation({ inSpam: false })).toBe(false);
    expect(spamConversation({ inSpam: false, hasSpam: true })).toBe(true);
    expect(spamConversation({ inSpam: true })).toBe(true);
  });
});
