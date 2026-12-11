import { describe, expect, it } from "vitest";
import { typeScale, type TypeRole } from "./type-scale";

const ROLES: TypeRole[] = ["largeTitle", "title", "title3", "headline", "body", "callout", "subhead", "footnote", "caption"];

describe("the type scale (plan 397 §1, plan 384 §4)", () => {
  it("keeps iOS's text styles", () => {
    expect(typeScale("ios").body).toEqual({ fontSize: 17, lineHeight: 22, letterSpacing: -0.43 });
    expect(typeScale("ios").headline.fontWeight).toBe("600");
  });

  it("gives Android Material 3's roles: body large 16/24, title medium 16/24 at 500, no negative tracking, no semibold", () => {
    const m = typeScale("android");
    expect(m.body).toEqual({ fontSize: 16, lineHeight: 24, letterSpacing: 0.5 });
    expect(m.headline).toEqual({ fontSize: 16, lineHeight: 24, fontWeight: "500", letterSpacing: 0.15 });
    for (const role of ROLES) {
      expect(m[role].letterSpacing ?? 0, role).toBeGreaterThanOrEqual(0);
      expect(["400", "500", undefined], role).toContain(m[role].fontWeight);
    }
  });

  it("orders each scale from the largest role to the smallest, with room for every line", () => {
    for (const os of ["ios", "android"]) {
      const s = typeScale(os);
      const sizes = ROLES.map((r) => s[r].fontSize!);
      expect([...sizes].sort((a, b) => b - a), os).toEqual(sizes);
      for (const role of ROLES) expect(s[role].lineHeight!, `${os} ${role}`).toBeGreaterThan(s[role].fontSize!);
    }
  });
});
