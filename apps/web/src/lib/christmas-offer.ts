import type { AppSettings } from "@terno/core/rpc";
import { DESIGN_PALETTE } from "@terno/core";
import { t } from "@terno/i18n";
import { builtinTheme, CHRISTMAS_THEMES, themeName } from "@terno/ui/themes/registry";
import { create } from "zustand";
import { updateAppearance, useAppearance } from "~/lib/appearance";
import { celebrating, finishCelebration, firstSnowfall } from "~/lib/celebrate";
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
 * The year it was used or hidden, reactive like the Pro box's dismissal (another window hears the storage event), and a
 * count of the window coming back to view: the date itself is read each time eligibility is (Codex's code review: a
 * moment kept here held a December card into January), the count only asks for that read when nothing else would (no
 * timer: a window left open from November shows the card when it's next looked at in December).
 */
export const useChristmasOffer = create<{ year: number | null; seen: number; forced: boolean }>(() => ({ year: readYear(), seen: 0, forced: false }));

/** used (Try) or hidden (×): not again this year */
export function closeChristmasOffer(now: number = Date.now()): void {
  const year = new Date(now).getFullYear();
  useChristmasOffer.setState({ year, forced: false });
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
    if (document.visibilityState === "visible") useChristmasOffer.setState((s) => ({ seen: s.seen + 1 }));
  });
}

export interface ChristmasOfferFacts {
  /** when it's read (the local month and year) */
  now: number;
  /** the light palette as set ("design", a built-in id or `custom:…`) */
  lightTheme: string | undefined;
  /** the year it was used or hidden */
  closedYear: number | null;
  setup: boolean;
  /** Dev Stuff → Show Christmas Offer: shown whatever the month and after it was used or hidden (the other rules hold) */
  forced?: boolean;
}

/**
 * The one rule: December, not already in a Christmas palette, not used or hidden this year, outside setup. In any mode (Try
 * brings the light with it) and in the demo too (the owner, 2026-12-15: it shows right away in December, there as anywhere).
 */
export function christmasOfferShown(f: ChristmasOfferFacts): boolean {
  const at = new Date(f.now);
  if (!f.forced && (at.getMonth() !== 11 || f.closedYear === at.getFullYear())) return false;
  if (f.setup || f.lightTheme === undefined) return false;
  return !CHRISTMAS_THEMES.includes(f.lightTheme);
}

/** the rule on today's date, read now (every render asks again: never a date kept from an earlier one) */
export function christmasOfferShownToday(f: Omit<ChristmasOfferFacts, "now">): boolean {
  return christmasOfferShown({ ...f, now: Date.now() });
}

/** whether the card shows now (apart from the Pro box: both may show) */
export function useChristmasOfferShown(): boolean {
  const year = useChristmasOffer((s) => s.year);
  // (read so a return to the window renders again, and with it reads the date)
  useChristmasOffer((s) => s.seen);
  const lightTheme = useApp((s) => s.settings?.lightTheme);
  const setup = useSetup((s) => s.open);
  const forced = useChristmasOffer((s) => s.forced);
  return christmasOfferShownToday({ lightTheme, closedYear: year, setup, forced });
}

/**
 * Dev Stuff → Show Christmas Offer (a local build's menu only): the card in any month and after it was used or hidden,
 * until it's used or hidden again; every other rule holds (Codex's review: setup closed, not over a Try
 * still saving). Already in a Christmas palette, the light palette goes back to the style's colours first, so Try has
 * somewhere to switch from.
 */
export function showChristmasOfferForDev(): void {
  if (trying) return;
  finishCelebration();
  const light = getApp().settings?.lightTheme;
  if (light && CHRISTMAS_THEMES.includes(light)) void updateAppearance({ lightTheme: DESIGN_PALETTE });
  useChristmasOffer.setState({ forced: true });
}

/** a Try on its way, from the click until its Undo is offered (or not): a second press is the same Try */
let trying = false;

/**
 * Try: the card goes for the year, First Snow comes in with the First snowfall (lib/celebrate), and once it's saved a
 * snack says so with Undo. Undo puts back the light palette as it was set (Style colors, a built-in or the user's
 * own), at once, and only while nothing has changed it since: another palette or another style drops the offer.
 * A save that fails says so (updateAppearance's snack) and offers no Undo.
 */
export async function tryChristmasTheme(button: HTMLElement | null): Promise<void> {
  // pressed again while the first plays (lib/celebrate lands it on the press), or already in First Snow: nothing more
  if (trying || celebrating()) return;
  const before = getApp().settings;
  if (!before || before.lightTheme === CHRISTMAS_OFFER_THEME) return;
  trying = true;
  try {
    await tryFrom(before, button);
  } finally {
    trying = false;
  }
}

async function tryFrom(before: AppSettings, button: HTMLElement | null): Promise<void> {
  const previous = before.lightTheme;
  const design = before.design;
  // the palettes are light ones: in a dark window Try brings the light with it (the owner, 2026-12-15: "make it seeable
  // even on dark mode"), and Undo puts the mode back as it was set (dark, or the system's)
  const previousMode = before.theme;
  const toLight = useAppearance.getState().mode === "dark";
  const card = button?.closest("[data-testid=christmas-offer]") ?? null;
  // z's undo when Try was pressed: one registered after it (an archive during the snow) is newer than ours, and keeps z
  const zBefore = useSnack.getState().undo;
  let saved: Promise<AppSettings | null> = Promise.resolve(null);
  let made!: (yes: boolean) => void;
  const changed = new Promise<boolean>((resolve) => (made = resolve));
  const ended = firstSnowfall(
    () => {
      // a palette or style chosen since the click (here, or synced from another device during the snow's lead) is newer:
      // the switch drops its own change rather than paint over it
      const now = getApp().settings;
      if (now?.lightTheme !== previous || now.design !== design || now.theme !== previousMode) return;
      closeChristmasOffer();
      saved = updateAppearance(toLight ? { lightTheme: CHRISTMAS_OFFER_THEME, theme: "light" } : { lightTheme: CHRISTMAS_OFFER_THEME });
    },
    button,
    () => {
      // the card went with the change: keys that were in it go to the footer, the next thing down
      if (card && !card.isConnected && (document.activeElement === document.body || document.activeElement === null)) focusFooter();
      made(true);
    },
  );
  // a run that ends without making the change (superseded) never calls `applied`
  void ended.then(() => made(false));
  if (!(await changed)) return;
  if (!(await saved)) return;
  if (useSnack.getState().undo !== zBefore) return;
  const still = () => {
    const s = getApp().settings;
    return s?.lightTheme === CHRISTMAS_OFFER_THEME && s.design === design && (!toLight || s.theme === "light");
  };
  if (!still()) return;
  let stop = () => {};
  const undo = registerUndo(async () => {
    if (!still()) return stop();
    finishCelebration();
    // a save that fails leaves the token ready (the shared undo), so the snack offers the same Undo again
    if (!(await updateAppearance(toLight ? { lightTheme: previous, theme: previousMode } : { lightTheme: previous }))) throw new Error(t("christmas.undoNotSaved"));
    stop();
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
