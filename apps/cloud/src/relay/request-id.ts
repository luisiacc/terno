import { sha256 } from "../crypto";

/**
 * The ledger's request id for an SDK's retry key, so a retry finds its row: a fixed-width hash, never the key as given
 * (plan 305, Codex #1: a caller's header is never a way to put text in the ledger).
 */
export async function requestIdFor(key: string): Promise<string> {
  return (await sha256(`relay-request:${key}`)).slice(0, 32);
}
