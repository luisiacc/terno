import { describe, expect, it } from "vitest";
import { syncFacts } from "./sync-facts";
import type { AccountSyncState } from "./types";

describe("plan 451 (Codex code review 3): syncFacts", () => {
  it("keeps known values and leaves the rest behind as unknown", () => {
    expect(syncFacts({ status: "offline", connection: { state: "reconnecting", retryAt: 5 } })).toEqual({ status: "offline", connection: { state: "reconnecting", retryAt: 5 } });
    expect(syncFacts({ status: "idle", connection: null })).toEqual({ status: "idle", connection: null });
    const odd = { status: "someone@example.com", connection: { state: "someone@example.com", retryAt: "soon", host: "imap.example.com" } } as unknown as Pick<AccountSyncState, "status" | "connection">;
    const facts = syncFacts(odd);
    expect(facts).toEqual({ status: "unknown", connection: { state: "unknown", retryAt: null } });
    expect(JSON.stringify(facts)).not.toContain("example.com");
  });
});
