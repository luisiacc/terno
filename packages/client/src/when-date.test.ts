import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterEach, describe, expect, it } from "vitest";
import { boundaryDay, reminderAt, reminderWhen, whenDate, whenDay } from "./when";

afterEach(() => setLocale("en", en));

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const NOW = at(2026, 10, 22, 16, 0);

describe("whenDate (plan 162: a past moment in a sentence)", () => {
  it("weekday, day and time; the year only when it isn't this one", () => {
    expect(whenDate(at(2026, 10, 22, 16, 0), NOW)).toBe("Thu, Oct 22, 4:00 PM");
    expect(whenDate(at(2025, 7, 14, 9, 5), NOW)).toBe("Mon, Jul 14, 2025, 9:05 AM");
    expect(whenDay(at(2026, 10, 19), NOW)).toBe("Mon, Oct 19");
  });
  it("a boundary always carries its year (Ask's scope)", () => {
    expect(boundaryDay(at(2026, 4, 25))).toBe("Apr 25, 2026");
  });
  it("Spanish", () => {
    setLocale("es", es);
    expect(whenDay(at(2026, 10, 19), NOW)).toMatch(/lun.*19.*oct/);
  });
});

describe("reminderAt (plan 435, after the UI rating: a scheduled send's time, said one way as a row begins)", () => {
  it("the sentence's words, standing alone", () => {
    expect(reminderAt(at(2026, 10, 23, 8, 0), NOW)).toMatch(/^Tomorrow at 8:00\sAM$/);
    expect(reminderWhen(at(2026, 10, 23, 8, 0), NOW)).toMatch(/^tomorrow at 8:00\sAM$/);
    expect(reminderAt(at(2026, 10, 24, 9, 0), NOW)).toMatch(/^Sat at 9:00\sAM$/);
    expect(reminderAt(at(2026, 11, 17, 9, 0), NOW)).toMatch(/^On Nov 17 at 9:00\sAM$/);
  });
  it("Spanish", () => {
    setLocale("es", es);
    expect(reminderAt(at(2026, 10, 23, 8, 0), NOW)).toBe("Mañana a las 08:00");
  });
});
