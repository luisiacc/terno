import { CALENDAR_COLORS } from "@terno/client/calendar/colors";
import { contrast } from "@terno/core/color";
import { expect, it, vi } from "vitest";
import { falloff, FLAT_BAR_FADE } from "./light-falloff";

vi.mock("react-native", () => ({ Platform: { OS: "ios" }, useColorScheme: () => "light" }));
const { fields, onField, calendarMark, palettes, PRO_LIGHTS } = await import("./theme");

it("plan 428: a search's mark holds the ink at AA, and the row's own tones stay apart from it, in both modes", () => {
  for (const p of Object.values(palettes)) {
    expect(contrast(p.ink, p.mark)).toBeGreaterThanOrEqual(4.5);
    // the tint itself stands apart from the page it sits on (Codex code review, 6)
    expect(contrast(p.mark, p.bg)).toBeGreaterThanOrEqual(1.25);
  }
});

it("plan 454: a card holds the row's every tone at AA, pressed too, stands off its canvas, and a mark stands off it", () => {
  for (const p of Object.values(palettes)) {
    for (const ink of [p.ink, p.inkRead, p.byline, p.snippet, p.ink2]) {
      expect(contrast(ink, p.card)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(ink, p.fill)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(p.unread, p.card)).toBeGreaterThanOrEqual(3);
    expect(contrast(p.card, p.canvas)).toBeGreaterThanOrEqual(1.1);
    expect(contrast(p.mark, p.card)).toBeGreaterThanOrEqual(1.25);
    // the pills on the canvas: their words on the card's color and on the chosen tint
    expect(contrast(p.ink2, p.card)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(p.accent, p.pill)).toBeGreaterThanOrEqual(4.5);
  }
});

it("plan 455: every swipe's fill, Star's among them, holds its white word at AA in both modes", () => {
  for (const p of Object.values(palettes)) for (const fill of Object.values(p.swipe)) expect(contrast("#ffffff", fill)).toBeGreaterThanOrEqual(4.5);
});

/** the status and navigation bars' height on an iPhone with a Dynamic Island: the rows under its glass are blurred away */
const GLASS_BAR = 116;

it.each([["iOS's glass bar", { w: 402, h: 874, from: GLASS_BAR, fade: 0 }], ["a flat bar (Android)", { w: 412, h: 760, from: 0, fade: FLAT_BAR_FADE }]])(
  "plan 530: the panel holds its rows' tones at AA over the field at its warmest, pressed too, and the page its lead, under %s",
  (_, { w, h, from, fade }) => {
    const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const over = (top: string, alpha: number, under: string) => "#" + rgb(top).map((c, i) => Math.round(c * alpha + rgb(under)[i]! * (1 - alpha)).toString(16).padStart(2, "0")).join("");
    const glaze = (top: string, under: string) => over(top.slice(0, 7), parseInt(top.slice(7), 16) / 255, under);
    for (const scheme of ["light", "dark"] as const) {
      const [p, f] = [palettes[scheme], fields[scheme]];
      // the field as drawn on a phone, every light at its full strength, sampled all over
      const lit = (x: number, y: number) => [...f.blue, ...f.warm].reduce((g, l) => over(l.color, l.strength * falloff(Math.hypot(x - l.x * w, y - l.y * h) / (l.r * h)), g), f.base);
      const at = (x: number, y: number) => over(f.base, Math.max(0, 1 - y / (fade || 1)) * (fade ? 1 : 0), lit(x, y));
      const spots = Array.from({ length: 21 * 41 }, (_, i) => ({ x: ((i % 21) / 20) * w, y: (Math.floor(i / 21) / 40) * h }));
      for (const { x, y } of spots) {
        const ground = at(x, y);
        // the title and the lead, on the field itself
        for (const ink of [p.ink, p.byline]) expect(contrast(ink, ground), `${scheme} ${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5);
        if (y < from) continue;
        const panel = glaze(f.panel, ground);
        // pressed: iOS's fill, Android's ripple
        for (const surface of [panel, glaze(f.pressed, panel)])
          for (const [name, ink] of Object.entries({ ink: p.ink, inkRead: p.inkRead, ink2: p.ink2, sentence: p.sentence, danger: p.danger })) expect(contrast(ink, surface), `${scheme} ${name} on ${surface} at ${Math.round(x)},${Math.round(y)}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  },
);

it.each(["blue", "ask"] as const)("plan 530: a page on the field holds its words at AA where they're drawn straight on the %s light, on its fills and pressed", (glow) => {
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const over = (top: string, alpha: number, under: string) => "#" + rgb(top).map((c, i) => Math.round(c * alpha + rgb(under)[i]! * (1 - alpha)).toString(16).padStart(2, "0")).join("");
  const glaze = (top: string, under: string) => over(top.slice(0, 7), parseInt(top.slice(7) || "ff", 16) / 255, under);
  for (const scheme of ["light", "dark"] as const) {
    const [p, f] = [onField[scheme], fields[scheme]];
    // the middle of each light, where it's strongest, and the plain ground
    for (const l of [null, ...f[glow]]) {
      const ground = l ? over(l.color, l.strength, f.base) : f.base;
      for (const surface of [ground, glaze(p.fill, ground)])
        for (const name of ["ink", "inkRead", "ink2", "byline", "snippet", "sentence", "danger", "accent"] as const) expect(contrast(p[name], surface), `${scheme} ${name} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      // what's opaque there: a card and what's under a finger keep the words at AA; a dark card has no lift, so it stands
      // off the light itself; a search's mark stands off both
      for (const surface of [p.card, p.pressed])
        for (const name of ["ink", "inkRead", "ink2", "byline", "snippet", "accent"] as const) expect(contrast(p[name], surface), `${scheme} ${name} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.pressed, p.card)).toBeGreaterThanOrEqual(1.1);
      if (!p.cardShadow) expect(contrast(p.card, ground), `${scheme} card on ${ground}`).toBeGreaterThanOrEqual(1.1);
      expect(contrast(p.ink, p.mark)).toBeGreaterThanOrEqual(4.5);
      for (const under of [ground, p.card]) expect(contrast(p.mark, under), `${scheme} mark on ${under}`).toBeGreaterThanOrEqual(1.25);
      // the chosen pill's word, and To sort's Add on its tint
      for (const surface of [p.pill, over(p.accent, 0x1f / 255, ground)]) expect(contrast(p.accent, surface), `${scheme} accent on ${surface}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.star, ground), `${scheme} star on ${ground}`).toBeGreaterThanOrEqual(3);
    }
  }
});

it("plan 530: on the field only what lets the light through differs from the plain palette, and a bar's ground is opaque", () => {
  for (const scheme of ["light", "dark"] as const) {
    const [plain, lit] = [palettes[scheme], onField[scheme]];
    expect(Object.keys(lit).filter((k) => lit[k as keyof typeof lit] !== plain[k as keyof typeof plain]).sort()).toEqual(expect.arrayContaining(["bg", "canvas", "field", "fill", "ground", "snippet"]));
    // what covers something, or floats over the page, is never see-through
    for (const p of [plain, lit]) for (const k of ["ground", "plate", "pressed", "card", "mark", "pill"] as const) expect(p[k]).toMatch(/^#[0-9a-f]{6}$/);
    expect([plain.field, plain.ground, lit.bg, lit.ground]).toEqual([null, plain.bg, "transparent", fields[scheme].base]);
  }
});

it("keeps the 24 calendar colors distinct in each phone palette", () => {
  for (const p of Object.values(palettes)) {
    expect(new Set(CALENDAR_COLORS.map((color) => calendarMark(p, color))).size).toBe(24);
  }
});

it("plan 584: Terno Pro's offer holds its words at AA over its light, wherever it's brightest, and on both plans' cards", () => {
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const over = (top: string, alpha: number, under: string) => "#" + rgb(top).map((c, i) => Math.round(c * alpha + rgb(under)[i]! * (1 - alpha)).toString(16).padStart(2, "0")).join("");
  const [p, f] = [onField.dark, fields.dark];
  for (const { w, h } of [{ w: 402, h: 874 }, { w: 375, h: 667 }])
    for (let i = 0; i < 21 * 41; i++) {
      const [x, y] = [((i % 21) / 20) * w, (Math.floor(i / 21) / 40) * h];
      const ground = PRO_LIGHTS.reduce((g, l) => over(l.color, l.strength * falloff(Math.hypot(x - l.x * w, y - l.y * h) / (l.r * h)), g), f.base);
      for (const name of ["ink", "inkRead", "byline", "ink2"] as const) expect(contrast(p[name], ground), `${name} on ${ground}`).toBeGreaterThanOrEqual(4.5);
      // anywhere: at a large text size the plans scroll over the light
      for (const card of [over(p.brand, 0x14 / 255, ground), over(f.panel.slice(0, 7), parseInt(f.panel.slice(7), 16) / 255, ground)])
        for (const name of ["ink", "ink2", "pop"] as const) expect(contrast(p[name], card), `${name} on card ${card}`).toBeGreaterThanOrEqual(4.5);
    }
});
