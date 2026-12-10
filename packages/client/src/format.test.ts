import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterEach, describe, expect, it } from "vitest";
import { calendarDay, dayDate, formatBytes, fullDate, initials, listDate, messageDate, messageTime, viewLabel } from "./format";

afterEach(() => setLocale("en", en));

// local times, so the tests hold in any time zone
const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const NOW = at(2025, 10, 22, 9, 34);

describe("listDate", () => {
  it("English: time today, Yesterday, Oct 22 this year, Oct 22, 2024 before", () => {
    expect(listDate(at(2025, 10, 22, 0, 0), NOW)).toBe("12:00 AM");
    expect(listDate(at(2025, 10, 22, 9, 34), NOW)).toBe("9:34 AM");
    expect(listDate(at(2025, 10, 21, 23, 59), NOW)).toBe("Yesterday");
    expect(listDate(at(2025, 10, 21, 0, 0), NOW)).toBe("Yesterday");
    expect(listDate(at(2025, 10, 20, 23, 59), NOW)).toBe("Oct 20");
    expect(listDate(at(2025, 1, 1), NOW)).toBe("Jan 1");
    expect(listDate(at(2024, 12, 31, 23, 59), NOW)).toBe("Dec 31, 2024");
  });

  it("English: Yesterday across midnight of January 1st and across a DST change", () => {
    expect(listDate(at(2024, 12, 31, 22), at(2025, 1, 1, 1))).toBe("Yesterday");
    // the US and EU DST changes (whichever applies here, the day before is a calendar day)
    expect(listDate(at(2025, 3, 8, 12), at(2025, 3, 9, 12))).toBe("Yesterday");
    expect(listDate(at(2025, 3, 29, 23), at(2025, 3, 30, 4))).toBe("Yesterday");
    expect(listDate(at(2025, 11, 1, 1), at(2025, 11, 2, 23))).toBe("Yesterday");
  });

  it("Spanish keeps its formats: 09:34, 22 oct, 22 oct 2024, no Ayer", () => {
    setLocale("es", es);
    expect(listDate(at(2025, 10, 22, 9, 34), NOW)).toBe("09:34");
    expect(listDate(at(2025, 10, 21, 23, 59), NOW)).toBe("21 oct");
    expect(listDate(at(2025, 9, 3), NOW)).toBe("3 sept");
    expect(listDate(at(2024, 12, 31), NOW)).toBe("31 dic 2024");
  });

  it("full dates per locale", () => {
    expect(fullDate(NOW)).toBe("Wed, Oct 22, 2025, 9:34 AM");
    setLocale("es", es);
    expect(fullDate(NOW)).toBe("mié, 22 oct 2025, 09:34");
  });
});

describe("labels and sizes", () => {
  it("mailbox names in the active language", () => {
    expect(viewLabel("inbox")).toBe("Inbox");
    expect(viewLabel("other")).toBe("other");
    setLocale("es", es);
    expect(viewLabel("inbox")).toBe("Entrada");
  });

  it("sizes with the locale's digits", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536 * 1024)).toBe("1.5 MB");
    setLocale("es", es);
    expect(formatBytes(1536 * 1024)).toBe("1.5 MB");
  });

  it("a message's date tells the same day's messages apart: the time, on any earlier day too", () => {
    const now = new Date(2026, 9, 22, 18, 0).getTime();
    expect(messageDate(new Date(2026, 9, 22, 9, 27).getTime(), now)).toBe(listDate(new Date(2026, 9, 22, 9, 27).getTime(), now));
    const a = messageDate(new Date(2026, 9, 12, 9, 27).getTime(), now);
    const b = messageDate(new Date(2026, 9, 12, 15, 41).getTime(), now);
    expect(a).toContain(listDate(new Date(2026, 9, 12, 9, 27).getTime(), now));
    expect(a).not.toBe(b);
  });

  it("a tight row gives up the time first: the day and the rest make the whole", () => {
    const now = new Date(2026, 9, 22, 18, 0).getTime();
    const earlier = new Date(2026, 9, 12, 9, 27).getTime();
    expect(listDate(earlier, now) + messageTime(earlier, now)).toBe(messageDate(earlier, now));
    expect(messageTime(earlier, now)).not.toBe("");
    // today, the day is the time: nothing more to say
    expect(messageTime(new Date(2026, 9, 22, 9, 27).getTime(), now)).toBe("");
  });
});

describe("initials (plan 281)", () => {
  it("a company in parentheses is not part of the name", () => {
    expect(initials("Ana Muñoz (Orbita Labs)")).toBe("AM");
    expect(initials("Tomás Smith (Banco Andino)")).toBe("TS");
    expect(initials("(Acme)")).toBe("A");
    expect(initials("Liam Taylor")).toBe("LT");
  });
});

describe("calendarDay and dayDate across midnight and year boundaries (plan 360)", () => {
  it("handles day transitions when `now` moves across midnight", () => {
    const day1 = at(2025, 12, 31, 23, 59);
    const day2 = at(2026, 1, 1, 0, 1);
    expect(calendarDay(at(2025, 12, 31, 10, 0), day1)).toEqual({ day: "today" });
    expect(calendarDay(at(2025, 12, 31, 10, 0), day2)).toEqual({ day: "yesterday" });
    expect(dayDate(at(2025, 12, 31, 10, 0), day1)).toBe("Dec 31");
    expect(dayDate(at(2025, 12, 31, 10, 0), day2)).toBe("Dec 31, 2025");
  });

  it("invalidates cached day boundaries when the system timezone changes at the same epoch (Codex code review #5)", () => {
    const prevTz = process.env.TZ;
    // 2025-10-22T02:00Z is Oct 22 in UTC, Oct 21 19:00 in America/Los_Angeles;
    // 2025-10-21T22:00Z is Yesterday in UTC, Today in America/Los_Angeles
    const fixedNow = Date.UTC(2025, 9, 22, 2, 0);
    const sample = Date.UTC(2025, 9, 21, 22, 0);
    try {
      process.env.TZ = "UTC";
      expect(calendarDay(sample, fixedNow)).toEqual({ day: "yesterday" });
      process.env.TZ = "America/Los_Angeles";
      expect(calendarDay(sample, fixedNow)).toEqual({ day: "today" });
    } finally {
      if (prevTz === undefined) delete process.env.TZ;
      else process.env.TZ = prevTz;
    }
  });
});
