import type { Account } from "@terno/core";
import { t } from "@terno/i18n";
import { retryIn } from "./account-status";

/**
 * Plan 20's words for an account that can't reach its server, for any host (plan 381 moved them from the web's pill): the
 * device or one account of several is offline, when it tries again, or that it's reconnecting. Null while every account
 * reaches its server.
 */
export interface ConnectionLine {
  title: string;
  /** "Retrying in 25 sec", while a retry waits; never read out as it counts */
  when: string | null;
  reconnecting: boolean;
  /** the soonest retry (ms), for a host that redraws the countdown; null when none waits */
  retryAt: number | null;
}

export function connectionLine(accounts: readonly Account[], now: number): ConnectionLine | null {
  const down = accounts.filter((a) => a.syncState.connection);
  if (!down.length) return null;
  const at = Math.min(...down.map((a) => (a.syncState.connection?.state === "offline" ? (a.syncState.connection.retryAt ?? Infinity) : Infinity)));
  const retryAt = Number.isFinite(at) ? at : null;
  // the retry's time came and its pass hasn't said so yet: it's reconnecting
  const reconnecting = down.some((a) => a.syncState.connection?.state === "reconnecting") || (retryAt !== null && retryAt <= now);
  // one account of several is that account's server, not the device
  const one = down.length === 1 && accounts.length > 1 ? down[0]!.displayName : null;
  const title = reconnecting ? t("connection.reconnecting") : one ? t("connection.accountOffline", { name: one }) : t("connection.offline");
  const when = !reconnecting && retryAt !== null ? t("connection.retryingIn", { time: retryIn(retryAt - now) }) : null;
  return { title, when, reconnecting, retryAt };
}
