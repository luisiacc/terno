import type { RpcLike } from "@terno/client/rpc";
import type { OpInfo, ScheduledFailure } from "@terno/core/rpc";
import { describe, expect, it, vi } from "vitest";
import { failureText, watchScheduledFailures, watchSendOps } from "./scheduled-failures";

const failure = (id: string, over: Partial<ScheduledFailure> = {}): ScheduledFailure => ({ id, draftId: 4, subject: "Hi", message: "Its conversation is gone", at: 1, ...over });

function events() {
  const handlers = new Map<string, (x: unknown) => void>();
  const calls: [string, unknown][] = [];
  const rpc = {
    call: vi.fn(async (m: string, p: unknown) => (calls.push([m, p]), m === "scheduled.list" ? { items: [], failed: [failure("a")] } : { ok: true })),
    on: (e: string, fn: (x: unknown) => void) => (handlers.set(e, fn), () => handlers.delete(e)),
  } as unknown as RpcLike;
  return { rpc, calls, push: (e: string, x: unknown) => handlers.get(e)?.(x) };
}

describe("a send that couldn't go (Astra's step 4 review, 8; plan 449, Codex 9)", () => {
  it("is said once each, one at a time, each acknowledged once its notice has gone", async () => {
    const t = events();
    const shown: string[] = [];
    const gone: (() => void)[] = [];
    watchScheduledFailures(t.rpc, (f) => (shown.push(f.id), new Promise<void>((r) => gone.push(r))));
    await vi.waitFor(() => expect(shown).toEqual(["a"]));
    t.push("scheduled", { items: [], failed: [failure("a"), failure("b")] });
    await Promise.resolve();
    // b waits for a's notice to go
    expect(shown).toEqual(["a"]);
    expect(t.calls.filter((c) => c[0] === "scheduled.ackFailed")).toEqual([]);
    gone[0]!();
    await vi.waitFor(() => expect(shown).toEqual(["a", "b"]));
    expect(t.calls.filter((c) => c[0] === "scheduled.ackFailed").map((c) => c[1])).toEqual([{ ids: ["a"] }]);
    gone[1]!();
    await vi.waitFor(() => expect(t.calls.filter((c) => c[0] === "scheduled.ackFailed").map((c) => c[1])).toEqual([{ ids: ["a"] }, { ids: ["b"] }]));
  });

  it("someone replying first is the condition's word, not a failure; a failure says why", () => {
    expect(failureText(failure("r", { kind: "replied", message: "Ana replied, so your follow-up wasn’t sent. It’s in Drafts." }))).toEqual({ text: "Ana replied, so your follow-up wasn’t sent. It’s in Drafts.", error: false });
    expect(failureText(failure("f"))).toEqual({ text: "Couldn’t send “Hi” as scheduled. It’s back in your drafts. Its conversation is gone", error: true });
  });

  it("a queued send that failed, may not have gone, or waits for sign-in is said once each; other ops say nothing", () => {
    const t = events();
    const said: [string, boolean][] = [];
    watchSendOps(t.rpc, (text, error) => said.push([text, error]));
    const op = (over: Partial<OpInfo>): OpInfo => ({ id: "o1", accountId: 1, kind: "send", state: "pending", attempts: 0, lastError: null, createdAt: 1, summary: "Send “Hi”", ...over });
    t.push("op", op({ kind: "move", state: "failed" }));
    t.push("op", op({ awaitingAuth: true }));
    t.push("op", op({ id: "o2", awaitingAuth: true }));
    t.push("op", op({ state: "failed", lastError: "Mailbox full." }));
    t.push("op", op({ state: "failed", lastError: "Mailbox full." }));
    t.push("op", op({ id: "o3", state: "unknown" }));
    expect(said).toEqual([
      ["A message is waiting for you to sign in to its account again. Sign in from Settings.", false],
      ["Couldn’t send: Send “Hi” Mailbox full.", true],
      ["Not sure it was sent: Send “Hi” Check Sent before trying again.", true],
    ]);
  });
});
