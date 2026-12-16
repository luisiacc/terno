import { instantsAt, zoneClock } from "@terno/core";
import { describe, expect, it } from "vitest";
import { zoneTimeline } from "./zone-time";

const ms = (iso: string) => Date.parse(iso);

describe("a zone's timeline", () => {
  it("finds New York's 2024 transitions to the second", () => {
    expect(zoneTimeline("America/New_York")!.transitions(ms("2024-01-01T00:00:00Z"), ms("2025-01-01T00:00:00Z"))).toEqual([
      { atMs: ms("2024-03-10T07:00:00Z"), from: -5 * 3_600_000, to: -4 * 3_600_000 },
      { atMs: ms("2024-11-03T06:00:00Z"), from: -4 * 3_600_000, to: -5 * 3_600_000 },
    ]);
    expect(zoneTimeline("Asia/Tokyo")!.transitions(ms("2020-01-01T00:00:00Z"), ms("2030-01-01T00:00:00Z"))).toEqual([]);
  });

  it("agrees with core's zone clock for every hour of a year, in zones with odd offsets and southern summers", () => {
    for (const zone of ["America/New_York", "Europe/Madrid", "Australia/Lord_Howe", "Asia/Kathmandu", "America/St_Johns", "Pacific/Chatham", "America/Santiago"]) {
      const tl = zoneTimeline(zone)!;
      const clock = zoneClock(zone);
      for (let t = ms("2024-01-01T00:00:00Z"); t < ms("2025-01-01T00:00:00Z"); t += 3_600_000) expect(tl.wallAt(t), `${zone} ${t}`).toBe(clock(t));
    }
  });

  it("wall → instant takes the first of a fold and moves a gap forward, as core's instantsAt does", () => {
    const tl = zoneTimeline("Europe/Madrid")!;
    const clock = zoneClock("Europe/Madrid");
    for (let wall = Date.UTC(2024, 2, 30); wall < Date.UTC(2024, 10, 1); wall += 15 * 60_000) {
      const exact = instantsAt(wall, clock);
      expect(tl.instantOf(wall)).toBe(exact[0] ?? wall - 3_600_000);
    }
  });

  it("refuses zones the runtime doesn't know, and abbreviations", () => {
    expect(zoneTimeline("Mars/Olympus")).toBeNull();
    expect(zoneTimeline("EST")).toBeNull();
    expect(zoneTimeline("UTC")!.offsetAt(0)).toBe(0);
  });
});
