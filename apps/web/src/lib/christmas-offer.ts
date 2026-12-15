import type { AppSettings } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { builtinTheme, CHRISTMAS_THEMES, themeName } from "@terno/ui/themes/registry";
import { create } from "zustand";
import { updateAppearance, useAppearance } from "~/lib/appearance";
import { finishCelebration, firstSnowfall } from "~/lib/celebrate";
import { useSetup } from "~/lib/first-run";
import { focusFooter } from "~/lib/sidebar-footer";
import { registerUndo, snack, useSnack, withdrawSnack } from "~/lib/snack";
import { getApp, useApp } from "~/state/app";

/**
 * Plan 465: the sidebar's December card (Make it Christmas). Used or hidden, it stays gone for that year (the next
 * December offers it again): the year is kept on this device only, never synced (revision 11).
 */
export const CHRISTMAS_OFFER_KEY = "terno:christmas-offer";
/** the palette the card's Try switches to */
export const CHRISTMAS_OFFER_THEME = "first-snow-light";

function readYear(): number | null {
  try {
    return Number(localStorage.getItem(CHRISTMAS_OFFER_KEY)) || null;
  } catch {
    return null;
  }
}

/**
 * The year it was used or hidden, and the moment eligibility was last read: reactive like the Pro box's dismissal
 * (another window hears the storage event), and `now` read again when the window comes back to view (no timer: a
 * window left open from November shows the card when it's next looked at in December).
 */
export const useChristmasOffer = create<{ year: number | null; now: number }>(() => ({ year: readYear(), now: Date.now() }));

/** used (Try) or hidden (×): not again this year */
export function closeChristmasOffer(now: number = Date.now()): void {
  const year = new Date(now).getFullYear();
  useChristmasOffer.setState({ year });
  try {
    localStorage.setItem(CHRISTMAS_OFFER_KEY, String(year));
  } catch {
    // kept for this session only
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === CHRISTMAS_OFFER_KEY || e.key === null) useChristmasOffer.setState({ year: readYear() });
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") useChristmasOffer.setState({ now: Date.now() });
  });
}

export interface ChristmasOfferFacts {
  /** when it's read (the local month and year) */
  now: number;
  /** the window's resolved mode: the palettes are light ones */
  mode: "light" | "dark";
  /** the light palette as set ("design", a built-in id or `custom:…`) */
  lightTheme: string | undefined;
  /** the year it was used or hidden */
  closedYear: number | null;
  setup: boolean;
  demo: boolean;
}

/** The one rule: December, a light window not already in a Christmas palette, not used or hidden this year, outside setup and the demo. */
export function christmasOfferShown(f: ChristmasOfferFacts): boolean {
  const at = new Date(f.now);
  if (at.getMonth() !== 11 || f.closedYear === at.getFullYear()) return false;
  if (f.mode !== "light" || f.setup || f.demo || f.lightTheme === undefined) return false;
  return !CHRISTMAS_THEMES.includes(f.lightTheme);
}

/** whether the card shows now (the Pro box waits while it does) */
export function useChristmasOfferShown(): boolean {
  const { year, now } = useChristmasOffer();
  const mode = useAppearance((s) => s.mode);
  const lightTheme = useApp((s) => s.settings?.lightTheme);
  const demo = useApp((s) => s.demo);
  const setup = useSetup((s) => s.open);
  return christmasOfferShown({ now, mode, lightTheme, closedYear: year, setup, demo });
}

/**
 * Try: the card goes for the year, First Snow comes in with the First snowfall (lib/celebrate), and once it's saved a
 * snack says so with Undo. Undo puts back the light palette as it was set (Style colors, a built-in or the user's
 * own), at once, and only while nothing has changed it since: another palette or another style drops the offer.
 * A save that fails says so (updateAppearance's snack) and offers no Undo.
 */
export async function tryChristmasTheme(button: HTMLElement | null): Promise<void> {
  const before = getApp().settings;
  if (!before) return;
  const previous = before.lightTheme;
  const design = before.design;
  const card = button?.closest("[data-testid=christmas-offer]") ?? null;
  let saved: Promise<AppSettings | null> = Promise.resolve(null);
  let made!: () => void;
  const changed = new Promise<void>((resolve) => (made = resolve));
  void firstSnowfall(
    () => {
      closeChristmasOffer();
      saved = updateAppearance({ lightTheme: CHRISTMAS_OFFER_THEME });
    },
    button,
    () => {
      // the card went with the change: keys that were in it go to the footer, the next thing down
      if (card && !card.isConnected && (document.activeElement === document.body || document.activeElement === null)) focusFooter();
      made();
    },
  );
  await changed;
  if (!(await saved)) return;
  const still = () => {
    const s = getApp().settings;
    return s?.lightTheme === CHRISTMAS_OFFER_THEME && s.design === design;
  };
  if (!still()) return;
  let stop = () => {};
  const undo = registerUndo(() => {
    stop();
    if (!still()) return;
    finishCelebration();
    return updateAppearance({ lightTheme: previous });
  });
  const name = themeName(builtinTheme(CHRISTMAS_OFFER_THEME)!);
  const id = snack(t("christmas.on", { name }), { action: { label: t("common.undo"), name: t("christmas.undo", { name }), undo } });
  // another palette or style meanwhile: the offer goes; once neither the snack nor z holds it, nothing's watched
  const offApp = useApp.subscribe(() => {
    if (still()) return;
    stop();
    withdrawSnack(id);
    if (useSnack.getState().undo === undo) useSnack.setState({ undo: null });
  });
  const offSnack = useSnack.subscribe((s) => {
    if (s.current?.id !== id && s.undo !== undo) stop();
  });
  stop = () => {
    offApp();
    offSnack();
  };
}
