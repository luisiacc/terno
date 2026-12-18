import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it } from "vitest";
import { choosePill, inboxPills, pillsAt, settlePills, type InboxPill } from "./inbox-pills";

describe("plan 419 §2: the Inbox's pills", () => {
  beforeAll(() => setLocale("en", en));

  it("Inbox, Newsletters, Promotions where an account separates it, All; each with its unread", () => {
    const parts = { main: 3, newsletters: 6, promotions: 9, all: 18 };
    expect(inboxPills(parts, true).map((p) => [p.key, p.label, p.count])).toEqual([["main", "Inbox", 3], ["newsletters", "Newsletters", 6], ["promotions", "Promotions", 9], ["all", "All", 18]]);
    expect(inboxPills(parts, false).map((p) => p.key)).toEqual(["main", "newsletters", "all"]);
  });

  it("no numbers while the counts are coming", () => {
    expect(inboxPills(null, true).every((p) => p.count === 0)).toBe(true);
  });
});

describe("the pill chosen, as drawn (Astra's review of plan 419, 6, 7)", () => {
  const every: InboxPill[] = ["main", "newsletters", "promotions", "all"];
  const noPromotions: InboxPill[] = ["main", "newsletters", "all"];

  it("the chosen pill is always mounted: Promotions gone after a new scope gives way to a mounted Inbox", () => {
    let s = choosePill(pillsAt("a", 0), "promotions");
    s = settlePills(s, "b", 0, every);
    expect(s).toMatchObject({ key: "b", pill: "promotions", shown: ["promotions"] });
    s = choosePill(choosePill(s, "all"), "promotions");
    s = settlePills(s, "b", 0, noPromotions);
    expect(s.pill).toBe("main");
    expect(s.shown).toContain("main");
    expect(s.shown).not.toContain("promotions");
    // Promotions back: the choice it lost doesn't come back by itself
    expect(settlePills(s, "b", 0, every).pill).toBe("main");
  });

  it("an explicit Inbox open selects Inbox, keeping the visited lists only in the same scope", () => {
    const s = settlePills(choosePill(pillsAt("a", 0), "newsletters"), "a", 0, every);
    expect(s.pill).toBe("newsletters");
    const back = settlePills(s, "a", 1, every);
    expect(back).toEqual({ ...pillsAt("a", 1), shown: ["main", "newsletters"] });
    expect(settlePills(back, "a", 1, every)).toBe(back);
    expect(settlePills(s, "b", 1, every)).toEqual(pillsAt("b", 1));
  });

  it("nothing changed: the same state, so the screen doesn't set it again", () => {
    const s = choosePill(pillsAt("a", 0), "all");
    expect(settlePills(s, "a", 0, every)).toBe(s);
  });
});
