import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterAll, describe, expect, it } from "vitest";
import { weekdayNarrow } from "./format";

/** Plan 475 stage 5: the phone's week strip names each day by its letter, in the app's language. */
describe("weekdayNarrow", () => {
  afterAll(() => setLocale("en", en));
  it("a day's letter, in the app's language", () => {
    const wednesday = new Date(2027, 2, 3).getTime();
    setLocale("en", en);
    expect(weekdayNarrow(wednesday)).toBe("W");
    setLocale("es", es);
    expect(weekdayNarrow(wednesday)).toBe("X");
  });
});

