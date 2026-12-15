/**
 * Plan 465: when the December card shows, and what its Try and Undo leave behind (the palette as it was set, never over
 * a newer choice, and no Undo for a save that failed). Runs in Node; the switch's motion is lib/celebrate's own test.
 */
import type { AppSettings } from "@terno/core/rpc";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const stored = new Map<string, string>();
  const g = globalThis as Record<string, unknown>;
  g.window = globalThis;
  g.addEventListener = () => {};
  g.document = { addEventListener() {}, visibilityState: "visible", activeElement: null, body: {} };
  g.localStorage = { setItem: (k: string, v: string) => void stored.set(k, v), getItem: (k: string) => stored.get(k) ?? null };
  return { stored, saves: [] as { patch: Record<string, unknown>; resolve(v: AppSettings | null): void }[], snacks: [] as { message: string; undo: { run: () => unknown } }[], withdrawn: [] as string[] };
});

vi.mock("~/lib/appearance", async () => {
  const { create } = await import("zustand");
  const { getApp, setApp } = await import("~/state/app");
  return {
    useAppearance: create(() => ({ mode: "light", themeKey: "" })),
    // optimistic, as the real one: painted at once, the answer given by the test
    updateAppearance: (patch: Record<string, unknown>) => {
      setApp({ settings: { ...getApp().settings!, ...patch } as AppSettings });
      return new Promise<AppSettings | null>((resolve) => fake.saves.push({ patch, resolve }));
    },
  };
});
vi.mock("~/lib/celebrate", () => ({
  // motion off: the change at once
  firstSnowfall: (apply: () => void, _from: unknown, applied?: () => void) => {
    apply();
    applied?.();
    return Promise.resolve();
  },
  finishCelebration: () => {},
}));
vi.mock("~/lib/first-run", async () => ({ useSetup: (await import("zustand")).create(() => ({ open: false })) }));
vi.mock("~/lib/sidebar-footer", () => ({ focusFooter: () => {} }));
vi.mock("~/lib/snack", async () => {
  const useSnack = (await import("zustand")).create<{ current: { id: string } | null; undo: unknown }>(() => ({ current: null, undo: null }));
  return {
    useSnack,
    registerUndo: (run: () => unknown) => {
      const undo = { run };
      useSnack.setState({ undo });
      return undo;
    },
    snack: (message: string, o: { action: { undo: { run: () => unknown } } }) => {
      fake.snacks.push({ message, undo: o.action.undo });
      useSnack.setState({ current: { id: "christmas" } });
      return "christmas";
    },
    withdrawSnack: (id: string) => {
      fake.withdrawn.push(id);
      useSnack.setState({ current: null });
    },
  };
});

const { christmasOfferShown, closeChristmasOffer, tryChristmasTheme, useChristmasOffer, CHRISTMAS_OFFER_KEY } = await import("./christmas-offer");
const { getApp, setApp } = await import("~/state/app");

const DEC = new Date(2026, 11, 14, 12).getTime();
const base = { now: DEC, mode: "light" as const, lightTheme: "design", closedYear: null, setup: false, demo: false };
const settings = (lightTheme: string, design = "atelier") => ({ lightTheme, design }) as unknown as AppSettings;
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("christmasOfferShown", () => {
  it("in December, in a light window that isn't Christmas yet", () => {
    expect(christmasOfferShown(base)).toBe(true);
    // a built-in or the user's own palette: still offered
    expect(christmasOfferShown({ ...base, lightTheme: "apple-light" })).toBe(true);
    expect(christmasOfferShown({ ...base, lightTheme: "custom:mine" })).toBe(true);
  });
  it("not outside December (the last of November, the first of January)", () => {
    expect(christmasOfferShown({ ...base, now: new Date(2026, 10, 30, 23, 59).getTime() })).toBe(false);
    expect(christmasOfferShown({ ...base, now: new Date(2027, 0, 1, 0, 1).getTime() })).toBe(false);
    expect(christmasOfferShown({ ...base, now: new Date(2026, 11, 1, 0, 1).getTime() })).toBe(true);
  });
  it("not in a dark window, nor when a Christmas palette is already the light one", () => {
    expect(christmasOfferShown({ ...base, mode: "dark" })).toBe(false);
    expect(christmasOfferShown({ ...base, lightTheme: "first-snow-light" })).toBe(false);
    expect(christmasOfferShown({ ...base, lightTheme: "glass-bauble-light" })).toBe(false);
  });
  it("not again the year it was used or hidden; the next December, again", () => {
    expect(christmasOfferShown({ ...base, closedYear: 2026 })).toBe(false);
    expect(christmasOfferShown({ ...base, closedYear: 2025 })).toBe(true);
    expect(christmasOfferShown({ ...base, closedYear: 2026, now: new Date(2027, 11, 3).getTime() })).toBe(true);
  });
  it("not during setup, in the demo, or before the settings are read", () => {
    expect(christmasOfferShown({ ...base, setup: true })).toBe(false);
    expect(christmasOfferShown({ ...base, demo: true })).toBe(false);
    expect(christmasOfferShown({ ...base, lightTheme: undefined })).toBe(false);
  });
});

describe("closing it", () => {
  it("keeps the year on this device", () => {
    closeChristmasOffer(DEC);
    expect(fake.stored.get(CHRISTMAS_OFFER_KEY)).toBe("2026");
    expect(useChristmasOffer.getState().year).toBe(2026);
  });
});

describe("Try, and its Undo", () => {
  beforeEach(() => {
    fake.saves.length = 0;
    fake.snacks.length = 0;
    fake.withdrawn.length = 0;
    useChristmasOffer.setState({ year: null });
  });

  for (const previous of ["design", "apple-light", "custom:mine"]) {
    it(`puts back the light palette as it was set (${previous}), and closes the card for the year`, async () => {
      setApp({ settings: settings(previous) });
      const tried = tryChristmasTheme(null);
      expect(fake.saves.map((s) => s.patch)).toEqual([{ lightTheme: "first-snow-light" }]);
      expect(useChristmasOffer.getState().year).toBe(new Date().getFullYear());
      fake.saves[0]!.resolve(getApp().settings);
      await tried;
      expect(fake.snacks.map((s) => s.message)).toEqual(["First Snow is on"]);
      void fake.snacks[0]!.undo.run();
      expect(fake.saves.map((s) => s.patch)).toEqual([{ lightTheme: "first-snow-light" }, { lightTheme: previous }]);
      expect(getApp().settings?.lightTheme).toBe(previous);
    });
  }

  it("a failed save offers no Undo (updateAppearance said why)", async () => {
    setApp({ settings: settings("design") });
    const tried = tryChristmasTheme(null);
    fake.saves[0]!.resolve(null);
    await tried;
    expect(fake.snacks).toEqual([]);
  });

  it("another palette or style chosen meanwhile drops the offer: Undo never paints over it", async () => {
    for (const later of [settings("apple-light"), settings("first-snow-light", "lumen")]) {
      fake.saves.length = 0;
      fake.snacks.length = 0;
      fake.withdrawn.length = 0;
      setApp({ settings: settings("design") });
      const tried = tryChristmasTheme(null);
      fake.saves[0]!.resolve(getApp().settings);
      await tried;
      setApp({ settings: later });
      await tick();
      expect(fake.withdrawn).toEqual(["christmas"]);
      // z, had it still held it, does nothing
      void fake.snacks[0]!.undo.run();
      expect(fake.saves).toHaveLength(1);
      expect(getApp().settings).toEqual(later);
    }
  });
});
