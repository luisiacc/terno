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
  return { deferred: null as null | { apply: () => void; applied?: () => void; end: () => void }, stored, saves: [] as { patch: Record<string, unknown>; resolve(v: AppSettings | null): void }[], snacks: [] as { message: string; undo: { run: () => unknown } }[], withdrawn: [] as string[] };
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
  // motion off: the change at once; or, with `fake.deferred` set, held until the test plays it (the snow's lead)
  firstSnowfall: (apply: () => void, _from: unknown, applied?: () => void) => {
    if (fake.deferred) return new Promise<void>((end) => (fake.deferred = { apply, applied, end }));
    apply();
    applied?.();
    return Promise.resolve();
  },
  finishCelebration: () => {},
  celebrating: () => false,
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
    snack: (message: string, o?: { action: { undo: { run: () => unknown } } }) => {
      fake.snacks.push({ message, undo: o?.action.undo as { run: () => unknown } });
      useSnack.setState({ current: { id: "christmas" } });
      return "christmas";
    },
    withdrawSnack: (id: string) => {
      fake.withdrawn.push(id);
      useSnack.setState({ current: null });
    },
  };
});

const { christmasOfferShown, christmasOfferShownToday, closeChristmasOffer, showChristmasOfferForDev, tryChristmasTheme, useChristmasOffer, CHRISTMAS_OFFER_KEY } = await import("./christmas-offer");
const { useSnack, registerUndo } = await import("~/lib/snack");
const { getApp, setApp } = await import("~/state/app");

const DEC = new Date(2026, 11, 14, 12).getTime();
const base = { now: DEC, lightTheme: "design", closedYear: null, setup: false };
const settings = (lightTheme: string, design = "atelier", theme = "system") => ({ lightTheme, design, theme }) as unknown as AppSettings;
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
  it("not when a Christmas palette is already the light one (a dark window is offered it too: Try brings the light)", () => {
    expect(christmasOfferShown({ ...base, lightTheme: "first-snow-light" })).toBe(false);
    expect(christmasOfferShown({ ...base, lightTheme: "glass-bauble-light" })).toBe(false);
  });
  it("not again the year it was used or hidden; the next December, again", () => {
    expect(christmasOfferShown({ ...base, closedYear: 2026 })).toBe(false);
    expect(christmasOfferShown({ ...base, closedYear: 2025 })).toBe(true);
    expect(christmasOfferShown({ ...base, closedYear: 2026, now: new Date(2027, 11, 3).getTime() })).toBe(true);
  });
  it("not during setup, or before the settings are read (the demo is offered it, as anywhere)", () => {
    expect(christmasOfferShown({ ...base, setup: true })).toBe(false);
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

  for (const mode of ["dark", "system"]) {
    it(`in a dark window (set ${mode}) brings the light with it, and Undo puts the mode back as it was set`, async () => {
      const { useAppearance } = await import("~/lib/appearance");
      useAppearance.setState({ mode: "dark" });
      setApp({ settings: settings("apple-light", "atelier", mode) });
      const tried = tryChristmasTheme(null);
      expect(fake.saves.map((s) => s.patch)).toEqual([{ lightTheme: "first-snow-light", theme: "light" }]);
      fake.saves[0]!.resolve(getApp().settings);
      await tried;
      useAppearance.setState({ mode: "light" });
      void fake.snacks[0]!.undo.run();
      expect(fake.saves[1]!.patch).toEqual({ lightTheme: "apple-light", theme: mode });
      expect(getApp().settings?.theme).toBe(mode);
    });
  }

  it("in a dark window, the mode changed meanwhile drops the offer (Undo never paints over it)", async () => {
    const { useAppearance } = await import("~/lib/appearance");
    useAppearance.setState({ mode: "dark" });
    setApp({ settings: settings("design", "atelier", "dark") });
    const tried = tryChristmasTheme(null);
    fake.saves[0]!.resolve(getApp().settings);
    await tried;
    useAppearance.setState({ mode: "light" });
    setApp({ settings: settings("first-snow-light", "atelier", "dark") });
    expect(fake.withdrawn).toEqual(["christmas"]);
  });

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

/** holds the switch until the test plays it; `held()` is what it holds */
function hold(): void {
  fake.deferred = {} as NonNullable<typeof fake.deferred>;
}
const held = (): NonNullable<typeof fake.deferred> => fake.deferred!;

describe("Codex's code review", () => {
  beforeEach(() => {
    fake.saves.length = 0;
    fake.snacks.length = 0;
    fake.withdrawn.length = 0;
    fake.deferred = null;
    useSnack.setState({ current: null, undo: null });
    useChristmasOffer.setState({ year: null });
  });

  it("reads the date each time it's asked: a December card is gone on New Year's Day without a reload", () => {
    const facts = { lightTheme: "design", closedYear: null, setup: false };
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 11, 31, 23, 59));
      expect(christmasOfferShownToday(facts)).toBe(true);
      vi.setSystemTime(new Date(2027, 0, 1, 0, 1));
      expect(christmasOfferShownToday(facts)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a palette chosen during the snow's lead (here or synced) is newer: the switch drops its own change", async () => {
    setApp({ settings: settings("design") });
    hold();
    const tried = tryChristmasTheme(null);
    // another device picks Glass Bauble while the snow falls over the old colours
    setApp({ settings: settings("glass-bauble-light") });
    held().apply();
    held().end();
    await tried;
    expect(fake.saves).toEqual([]);
    expect(getApp().settings?.lightTheme).toBe("glass-bauble-light");
    expect(useChristmasOffer.getState().year).toBeNull();
  });

  it("a second press while the first plays is the same Try (one save, one snack)", async () => {
    setApp({ settings: settings("design") });
    hold();
    const one = tryChristmasTheme(null);
    const two = tryChristmasTheme(null);
    const { apply, applied, end } = held();
    apply();
    applied?.();
    end();
    fake.saves[0]!.resolve(getApp().settings);
    await Promise.all([one, two]);
    expect(fake.saves).toHaveLength(1);
    expect(fake.snacks).toHaveLength(1);
  });

  it("never takes z from an action made after Try was pressed (an archive during the snow)", async () => {
    setApp({ settings: settings("design") });
    const tried = tryChristmasTheme(null);
    const archive = registerUndo(() => {});
    fake.saves[0]!.resolve(getApp().settings);
    await tried;
    expect(useSnack.getState().undo).toBe(archive);
    expect(fake.snacks).toEqual([]);
  });

  it("an Undo whose save fails fails (the shared token stays ready, so Undo is offered again)", async () => {
    setApp({ settings: settings("apple-light") });
    const tried = tryChristmasTheme(null);
    fake.saves[0]!.resolve(getApp().settings);
    await tried;
    const run = fake.snacks[0]!.undo.run() as Promise<unknown>;
    fake.saves[1]!.resolve(null);
    await expect(run).rejects.toThrow();
  });
});

describe("Dev Stuff → Show Christmas Offer (a local build's menu)", () => {
  beforeEach(() => {
    fake.saves.length = 0;
    fake.snacks.length = 0;
    useChristmasOffer.setState({ forced: false, year: null });
  });

  it("shows the card in any month and after it was used or hidden; every other rule holds (light, not already Christmas, not over setup)", () => {
    const forced = { ...base, forced: true, now: new Date(2026, 6, 4).getTime(), closedYear: 2026 };
    expect(christmasOfferShown(forced)).toBe(true);
    expect(christmasOfferShown({ ...forced, setup: true })).toBe(false);
    expect(christmasOfferShown({ ...forced, lightTheme: "first-snow-light" })).toBe(false);
  });

  it("puts a Christmas light palette back to the style's colours (so Try has somewhere to switch from), and lasts until the card is used or hidden", () => {
    setApp({ settings: settings("first-snow-light"), dialog: "settings" });
    showChristmasOfferForDev();
    expect(getApp().settings?.lightTheme).toBe("design");
    // a dialog is left as it is (Codex's review: closing it could lose an edit in it)
    expect(getApp().dialog).toBe("settings");
    expect(useChristmasOffer.getState().forced).toBe(true);
    closeChristmasOffer();
    expect(useChristmasOffer.getState().forced).toBe(false);
  });

  it("leaves a palette that isn't a Christmas one as it is", () => {
    setApp({ settings: settings("apple-light") });
    showChristmasOfferForDev();
    expect(getApp().settings?.lightTheme).toBe("apple-light");
    expect(fake.saves).toEqual([]);
  });

  it("shows the card in a dark window too", async () => {
    const { useAppearance } = await import("~/lib/appearance");
    useAppearance.setState({ mode: "dark" });
    setApp({ settings: settings("apple-light", "atelier", "dark") });
    showChristmasOfferForDev();
    expect(useChristmasOffer.getState().forced).toBe(true);
    expect(fake.snacks).toEqual([]);
    useAppearance.setState({ mode: "light" });
  });
});
