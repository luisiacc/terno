import { create } from "zustand";

/** Plan 98: where the setup is, kept so a reload resumes it (never lose position). */
export const STEP_KEY = "terno:first-run";

/**
 * Plan 297: Pro's offer comes after the look and before the account, where this build can sell it (the owner, 2026-11-28:
 * "on the setup step instead, then we reconcile the plan when they connect the first account").
 */
export const SETUP_STEPS = ["layout", "look", "pro", "account"] as const;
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
  return v === "done" || v === "look" || v === "account" || v === "pro" ? v : "layout";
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
}

/**
 * Plan 297 (the Codex code review, #4 and #5): the setup's state, out of the component, so a remount (a detour to
 * Settings) picks up where the last one left, the form's late answer included, and another window's step or end reaches
 * this one. Read once at start; never from storage on a render.
 */
export const useSetup = create<SetupState>(() => ({ place: readPlace(), open: false, busy: false, preview: false }));

/** The steps a preview walks: no account step (the mailbox has its accounts), and Pro's offer whatever the build sells. */
export const PREVIEW_STEPS: readonly SetupStep[] = ["layout", "look", "pro"];

/** Help → Show Setup Again… (a local build only): the setup from its first step, as a preview. */
export function previewSetup(): void {
  useSetup.setState({ preview: true, place: "layout" });
}

export function moveSetup(place: SetupPlace): void {
  if (useSetup.getState().preview) {
    // a preview's end puts back where the real setup was, as stored
    useSetup.setState(place === "done" ? { place: readPlace(), preview: false } : { place });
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
