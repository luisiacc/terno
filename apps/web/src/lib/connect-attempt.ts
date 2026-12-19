import type { AttemptError } from "@terno/client/account-status";
import type { SignInMethod } from "@terno/core";

/** where a sign-in was started: the ways in, or the IMAP form's hint under an address that signs in instead */
export type ConnectPlace = "buttons" | "hint";

/**
 * Plan 498: an account being connected, or how the last try failed, held by the form's host with its draft: the first-run
 * setup's outlives the form (a detour to Settings takes it down while the server answers), the dialog's goes with it.
 * One at a time, whichever way; its progress and failure show where it was started.
 */
export interface ConnectAttempt {
  busy: SignInMethod | null;
  from: ConnectPlace;
  /** the domain whose hint started it: the hint stays until it settles, even with the address edited away (plan 276) */
  domain: string | null;
  error: { method: SignInMethod; text: AttemptError } | null;
}

export const NO_ATTEMPT: ConnectAttempt = { busy: null, from: "buttons", domain: null, error: null };
