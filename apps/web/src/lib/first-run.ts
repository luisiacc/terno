import { create } from "zustand";

/** Plan 98: where the setup is, kept so a reload resumes it (never lose position). */
export const STEP_KEY = "terno:first-run";

/** Plan 297: Pro's offer is the last step, after the account, where this build can sell it. */
export const SETUP_STEPS = ["layout", "look", "account", "pro"] as const;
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
   * announces the account before the form hears back), which would otherwise take the setup down before its last step.
   * The sidebar's Pro box also waits for it.
   */
  open: boolean;
  /** a connection in flight: it outlives the window it was started in (a detour to Settings remounts the setup) */
  busy: boolean;
}

/**
 * Plan 297 (the Codex code review, #4 and #5): the setup's state, out of the component, so a remount (a detour to
 * Settings) picks up where the last one left, the form's late answer included, and another window's step or end reaches
 * this one. Read once at start; never from storage on a render.
 */
export const useSetup = create<SetupState>(() => ({ place: readPlace(), open: false, busy: false }));

export function moveSetup(place: SetupPlace): void {
  try {
    localStorage.setItem(STEP_KEY, place);
  } catch {
    // kept for this session only
  }
  useSetup.setState({ place, ...(place === "done" ? { busy: false } : {}) });
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === STEP_KEY || e.key === null) useSetup.setState({ place: readPlace() });
  });
}
