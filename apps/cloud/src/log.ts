/**
 * Plan 50 §3.7, plan 298 §3: one line per request with the route's pattern, the status, the duration and a random
 * request id, plus fixed notes. Never a body, an address, an IP, a token or a path's own values: the fields are typed
 * so nothing else can be passed.
 */
export type LogNote =
  | "config_refused"
  | "creem_failed"
  | "creem_mismatch"
  | "webhook_forged"
  | "webhook_duplicate"
  | "upstream_failed"
  | "upstream_unconfigured"
  | "usage_missing"
  | "client_gone"
  | "mail_failed"
  | "internal_error"
  /** plan 320: a sign-out's unpair didn't reach the share object (the session ended anyway) */
  | "share_unpair_failed"
  | "pre_join_failed"
  /** plan 320: the daily cron's sweep of lapsed share objects failed */
  | "share_sweep_failed"
  /** plan 372: an App Store payload that didn't verify, or isn't this environment's Terno Pro */
  | "apple_refused";

export interface RequestLine {
  rid: string;
  route: string;
  status: number;
  ms: number;
  notes?: LogNote[];
}

export function logRequest(line: RequestLine): void {
  console.log(JSON.stringify(line));
}
