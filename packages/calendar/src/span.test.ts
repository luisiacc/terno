import { describe, expect, it } from "vitest";
import { formatSpan } from "./span";

/** The phone's Hermes has no `formatRange`: a span is the two ends joined, or one when they read the same. */
describe("formatSpan", () => {
  const f = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
  const nine = new Date(2027, 2, 3, 9).getTime(), ten = new Date(2027, 2, 3, 10).getTime();
  it("uses the runtime's range where it has one", () => {
    expect(formatSpan(f, nine, ten)).toBe(f.formatRange(nine, ten));
  });
  it("without one, joins the two ends, or gives one when they read the same", () => {
    const hermes = { format: (d: number | Date) => f.format(d) };
    expect(formatSpan(hermes, nine, ten)).toBe("9:00 AM – 10:00 AM");
    expect(formatSpan(hermes, nine, nine)).toBe("9:00 AM");
  });
});
