import type { AppSettings } from "@terno/core/rpc";
import { create } from "zustand";
import { updateAppearance } from "~/lib/appearance";
import { getApp } from "~/state/app";

/** Plan 98: where the setup is, kept so a reload resumes it (never lose position). */
export const STEP_KEY = "terno:first-run";

/**
 * Plan 297: Pro's offer comes after the look and before the account, where this build can sell it (the owner, 2026-11-28:
 * "on the setup step instead, then we reconcile the plan when they connect the first account"). Plan 298: after the
 * account, `confirm` only where Get Pro was pressed: the purchase is confirmed by the owner and Pro starts.
 */
export const SETUP_STEPS = ["layout", "look", "pro", "account", "confirm"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
export type SetupPlace = SetupStep | "done";

/** The old single-step values map onto the steps they were. */
function readPlace(): SetupPlace {
  let v: string | null = null;
  try {
    v = localStorage.getItem(STEP_KEY);
  } catch {
    // no storage: the setup runs, and a reload starts it over
  }
  return v === "done" || v === "look" || v === "account" || v === "pro" || v === "confirm" ? v : "layout";
}

interface SetupState {
  /** where the setup is: the step every window shows, or done */
  place: SetupPlace;
  /**
   * Plan 297 rev. 1: up until it has closed. Adding the first account makes the install no longer fresh (the backend
   * announces the account before the form hears back), which would otherwise take the setup down before it ends itself.
   * The sidebar's Pro box also waits for it.
   */
  open: boolean;
  /** a connection in flight: it outlives the window it was started in (a detour to Settings remounts the setup) */
  busy: boolean;
  /**
   * A local build's look at the setup again (Help → Show Setup Again…): the appearance steps, then Pro's offer, with the
   * mailbox as it is. Nothing it does is saved as the setup's place, so the real one is untouched.
   */
  preview: boolean;
  /** what the preview's picks change, as it was when the preview began: put back when it ends (nothing is kept) */
  restore: Pick<AppSettings, PreviewedField> | null;
}

/** what the setup's first two steps can change */
const PREVIEWED = ["layout", "previewLines", "design", "theme", "lightTheme", "darkTheme"] as const;
type PreviewedField = (typeof PREVIEWED)[number];

/**
 * Plan 297 (the Codex code review, #4 and #5): the setup's state, out of the component, so a remount (a detour to
 * Settings) picks up where the last one left, the form's late answer included, and another window's step or end reaches
 * this one. Read once at start; never from storage on a render.
 */
export const useSetup = create<SetupState>(() => ({ place: readPlace(), open: false, busy: false, preview: false, restore: null }));

/** The steps a preview walks: no account step (the mailbox has its accounts), and Pro's offer whatever the build sells. */
export const PREVIEW_STEPS: readonly SetupStep[] = ["layout", "look", "pro"];

/**
 * Help → Show Setup Again… (a local build only): the setup from its first step, as a preview. Not over the real setup
 * (the Codex code review: the two would share its place, its connection and its draft); not twice.
 */
export function previewSetup(): void {
  const s = useSetup.getState();
  const settings = getApp().settings;
  if (s.open || s.preview || !settings) return;
  const restore = Object.fromEntries(PREVIEWED.map((k) => [k, settings[k]])) as Pick<AppSettings, PreviewedField>;
  useSetup.setState({ preview: true, place: "layout", restore });
}

export function moveSetup(place: SetupPlace): void {
  const s = useSetup.getState();
  if (s.preview) {
    if (place !== "done" && place !== "account") return void useSetup.setState({ place });
    // a preview's end puts back where the real setup was, as stored, and the look it had (it never reaches the account)
    useSetup.setState({ place: readPlace(), preview: false, restore: null });
    if (s.restore) void updateAppearance(s.restore);
    return;
  }
  try {
    localStorage.setItem(STEP_KEY, place);
  } catch {
    // kept for this session only
  }
  useSetup.setState({ place, ...(place === "done" ? { busy: false } : {}) });
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if ((e.key === STEP_KEY || e.key === null) && !useSetup.getState().preview) useSetup.setState({ place: readPlace() });
  });
}
