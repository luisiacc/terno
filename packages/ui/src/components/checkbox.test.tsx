// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Checkbox } from "./checkbox";

describe("Checkbox", () => {
  it("uses data-disabled variants instead of native :disabled on Base UI's non-button span root", () => {
    for (const target of [undefined, true, "quiet", "round"] as const) {
      const html = renderToStaticMarkup(<Checkbox target={target} disabled aria-label="Pick" />);
      const classes = [...html.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1]!.split(/\s+/));
      // Base UI renders a <span role="checkbox" data-disabled="">, which never matches CSS :disabled
      expect(html).toContain('role="checkbox"');
      expect(html).toContain("data-disabled");
      expect(classes.some((c) => c.startsWith("disabled:") || c.startsWith("group-disabled/checkbox:") || c.startsWith("hover:not-disabled:"))).toBe(false);
      expect(classes).toContain("data-disabled:cursor-not-allowed");
      expect(classes.some((c) => c === "data-disabled:opacity-50" || c === "group-data-disabled/checkbox:opacity-50")).toBe(true);
    }
    const quiet = renderToStaticMarkup(<Checkbox target="quiet" disabled aria-label="Pick" />);
    expect(quiet).toContain("hover:not-data-disabled:bg-row-hover");
  });
});
