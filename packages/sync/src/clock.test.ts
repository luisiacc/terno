import { parseHlc } from "@terno/cloud-protocol";
import { describe, expect, it } from "vitest";
import { compareHlc, HlcClock, serverOffset } from "./clock";

const ID = "inst_abcdef12";

describe("plan 320 §5.2: the hybrid clock", () => {
  it("moves forward with the corrected wall time, and by its counter within a millisecond", () => {
    let t = 1_000;
    const clock = new HlcClock(ID, null, () => t);
    const a = clock.now();
    const b = clock.now();
    expect(parseHlc(a)).toEqual({ wall: 1_000, counter: 0, installId: ID });
    expect(parseHlc(b)).toEqual({ wall: 1_000, counter: 1, installId: ID });
    // the device's clock went back: the HLC doesn't
    t = 500;
    expect(compareHlc(clock.now(), b)).toBe(1);
    // the offset learned from the server's time
    expect(parseHlc(clock.now(10_000))!.wall).toBe(10_500);
    expect(serverOffset(2_000, 900, 1_100)).toBe(1_000);
    // an odd round trip still gives whole milliseconds: the protocol's times are integers
    expect(Number.isInteger(serverOffset(2_000, 900, 1_101))).toBe(true);
    expect(Number.isInteger(serverOffset(2_000, 901, 1_100))).toBe(true);
  });

  it("advances past a record it applied, ignores one older, and survives a restart from its persisted clock", () => {
    const clock = new HlcClock(ID, null, () => 1_000);
    clock.observe("000000000005000:000007:inst_other123");
    clock.observe("000000000004000:000009:inst_other123");
    clock.observe("not a clock");
    expect(parseHlc(clock.now())).toEqual({ wall: 5_000, counter: 8, installId: ID });
    const again = new HlcClock(ID, clock.last, () => 1_000);
    expect(compareHlc(again.now(), clock.last)).toBe(1);
  });

  it("restamps refused records at the server's time in their order, and the clock follows", () => {
    const clock = new HlcClock(ID, null, () => 99_000_000);
    const refused = [clock.now(), clock.now(), clock.now()];
    const out = clock.restampAt(1_000, [refused[2]!, refused[0]!, refused[1]!]);
    expect(out.map((h) => parseHlc(h))).toEqual([
      { wall: 1_000, counter: 2, installId: ID },
      { wall: 1_000, counter: 0, installId: ID },
      { wall: 1_000, counter: 1, installId: ID },
    ]);
    expect(clock.last).toBe(out[0]);
    expect(clock.restampAt(5, [])).toEqual([]);
    expect(clock.last).toBe(out[0]);
  });

  it("rolls into the next millisecond when the counter is full", () => {
    const clock = new HlcClock(ID, "000000000001000:999999:inst_abcdef12", () => 0);
    expect(parseHlc(clock.now())).toEqual({ wall: 1_001, counter: 0, installId: ID });
  });
});
