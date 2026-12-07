import type { RequestPriority } from "./types";

/**
 * Plan 320 §1.3: the call cache's hook, as `createAi` sees it. The backend builds one per client that may share (Terno
 * AI, a background job that declared `share`); everything about the account, its keys and the server is behind it.
 */

/** What the sharing step ended with: another device's answer, this device's turn to ask (and publish), or neither. */
export type ShareOutcome =
  | { kind: "hit"; text: string }
  | {
      kind: "granted";
      /** the accepted reply's text, stored for the other devices in the background */
      publish(acceptedText: string): void;
      /** nothing to store (a failure, an abort, a downgrade): whoever waits on the key may ask */
      release(): void;
    }
  | { kind: "unshared" };

export const UNSHARED: ShareOutcome = { kind: "unshared" };

export interface CallShare {
  /**
   * Look up, claim or wait for `request` (the canonical first request, `canonicalRequest`), ending at once when `signal`
   * aborts or the request is promoted (plan 300: a person waits on it, so it only looks up). Never throws: any trouble is
   * `unshared`, and the device asks the model itself.
   */
  obtain(request: string, o: { signal?: AbortSignal; priority?: RequestPriority }): Promise<ShareOutcome>;
  /** a hit's last look before it's used (the limiter's, for the jobs it gives one); false ends the task as cancelled */
  mayApply(signal?: AbortSignal): Promise<boolean>;
}
