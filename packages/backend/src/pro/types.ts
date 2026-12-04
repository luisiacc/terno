import type { AiCredential } from "@terno/cloud-protocol";

/**
 * Plan 298: the backend's Pro, as the rest of the backend sees it. `cloud/` (the Worker client, the claim, sign-in,
 * the entitlement) implements it; the AI service (managed execution, revision 8) reads it and nothing else of the cloud.
 */
export interface ProAccess {
  /** Pro by a verified entitlement for the linked account, the owner's (revision 5); false otherwise */
  isPro(): boolean;
  /** the user said yes to Terno AI after Pro started (revision 7); no managed request before it */
  managedConsent(): boolean;
  /** the relay's base URL (`TERNO_CLOUD_URL`), or null where this build has no cloud */
  relayOrigin(): string | null;
  /**
   * The relay's short-lived credential (revision 4), fetched or reused while valid; throws a typed error when there's no
   * session (signed out) or Pro ended. `rejected`: the token the relay just refused (401/403): fetch a new one rather
   * than hand that one back (the AI service asks once, then gives up).
   */
  aiCredential(signal?: AbortSignal, rejected?: string): Promise<AiCredential>;
  /** Terno AI is paused by the guard until then (ms), learned from the relay's `ai_guard`; null when it isn't */
  pausedUntil(): number | null;
  notePaused(until: number): void;
  /** plan 308: the relay suggested a bigger plan on one of its answers (the upgrade prompt), and when the allowance renews */
  noteHint(until?: number | null): void;
  /**
   * Bumped whenever the Terno account's session is set or dropped (a sign-in, a sign-out, an owner change); the AI
   * service counts it in the state that wakes its jobs, so signing back in resumes what waited for it
   */
  sessionGeneration(): number;
  /** Pro, consent, the pause or the session changed: the AI service drops what it built for the old state */
  onChange(listener: () => void): () => void;
}

/**
 * Why `aiCredential` can't give a credential: Pro isn't (or is no longer) on this install, the user hasn't said yes to
 * Terno AI, the Terno account needs signing in again, or Terno's server couldn't be reached.
 */
export class ProAccessError extends Error {
  constructor(
    readonly reason: "notPro" | "noConsent" | "signedOut" | "unavailable",
    options?: { cause?: unknown },
  ) {
    super(`Terno AI isn't available: ${reason}`, options);
    this.name = "ProAccessError";
  }
}
