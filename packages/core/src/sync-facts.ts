import type { AccountSyncState } from "./types";

const STATUSES: ReadonlySet<string> = new Set(["idle", "syncing", "error", "offline"]);
const CONNECTION_STATES: ReadonlySet<string> = new Set(["offline", "reconnecting"]);

/**
 * Plan 451 (Codex code review 3): an account's status and connection as a report may carry them, built field by field from
 * known values: a stored state is JSON the store spreads as it reads it, so anything beside or inside these fields (a
 * value no version wrote) is left behind as "unknown", never copied.
 */
export function syncFacts(state: Pick<AccountSyncState, "status" | "connection">): { status: string; connection: { state: string; retryAt: number | null } | null } {
  const status = typeof state.status === "string" && STATUSES.has(state.status) ? state.status : "unknown";
  const c = state.connection as { state?: unknown; retryAt?: unknown } | null | undefined;
  const connection = c && typeof c === "object" ? { state: typeof c.state === "string" && CONNECTION_STATES.has(c.state) ? c.state : "unknown", retryAt: typeof c.retryAt === "number" && Number.isFinite(c.retryAt) ? c.retryAt : null } : null;
  return { status, connection };
}
