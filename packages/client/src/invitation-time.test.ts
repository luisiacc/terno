/**
 * Plans 464 and 467: the line's when, in the reader's zone, and whether the event's own clock differs; with Intl's
 * formatRange and without (Hermes, the phone).
 */
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eventWhen as when } from "./invitation-time";

// Intl's thin and narrow spaces, as plain ones
const plain = (s: string) => s.replace(/[\u2009\u202f]/g, " ");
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

describe.each([true, false])("eventWhen (formatRange: %s)", (ranges) => {
  const eventWhen = (start: Parameters<typeof when>[0], end: Parameters<typeof when>[1], now: number) => {
    const r = when(start, end, now, ranges);
    return r && { ...r, main: plain(r.main) };
  };

  it("says the reader's time, and that it's theirs only when the event keeps another clock", () => {
    // by hand, the start keeps its AM
    const ten = ranges ? "Wed, Dec 16, 10:00 – 11:00 AM" : "Wed, Dec 16, 10:00 AM – 11:00 AM";
    expect(eventWhen(at(15, "America/New_York", -5), at(16, "America/New_York", -5), NOW)).toEqual({ main: ten, allDay: false, elsewhere: false });
    expect(eventWhen(at(15, "Europe/Madrid", 1), at(16, "Europe/Madrid", 1), NOW)).toEqual({ main: ten, allDay: false, elsewhere: true });
    // a zone named as written (an Outlook VTIMEZONE), resolved by its rules
    expect(eventWhen(at(15, null, 1, "W. Europe Standard Time"), null, NOW)).toEqual({ main: "Wed, Dec 16, 10:00 AM", allDay: false, elsewhere: true });
  });

  it("gives the end's date too when the event runs into another day", () => {
    const late = eventWhen(at(23, "America/New_York", -5), { kind: "instant", ms: Date.UTC(2026, 11, 17, 7), wall: Date.UTC(2026, 11, 17, 2), zone: "America/New_York", label: null }, NOW);
    expect(late?.main).toMatch(/^Wed, Dec 16, 6:00 PM – Thu, Dec 17, 2:00 AM$/);
  });

  it("says an all-day event's days (DTEND exclusive), and the year only when it isn't this one", () => {
    expect(eventWhen({ kind: "date", date: "2026-12-18" }, { kind: "date", date: "2026-12-19" }, NOW)).toEqual({ main: "Fri, Dec 18", allDay: true, elsewhere: false });
    expect(eventWhen({ kind: "date", date: "2026-12-18" }, { kind: "date", date: "2026-12-21" }, NOW)?.main).toBe("Fri, Dec 18 – Sun, Dec 20");
    expect(eventWhen({ kind: "date", date: "2027-01-04" }, null, NOW)?.main).toBe("Mon, Jan 4, 2027");
  });

  it("keeps a floating time's clock wherever the reader is, and says an unknown zone as written", () => {
    expect(eventWhen({ kind: "floating", wall: Date.UTC(2026, 11, 16, 9) }, { kind: "floating", wall: Date.UTC(2026, 11, 16, 10) }, NOW)).toEqual({ main: ranges ? "Wed, Dec 16, 9:00 – 10:00 AM" : "Wed, Dec 16, 9:00 AM – 10:00 AM", allDay: false, elsewhere: false });
    expect(eventWhen({ kind: "unresolved", wall: Date.UTC(2026, 11, 16, 9), label: "Custom Zone" }, null, NOW)?.main).toBe("Wed, Dec 16, 9:00 AM (Custom Zone)");
  });

  it("keeps a floating time's own clock across midnight, by hand too (Codex's critique 9)", () => {
    expect(eventWhen({ kind: "floating", wall: Date.UTC(2026, 11, 16, 22) }, { kind: "floating", wall: Date.UTC(2026, 11, 17, 1) }, NOW)?.main).toMatch(/^Wed, Dec 16, 10:00 PM – Thu, Dec 17, 1:00 AM$/);
  });

  it("speaks the reader's language (Spanish, 24-hour)", () => {
    setLocale("es", es);
    const r = eventWhen(at(15, "America/New_York", -5), at(16, "America/New_York", -5), NOW);
    expect(r?.main).toMatch(/^mié, 16 dic,? 10:00\s?–\s?11:00$/);
  });

  it("says nothing without a start", () => {
    expect(eventWhen(null, null, NOW)).toBeNull();
  });
});
