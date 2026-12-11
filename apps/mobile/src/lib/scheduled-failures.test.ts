import type { RpcLike } from "@terno/client/rpc";
import { describe, expect, it, vi } from "vitest";
import { watchScheduledFailures } from "./scheduled-failures";

const failure = (id: string) => ({ id, draftId: 4, subject: "Hi", message: "Its conversation is gone", at: 1 });

describe("a send that couldn't go (Astra's step 4 review, 8)", () => {
  it("is said once each, at start and as it comes, and acknowledged", async () => {
    let push: (s: unknown) => void = () => {};
    const calls: [string, unknown][] = [];
    const rpc = {
      call: vi.fn(async (m: string, p: unknown) => (calls.push([m, p]), m === "scheduled.list" ? { items: [], failed: [failure("a")] } : { ok: true })),
      on: (_e: string, fn: (s: unknown) => void) => ((push = fn), () => {}),
    } as unknown as RpcLike;
    const shown: string[] = [];
    watchScheduledFailures(rpc, (f) => shown.push(f.id));
    await vi.waitFor(() => expect(shown).toEqual(["a"]));
    push({ items: [], failed: [failure("a"), failure("b")] });
    expect(shown).toEqual(["a", "b"]);
    expect(calls.filter((c) => c[0] === "scheduled.ackFailed").map((c) => c[1])).toEqual([{ ids: ["a"] }, { ids: ["b"] }]);
  });
});
