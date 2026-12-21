import { describe, expect, it } from "vitest";
import { neighbor, type EventSpot } from "./event-keys";

const day = (n: number) => new Date(2026, 9, 18 + n).getTime();
const spot = (d: number, top: number, left = d * 100, height = 40): EventSpot => ({ day: day(d), top, left, height });

describe("the arrows on an event", () => {
  const week = [spot(0, 100), spot(0, 300), spot(2, 80), spot(2, 290), spot(2, 290, 250)];
  it("go to the nearest day with events, at the nearest time", () => {
    expect(neighbor(week, 0, "ArrowRight")).toBe(2);
    expect(neighbor(week, 1, "ArrowRight")).toBe(3);
    expect(neighbor(week, 2, "ArrowLeft")).toBe(0);
  });
  it("reach an event beside it on the same day first", () => {
    expect(neighbor(week, 3, "ArrowRight")).toBe(4);
    expect(neighbor(week, 4, "ArrowLeft")).toBe(3);
  });
  it("go one at a time across events side by side", () => {
    const three = [spot(0, 100, 0), spot(0, 100, 30), spot(0, 100, 60)];
    expect(neighbor(three, 2, "ArrowLeft")).toBe(1);
    expect(neighbor(three, 0, "ArrowRight")).toBe(1);
  });
  it("stay where nothing is that way", () => {
    expect(neighbor(week, 0, "ArrowLeft")).toBe(-1);
    expect(neighbor(week, 4, "ArrowRight")).toBe(-1);
  });
  it("up and down follow a day, then its weekday in Month", () => {
    const month = [spot(1, 100), spot(1, 120), spot(3, 210), spot(8, 200), spot(8, 220)];
    expect(neighbor(month, 0, "ArrowDown")).toBe(1);
    expect(neighbor(month, 1, "ArrowDown")).toBe(3);
    expect(neighbor(month, 3, "ArrowUp")).toBe(1);
  });
});
