import { create } from "zustand";

/** Plan 98: where the setup is, kept so a reload resumes it (never lose position). */
export const STEP_KEY = "terno:first-run";

/** Plan 297: Pro's offer is the last step, after the account, where this build can sell it. */
export const SETUP_STEPS = ["layout", "look", "account", "pro"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

function read(): string | null {
  try {
    return localStorage.getItem(STEP_KEY);
  } catch {
    return null;
  }
}

/** The old single-step values map onto the steps they were. */
export function savedStep(): SetupStep {
  const v = read();
  return v === "look" || v === "account" || v === "pro" ? v : "layout";
}

export function setupFinished(): boolean {
  return read() === "done";
}

export function saveStep(step: SetupStep | "done"): void {
  try {
    localStorage.setItem(STEP_KEY, step);
  } catch {
    // the setup still runs; a reload starts it over
  }
}

/**
 * Plan 297 rev. 1: the setup stays up once it's shown, until it ends. Adding the first account makes the install no
 * longer fresh (the backend announces the account before the form hears back), which would otherwise take the setup
 * down before its last step. The sidebar's Pro box also waits for it.
 */
export const useSetup = create<{ open: boolean }>(() => ({ open: false }));
