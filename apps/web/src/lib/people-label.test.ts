import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterEach, describe, expect, it } from "vitest";
import { ago } from "./ago";
import { firstNames, whoLabel } from "./people-label";

afterEach(() => setLocale("en", en));

const ana = { name: "Ana Ruiz", email: "ana@example.com" };
const ben = { name: "Ben Ito", email: "ben@example.com" };
const cy = { name: "", email: "cy@example.com" };

describe("plan 433: who a line names (plan 353's rule)", () => {
  it("first names; the whole name where two share one; an address when there's no name", () => {
    expect(firstNames([ana, ben, cy])).toEqual(["Ana", "Ben", "cy@example.com"]);
    expect(firstNames([ana, { name: "Ana Gómez", email: "ag@example.com" }])).toEqual(["Ana Ruiz", "Ana Gómez"]);
  });
  it("one, two, then the others counted, in the app's language", () => {
    expect(whoLabel([ana])).toBe("Ana");
    expect(whoLabel([ana, ben])).toBe("Ana and Ben");
    expect(whoLabel([ana, ben, cy])).toBe("Ana and 2 others");
    setLocale("es", es);
    expect(whoLabel([ana, ben])).toBe("Ana y Ben");
    expect(whoLabel([ana, ben, cy])).toBe("Ana y 2 más");
  });
});

describe("ago", () => {
  const now = Date.UTC(2026, 11, 12, 12);
  it("just now under a minute (and for a time ahead), then minutes, hours, days", () => {
    expect(ago(now - 20_000, now)).toBe("just now");
    expect(ago(now + 90_000, now)).toBe("just now");
    expect(ago(now - 3 * 60_000, now)).toBe("3 minutes ago");
    expect(ago(now - 2 * 3_600_000, now)).toBe("2 hours ago");
    expect(ago(now - 26 * 3_600_000, now)).toBe("yesterday");
    setLocale("es", es);
    expect(ago(now - 3 * 60_000, now)).toBe("hace 3 minutos");
    expect(ago(now - 10_000, now)).toBe("hace un momento");
  });
});
