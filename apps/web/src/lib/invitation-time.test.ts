/**
 * Plan 460: the card's when, in the reader's zone, with the event's own clock only when that keeps another time.
 */
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eventWhen as when } from "./invitation-time";

// Intl's thin and narrow spaces, as plain ones
const plain = (s: string) => s.replace(/[\u2009\u202f]/g, " ");
const eventWhen = (...a: Parameters<typeof when>) => {
  const r = when(...a);
  return r && { ...r, main: plain(r.main), other: r.other && plain(r.other) };
};

const NOW = Date.UTC(2026, 11, 14, 12);
let tz: string | undefined;
beforeEach(() => {
  tz = process.env.TZ;
  process.env.TZ = "America/New_York";
  setLocale("en", en);
});
afterEach(() => {
  if (tz === undefined) delete process.env.TZ;
  else process.env.TZ = tz;
});

// 15:00Z on Dec 16 is 10:00 in New York and 16:00 in Madrid
const at = (h: number, zone: string | null, offsetH: number, label: string | null = null) => ({ kind: "instant" as const, ms: Date.UTC(2026, 11, 16, h), wall: Date.UTC(2026, 11, 16, h + offsetH), zone, label });

describe("eventWhen", () => {
  it("says the reader's time alone when the event keeps the same clock", () => {
    expect(eventWhen(at(15, "America/New_York", -5), at(16, "America/New_York", -5), NOW)).toEqual({ main: "Wed, Dec 16, 10:00 – 11:00 AM", allDay: false, other: null });
  });

  it("adds the event's own clock and zone when they differ (an IANA name, or the VTIMEZONE's name as written)", () => {
    const madrid = eventWhen(at(15, "Europe/Madrid", 1), at(16, "Europe/Madrid", 1), NOW);
    expect(madrid?.main).toBe("Wed, Dec 16, 10:00 – 11:00 AM");
    expect(madrid?.other).toMatch(/^4:00 – 5:00 PM \(Central European.*Time\)$/);
    expect(eventWhen(at(15, null, 1, "W. Europe Standard Time"), null, NOW)?.other).toBe("4:00 PM (W. Europe Standard Time)");
  });

  it("gives the event's own day when it isn't the reader's", () => {
    // 03:00Z Dec 16 is 22:00 Dec 15 in New York, 12:00 Dec 16 in Tokyo
    const tokyo = eventWhen({ kind: "instant", ms: Date.UTC(2026, 11, 16, 3), wall: Date.UTC(2026, 11, 16, 12), zone: "Asia/Tokyo", label: null }, null, NOW);
    expect(tokyo?.main).toBe("Tue, Dec 15, 10:00 PM");
    expect(tokyo?.other).toMatch(/^Wed, Dec 16, 12:00 PM \(.*Japan.*\)$/);
  });

  it("says an all-day event's days (DTEND exclusive), and the year only when it isn't this one", () => {
    expect(eventWhen({ kind: "date", date: "2026-12-18" }, { kind: "date", date: "2026-12-19" }, NOW)).toEqual({ main: "Fri, Dec 18", allDay: true, other: null });
    expect(eventWhen({ kind: "date", date: "2026-12-18" }, { kind: "date", date: "2026-12-21" }, NOW)?.main).toBe("Fri, Dec 18 – Sun, Dec 20");
    expect(eventWhen({ kind: "date", date: "2027-01-04" }, null, NOW)?.main).toBe("Mon, Jan 4, 2027");
  });

  it("keeps a floating time's clock wherever the reader is, and says an unknown zone as written", () => {
    expect(eventWhen({ kind: "floating", wall: Date.UTC(2026, 11, 16, 9) }, { kind: "floating", wall: Date.UTC(2026, 11, 16, 10) }, NOW)?.main).toBe("Wed, Dec 16, 9:00 – 10:00 AM");
    expect(eventWhen({ kind: "unresolved", wall: Date.UTC(2026, 11, 16, 9), label: "Custom Zone" }, null, NOW)?.main).toBe("Wed, Dec 16, 9:00 AM (Custom Zone)");
  });

  it("says nothing without a start", () => {
    expect(eventWhen(null, null, NOW)).toBeNull();
  });
});
