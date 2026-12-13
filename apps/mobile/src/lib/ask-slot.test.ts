import { describe, expect, it } from "vitest";
import { askSlot } from "./ask-slot";

describe("plan 431: the Ask tab's place apart", () => {
  it("is the search tab's round button on iOS 26.1, its field left alone", () => {
    expect(askSlot("ios", "26.1")).toEqual({ role: "search", disableAutomaticSearchActivation: true });
    expect(askSlot("ios", "26.4.1")).toEqual({ role: "search", disableAutomaticSearchActivation: true });
  });
  it("is a prominent tab from iOS 27, where a search tab left alone loses its place", () => {
    expect(askSlot("ios", "27.0")).toEqual({ prominent: true });
    expect(askSlot("ios", "28")).toEqual({ prominent: true });
  });
  it("is a tab like the others before 26.1 (iOS's Search item would name it Search) and on Android", () => {
    expect(askSlot("ios", "26.0")).toEqual({});
    expect(askSlot("ios", "18.6")).toEqual({});
    expect(askSlot("android", 35)).toEqual({});
  });
});
