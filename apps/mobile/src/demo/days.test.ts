import { afterEach, describe, expect, it } from "vitest";
import { CORPUS_TAKEN } from "./corpus-format";
import { daysFromCorpus, londonDay, londonOffset, moveMs } from "./days";

const zone = process.env.TZ;
afterEach(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

const intlOffset = (ms: number) => {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", timeZoneName: "shortOffset" }).formatToParts(ms);
  return parts.find((p) => p.type === "timeZoneName")!.value === "GMT+1" ? 3_600_000 : 0;
};

describe("plan 376 §5: the demo's days", () => {
  it("London's offset by the rule matches Intl's, every half hour around both changes for three years", () => {
    for (const year of [2026, 2027, 2028]) {
      for (const month of [2, 9]) {
        const start = Date.UTC(year, month, 20);
        for (let ms = start; ms < start + 14 * 86_400_000; ms += 1_800_000) expect([ms, londonOffset(ms)]).toEqual([ms, intlOffset(ms)]);
      }
    }
  });

  it("the corpus's morning is Friday 23 October 2026 in London", () => {
    expect(londonDay(CORPUS_TAKEN)).toBe("2026-10-23");
  });

  for (const tz of ["Europe/London", "America/Chicago", "Asia/Tokyo", "Pacific/Auckland"]) {
    it(`in ${tz}, a London moment keeps its wall clock on the device's day`, () => {
      process.env.TZ = tz;
      // 10:30 on a phone, 3 March 2027 (across the UK's change and, for some zones, their own)
      const now = new Date(2027, 2, 3, 10, 30).getTime();
      const days = daysFromCorpus(CORPUS_TAKEN, now);
      const moved = new Date(moveMs(CORPUS_TAKEN, days));
      expect([moved.getFullYear(), moved.getMonth(), moved.getDate(), moved.getHours(), moved.getMinutes()]).toEqual([2027, 2, 3, 8, 40]);
      // a London noon two days before the corpus's morning, at noon two days before the phone's day
      const noon = new Date(moveMs(Date.UTC(2026, 9, 21, 11), days));
      expect([noon.getDate(), noon.getHours()]).toEqual([1, 12]);
    });
  }
});
