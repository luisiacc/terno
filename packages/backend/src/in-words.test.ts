import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fieldsOf, inWords, wordsOf, type WallFields } from "./in-words";
import { checkInWords, INWORDS_ZONES, inWordsInstants, inWordsLines, wallFieldsIn } from "./in-words-vectors";

const OPTIONS = { weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" } as const;

describe("inWords (plan 320 §0, plan 384 §3)", () => {
  it("writes what Node's ICU (CLDR 48) writes for en-GB and es: 480 instants in four zones, across DST, midnights, noons, every weekday and month", () => {
    const instants = inWordsInstants();
    expect(instants).toHaveLength(120);
    let n = 0;
    for (const zone of INWORDS_ZONES)
      for (const ms of instants)
        for (const [language, tag] of [["en", "en-GB"], ["es", "es"]] as const) {
          n++;
          expect(wordsOf(wallFieldsIn(ms, zone), language), `${zone} ${new Date(ms).toISOString()} ${language}`).toBe(new Intl.DateTimeFormat(tag, { ...OPTIONS, timeZone: zone }).format(ms));
        }
    expect(n).toBe(960);
  });

  it("keeps Node's words in __vectors__/in-words.txt, which the phone checks itself against (terno://dev/vectors)", async () => {
    const icu = (ms: number, zone: string, language: "en" | "es") => new Intl.DateTimeFormat(language === "es" ? "es" : "en-GB", { ...OPTIONS, timeZone: zone }).format(ms);
    await expect(`${inWordsLines(icu).join("\n")}\n`).toMatchFileSnapshot("__vectors__/in-words.txt");
    const expected = readFileSync(new URL("./__vectors__/in-words.txt", import.meta.url), "utf8");
    expect(checkInWords(expected, (ms, zone, language) => wordsOf(wallFieldsIn(ms, zone), language))).toEqual([]);
    // and it does notice a difference
    expect(checkInWords(expected, (ms, zone, language) => wordsOf(wallFieldsIn(ms, zone), language).replace(" at ", ", "))).toHaveLength(5);
  });

  it("reads the host's zone through the date's own fields, as Intl did", () => {
    const ms = Date.UTC(2026, 10, 5, 14, 30);
    expect(inWords(ms, "en")).toBe(new Intl.DateTimeFormat("en-GB", OPTIONS).format(ms));
    expect(inWords(ms, "es")).toBe(new Intl.DateTimeFormat("es", OPTIONS).format(ms));
    // any other language is British English, as before
    expect(inWords(ms, "de")).toBe(inWords(ms, "en"));
  });

  it("refuses an instant that isn't one, as Intl's format did", () => {
    expect(() => inWords(Number.NaN, "en")).toThrow(RangeError);
    expect(() => fieldsOf(8.64e15 + 1)).toThrow(RangeError);
  });

  it("pads the hour and minute, never the day", () => {
    const f: WallFields = { weekday: 1, day: 2, month: 0, year: 2027, hour: 0, minute: 5 };
    expect(wordsOf(f, "en")).toBe("Monday, 2 January 2027 at 00:05");
    expect(wordsOf(f, "es")).toBe("lunes, 2 de enero de 2027, 00:05");
  });
});
