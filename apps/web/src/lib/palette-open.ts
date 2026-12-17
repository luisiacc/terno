import { t } from "@terno/i18n";
import { create } from "zustand";
import { getApp, setApp, type AppState } from "~/state/app";
import { aiAllowed, aiHidden, askOffered, askReady } from "./ai";
import { useSetup } from "./first-run";
import { offerEligible, openProOffer, purchaseUnderway } from "./pro-offer";
import { toggleAskOffer, useAskOffer } from "./ask-offer";
import { openSettings } from "./settings-place";
import { snack } from "./snack";
import { draftKeyOf } from "./draft-commands";
import type { PalettePage } from "./palette-commands";

/**
 * Plan 88: the draft the palette was opened from (an object property: the React Compiler note on module lets). Plan 162:
 * and what had the keys, for them to go back to when it closes and nothing else took them.
 */
export const paletteFrom: { draftKey: string | null; focus: HTMLElement | null } = { draftKey: null, focus: null };

/** Plan 162: closed, the keys go back where they were when it opened, unless something since took them (a source opened). */
/**
 * Dismissed (Esc, ×, a click outside: nothing run), the keys leave it at once, not at the end of the dialog's exit: a key
 * pressed right after Esc (⌘K, Esc, R) is the app's, never the closing field's (the owner: every page focuses its field, so
 * the keys were still in it while it faded). Not when a command closes it: one places the caret itself (a snippet selects
 * its first gap), and an early focus would put it back where it was.
 */
export function handBackKeysNow(): void {
  const at = document.activeElement;
  if (!(at instanceof HTMLElement) || !at.closest("[data-slot=dialog-content], [role=dialog]")) return;
  const to = paletteFrom.focus;
  if (to?.isConnected) to.focus({ preventScroll: true });
  else at.blur();
}

export function returnPaletteFocus(): void {
  const to = paletteFrom.focus;
  // the dialog's own return (`finalFocus`) reads it first; this catches a close it doesn't see through
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (paletteFrom.focus === to) paletteFrom.focus = null;
      const at = document.activeElement;
      if (to?.isConnected && (!at || at === document.body)) to.focus({ preventScroll: true });
    }),
  );
}

/**
 * The dialog's return of focus as it closes: what had the keys when it opened, if it's still there, else its default. None
 * when the command run opened another dialog (⌘K's Rules): it has the keys (plan 432, the Codex code review: Rules opened
 * with the gear focused lost them to the gear at the end of the palette's exit).
 */
export const paletteReturn = (): HTMLElement | boolean => {
  const dialog = getApp().dialog;
  if (dialog !== null && dialog !== "palette") return false;
  return paletteFrom.focus?.isConnected ? paletteFrom.focus : true;
};

/**
 * Plan 141: what the root's last row asked, for the page to take up when it's there. Esc on the page stops an answer first.
 * Plan 333: `draft`, words for a new question's field that wait for Enter (search's Ask row: nothing is sent by opening).
 */
export const askFrom: { question: string | null; draft: string | null } = { question: null, draft: null };
export const paletteKeys: {
  escape: (() => boolean) | null;
  /** ⌘⇧K on Ask: a step back inside it first (a shown source) */
  toggle: (() => boolean) | null;
  /** plan 364: ⌘N on Ask's pages, New question */
  newQuestion: (() => void) | null;
} = { escape: null, toggle: null, newQuestion: null };

/** Plan 364: New question's key on Ask's pages (Ask's own: the app binds nothing to it). */
export const NEW_QUESTION_KEYS = "mod+n";

/**
 * The page the palette shows: set by whoever opens it (⌘K the root, ⌘; the snippets), changed inside it. `entry` is the
 * page it opened on (plan 162): Ask opened with ⌘⇧K has no All commands behind it, so its Esc closes, one step back to the
 * mail, as every AI surface's Esc is one step.
 */
export const usePalettePage = create<{ page: PalettePage; entry: PalettePage }>(() => ({ page: "root", entry: "root" }));
export const setPalettePage = (page: PalettePage): void => usePalettePage.setState({ page });

/**
 * Plan 446 (ask446-r01): a row Ask's page chooses itself: a task's question back, or what waited for the user, opens on
 * its first row, whatever row was chosen before (cmdk's own choice outlived the rows that had it, so none was). The
 * palette hands it to cmdk for one render, then the choice is cmdk's again, as on every page (held, cmdk's ↓ scrolled to
 * the row before the one it chose).
 */
export const useAskRow = create<{ pick: string | null }>(() => ({ pick: null }));
export const chooseAskRow = (value: string): void => useAskRow.setState({ pick: value });

/**
 * Where Esc (or Back) goes from `page`: a page, or null to close the palette. Plan 364: Previous AI questions is a step
 * behind an answer (Esc on one goes there, `toAskHistory`), so from ⌘⇧K its own Esc closes.
 */
export function paletteBack(page: PalettePage, entry: PalettePage): PalettePage | null {
  if (page === "calendarFree") return "calendarAsk";
  if (page === "calendarAsk" && entry === page) return null;
  if (entry === "ask") return page === "ask" || page === "askHistory" ? null : "root";
  return "root";
}

function open(page: PalettePage): void {
  paletteFrom.draftKey = draftKeyOf(document.activeElement);
  paletteFrom.focus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  usePalettePage.setState({ page, entry: page });
  setApp({ dialog: "palette" });
}

export function toggleCalendarAsk(): void {
  const { dialog, menuOpen } = getApp();
  if (menuOpen) return;
  if (dialog === null) return open("calendarAsk");
  if (dialog !== "palette") return;
  if (usePalettePage.getState().page !== "calendarAsk") return setPalettePage("calendarAsk");
  setApp({ dialog: null });
  handBackKeysNow();
}

/** ⌘K: opens the palette, remembering the draft that had focus; closes it when it's open. */
export function togglePalette(): void {
  if (getApp().dialog === "palette") return setApp({ dialog: null });
  open("root");
}

/**
 * Plan 93, ⌘;: the palette on its snippets page (insert into the focused
 * draft, or a new message from one). Open on another page it switches there,
 * keeping the draft it was opened from (focus is in the palette by then); on
 * the snippets page it closes.
 */
export function toggleSnippets(): void {
  if (getApp().dialog === "palette") {
    if (usePalettePage.getState().page === "snippets") return setApp({ dialog: null });
    return setPalettePage("snippets");
  }
  if (getApp().dialog !== null) return;
  open("snippets");
}

/**
 * Plan 432: where Ask's way in (⌘⇧K, the sidebar's row) leads. An AI that can run with Ask's own switch off: the snack
 * says so. No AI here (none chosen, or a local build with Dev mode's AI off): a purchase under way is My Account's to
 * carry on, Pro on offer is the offer on Ask, a demo's too (the owner, 2026-12-12: "when ai is off it should show the
 * upsell in the demo so i can see it"; its offer is the run's stand-in), never during the setup (which makes its own);
 * else the snack (nothing sold).
 */
export type AskWayIn = "ask" | "account" | "offer" | "snack";
export function askWayIn(s: Pick<AppState, "devAi" | "settings" | "accounts" | "plan" | "demo">, setupOpen: boolean): AskWayIn {
  if (askOffered(s)) return "ask";
  if (aiAllowed(s) && askReady(s.settings?.ai)) return "snack";
  // plan 505: hidden, Ask leads nowhere (the snack stays quiet too: AI isn't allowed)
  if (aiHidden(s)) return "snack";
  // the setup first: My Account never opens behind it (the Codex code review)
  if (setupOpen) return "snack";
  if (purchaseUnderway(s)) return "account";
  return offerEligible(s) ? "offer" : "snack";
}

/** Plan 432: the row (and ⇧⌘K on the shortcuts sheet) shows where AI may run, and where AI is off but Ask leads somewhere. */
export const askReachable = (s: Pick<AppState, "devAi" | "settings" | "accounts" | "plan" | "demo">, setupOpen: boolean): boolean => aiAllowed(s) || askWayIn(s, setupOpen) !== "snack";

/** Plan 141, ⌘⇧K: the palette on Ask: the last conversation for 30 minutes, else empty. On that page it closes. */
export function toggleAsk(opener?: HTMLElement | null): void {
  // Pro's offer for Ask open: this press closes it, whatever the way in has become since (a checkout refused, then pending)
  if (useAskOffer.getState().open) return useAskOffer.setState({ open: false });
  const way = askWayIn(getApp(), useSetup.getState().open);
  if (way !== "ask") {
    if (!getApp().settings || getApp().dialog !== null) return;
    if (way === "account") return openSettings("account");
    // the owner's pick: grown from the sidebar's row (always there in the window; else Pro's offer dialog)
    if (way === "offer") return void (toggleAskOffer() || openProOffer(opener));
    return askUnavailable();
  }
  if (getApp().dialog === "palette") {
    if (usePalettePage.getState().page === "ask") return void (paletteKeys.toggle?.() || setApp({ dialog: null }));
    return setPalettePage("ask");
  }
  if (getApp().dialog !== null) return;
  open("ask");
}

/**
 * Plan 333: Ask opened from a place that names it (search's last row): as ⌘⇧K, or with `draft` in a new question's field,
 * waiting for Enter. Never over another dialog.
 */
export function openAsk(draft?: string, returnTo?: HTMLElement | null): void {
  if (!askOffered(getApp()) || getApp().dialog !== null) return;
  askFrom.draft = draft?.trim() || null;
  open("ask");
  // what opened it goes with it (search's row): the keys go back where it was asked from
  if (returnTo) paletteFrom.focus = returnTo;
}

/**
 * Plan 333: ⌘⇧K always answers. Where Ask can't open, one snack says why and where to change it (pressing again replaces
 * it). Not over a dialog, not before settings are known, and not on a local build with Dev mode's AI off (a developer's
 * switch, plan 147).
 */
function askUnavailable(): void {
  const s = getApp();
  if (!s.settings || s.dialog !== null || !aiAllowed(s)) return;
  // no AI to answer is said first: turning Ask on wouldn't be enough
  const off = askReady(s.settings.ai) && s.settings.ask?.enabled !== true;
  snack({ id: "ask-unavailable", message: t(off ? "ask.unavailable.off" : "ask.unavailable.noAi"), action: { label: t("ask.unavailable.open"), onClick: () => openSettings("ai") } });
}
