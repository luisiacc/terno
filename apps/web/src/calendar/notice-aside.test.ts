import { describe, expect, it } from "vitest";
import { noticeAside } from "./notice-aside";

describe("a notice beside the event card (plan 531)", () => {
  const page = { left: 235, right: 1438 };
  const card = (left: number) => ({ left, right: left + 300 });
  it("stays in the middle when it clears the card", () => {
    expect(noticeAside(page, card(1114), 480)).toEqual({ left: 12, right: 12 });
    expect(noticeAside(page, card(247), 480)).toEqual({ left: 12, right: 12 });
  });
  it("goes to the roomier side of a card it would be under", () => {
    expect(noticeAside(page, card(951), 480)).toEqual({ left: 12, right: 1438 - 951 + 12 });
    expect(noticeAside(page, card(500), 480)).toEqual({ left: 500 + 300 - 235 + 12, right: 12 });
  });
  it("has no side in a narrow page", () => {
    expect(noticeAside({ left: 0, right: 800 }, card(250), 480)).toBeNull();
  });
});
