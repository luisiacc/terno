import type { PlanState } from "@terno/core";
import type { AppSettings, SettingsPatch } from "@terno/core/rpc";
import { create } from "zustand";
import { reconcileSettings, updateAppearance } from "~/lib/appearance";
import { NO_ATTEMPT, type ConnectAttempt } from "~/lib/connect-attempt";
import { client } from "~/rpc/connection";
import { todayOffered } from "~/lib/ai";
import { getApp, navigate, setApp, useApp } from "~/state/app";

/** Plan 98: where the setup is, kept so a reload resumes it (never lose position). */
export const STEP_KEY = "terno:first-run";
/** Plan 498: Continue without Pro, pressed after a checkout was opened: kept beside the step */
export const WITHOUT_PRO_KEY = "terno:first-run-without-pro";
/** Plan 501: a checkout was opened from setup, kept until Pro has started (it may be paid long after) */
export const BOUGHT_KEY = "terno:first-run-bought";

/**
 * Plan 501: what Terno is, on a sample morning that can be tried; then "What matters" on the same morning (where Pro is
 * sold); then the look. Plan 297: Pro's offer comes after the look and before the account, where this build can sell it (the owner, 2026-11-28:
 * "on the setup step instead, then we reconcile the plan when they connect the first account"). Plan 298: after the
 * account, `confirm` only where Get Pro was pressed: the purchase is confirmed by the owner and Pro starts.
 */
export const SETUP_STEPS = ["welcome", "matters", "look", "pro", "account", "confirm"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
export type SetupPlace = SetupStep | "done";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    // no storage: the setup runs, and a reload starts it over
    return null;
  }
}

/** Written, or (null) taken away; with no storage, kept for this session only. */
function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // this session only
  }
}

const readWithoutPro = () => read(WITHOUT_PRO_KEY) === "1";

/** Anything else (the old first step, "layout": plan 501) is the first one. */
function readPlace(): SetupPlace {
  const v = read(STEP_KEY);
  return v === "done" || (SETUP_STEPS as readonly (string | null)[]).includes(v) ? (v as SetupPlace) : "welcome";
}

interface SetupState {
  /** where the setup is: the step every window shows, or done */
  place: SetupPlace;
  /** plan 541: the opening is due (setup never begun on this install, or its preview), until it's over (`endOpening`) */
  opening: boolean;
  /**
   * Plan 297 rev. 1: up until it has closed. Adding the first account makes the install no longer fresh (the backend
   * announces the account before the form hears back), which would otherwise take the setup down before it ends itself.
   * The sidebar's Pro box also waits for it.
   */
  open: boolean;
  /**
   * The account's connection, in flight or failed: it outlives the window it was started in (a detour to Settings remounts
   * the setup, plan 498: which then shows it as it is, and starts no second one)
   */
  attempt: ConnectAttempt;
  /** Plan 498: the offer was passed over, whatever checkout had been opened (`confirmsPurchase`) */
  withoutPro: boolean;
  /**
   * A local build's look at the setup again (Help → Show Setup Again…): the appearance steps, then Pro's offer, with the
   * mailbox as it is. Nothing it does is saved as the setup's place, so the real one is untouched.
   */
  preview: boolean;
  /** plan 501: the preview's own click sounds: heard in it, never saved (null: no preview) */
  sounds: boolean | null;
  /** what the preview's picks change, as it was when the preview began: put back when it ends (nothing is kept) */
  restore: Pick<AppSettings, PreviewedField> | null;
}

/** what the setup's look step can change (a style brings its colors) */
const PREVIEWED = ["layout", "design", "theme", "lightTheme", "darkTheme"] as const;
type PreviewedField = (typeof PREVIEWED)[number];

/**
 * Plan 297 (the Codex code review, #4 and #5): the setup's state, out of the component, so a remount (a detour to
 * Settings) picks up where the last one left, the form's late answer included, and another window's step or end reaches
 * this one. Read once at start; never from storage on a render.
 */
export const useSetup = create<SetupState>(() => ({ place: readPlace(), opening: read(STEP_KEY) === null, open: false, attempt: NO_ATTEMPT, withoutPro: readWithoutPro(), preview: false, sounds: null, restore: null }));

/** The setup is over the window: the real one until it has closed, or its preview. */
export const setupShown = (): boolean => {
  const s = useSetup.getState();
  return s.open || s.preview;
};

/**
 * Plan 298: the setup ends by confirming a purchase begun in it. Plan 498: one paid, always; one whose checkout is only
 * open, not after Continue without Pro (paid later all the same, Pro starts by itself, plan 344). None once Pro has started
 * from another (a month's checkout left open, the year's paid): its welcome is due instead, as the setup closes.
 */
export function confirmsPurchase(plan: Pick<PlanState, "purchase">, withoutPro: boolean): boolean {
  if (plan.purchase?.welcome) return false;
  const claim = plan.purchase?.claim;
  return claim === "paid" || (claim === "pending" && !withoutPro);
}

/** Click sounds as they're heard: the setting, or a preview's own. */
export const useClickSounds = (): boolean => {
  const own = useSetup((s) => s.sounds);
  const saved = useApp((s) => s.settings?.uiSounds === true);
  return own ?? saved;
};

export function setClickSounds(on: boolean): void {
  if (useSetup.getState().preview) useSetup.setState({ sounds: on });
  else void saveSetting({ uiSounds: on });
}

/** A checkout opened: noted when setup opened it, not Settings over it. One opened elsewhere later takes nothing back (either may be paid). */
export function noteCheckout(): void {
  const s = useSetup.getState();
  if (s.open && !s.preview && getApp().dialog === null) write(BOUGHT_KEY, "1");
}

/**
 * Pro started, and its welcome closed. Bought in setup, after trying “What matters”: Terno opens on it now and from now on
 * (unless that was answered already), so the invitation (plan 207) has nothing to ask. Bought anywhere else, nothing moves.
 */
export async function landAfterPurchase(): Promise<void> {
  if (read(BOUGHT_KEY) !== "1") return;
  write(BOUGHT_KEY, null);
  if (getApp().settings?.firstScreen !== null) return;
  await saveSetting({ firstScreen: "whatMatters" });
  if (getApp().settings?.firstScreen === "whatMatters" && todayOffered(getApp())) navigate({ today: true }, "auto");
}

/**
 * A setting that isn't the look's (click sounds; the screen Terno opens on), saved as Settings saves it. One that fails stays
 * as it was, and its control says so by not moving.
 */
async function saveSetting(patch: Pick<SettingsPatch, "uiSounds" | "firstScreen">): Promise<void> {
  try {
    setApp({ settings: reconcileSettings(await client.call("settings.update", patch)) });
  } catch {
    // (as it was)
  }
}

/** The offer answered: passed over, or (Get Pro) taken up again. */
export function passOffer(withoutPro: boolean): void {
  if (useSetup.getState().preview) return;
  write(WITHOUT_PRO_KEY, withoutPro ? "1" : null);
  useSetup.setState({ withoutPro });
}

/** The steps a preview walks: no account step (the mailbox has its accounts), and Pro's offer whatever the build sells. */
export const PREVIEW_STEPS: readonly SetupStep[] = ["welcome", "matters", "look", "pro"];

/**
 * Help → Show Setup Again… (a local build only): the setup from its first step, as a preview. Not over the real setup
 * (the Codex code review: the two would share its place, its connection and its draft); not twice.
 */
export function previewSetup(): void {
  const s = useSetup.getState();
  const settings = getApp().settings;
  if (s.open || s.preview || !settings) return;
  const restore = Object.fromEntries(PREVIEWED.map((k) => [k, settings[k]])) as Pick<AppSettings, PreviewedField>;
  useSetup.setState({ preview: true, place: "welcome", opening: true, sounds: settings.uiSounds, restore });
}

/** The opening has begun, or won't be seen (motion off): so has setup, and a reload or another window comes to its first step. */
export function beginOpening(): void {
  const { preview, place } = useSetup.getState();
  if (!preview && read(STEP_KEY) === null) write(STEP_KEY, place);
}

export function endOpening(): void {
  beginOpening();
  if (useSetup.getState().opening) useSetup.setState({ opening: false });
}

export function moveSetup(place: SetupPlace): void {
  const s = useSetup.getState();
  if (s.preview) {
    if (place !== "done" && place !== "account") return void useSetup.setState({ place });
    // a preview's end puts back where the real setup was, as stored, and the look it had (it never reaches the account)
    useSetup.setState({ place: readPlace(), opening: false, preview: false, sounds: null, restore: null });
    if (s.restore) void updateAppearance(s.restore);
    return;
  }
  write(STEP_KEY, place);
  if (place === "done") write(WITHOUT_PRO_KEY, null);
  useSetup.setState({ place, ...(place === "done" ? { attempt: NO_ATTEMPT, withoutPro: false } : {}) });
}

/** Off Pro's two steps, on to the next, when the build doesn't sell it: by setup's own place (the dialog shows its last step while it closes). */
export function leaveOffer(sells: boolean): void {
  const { preview, place } = useSetup.getState();
  if (preview || sells) return;
  if (place === "pro") moveSetup("account");
  else if (place === "matters") moveSetup("look");
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (useSetup.getState().preview) return;
    // (begun there: its opening was seen there)
    if (e.key === STEP_KEY || e.key === null) useSetup.setState({ place: readPlace(), opening: false });
    if (e.key === WITHOUT_PRO_KEY || e.key === null) useSetup.setState({ withoutPro: readWithoutPro() });
  });
}
