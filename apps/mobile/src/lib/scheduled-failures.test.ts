import type { RpcLike } from "@terno/client/rpc";
import type { OpInfo, ScheduledFailure } from "@terno/core/rpc";
import { describe, expect, it, vi } from "vitest";
import { failureText, noticeQueue, watchScheduledFailures, watchSendOps, type Notice } from "./scheduled-failures";

const failure = (id: string, over: Partial<ScheduledFailure> = {}): ScheduledFailure => ({ id, draftId: 4, subject: "Hi", message: "Its conversation is gone", at: 1, ...over });

function events() {
  const handlers = new Map<string, (x: unknown) => void>();
  const calls: [string, unknown][] = [];
  const rpc = {
    call: vi.fn(async (m: string, p: unknown) => (calls.push([m, p]), m === "scheduled.list" ? { items: [], failed: [failure("a")] } : m === "ops.list" ? [] : { ok: true })),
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
    watchSendOps(t.rpc, (text, error) => void said.push([text, error]), new Set<string>());
    const op = (over: Partial<OpInfo>): OpInfo => ({ id: "o1", accountId: 1, kind: "send", state: "pending", attempts: 0, lastError: null, createdAt: 1, summary: "Send “Hi”", ...over });
    t.push("op", op({ kind: "move", state: "failed" }));
    t.push("op", op({ awaitingAuth: true }));
    t.push("op", op({ id: "o2", awaitingAuth: true }));
    t.push("op", op({ state: "failed", lastError: "Mailbox full." }));
    t.push("op", op({ state: "failed", lastError: "Mailbox full." }));
    t.push("op", op({ id: "o3", state: "unknown" }));
    t.push("op", op({ id: "o4", state: "unknown", nativeSmtp: true }));
    expect(said).toEqual([
      ["A message is waiting for you to sign in to its account again. Sign in from Settings.", false],
      ["Couldn’t send: Send “Hi” Mailbox full.", true],
      ["Not sure it was sent: Send “Hi” Check Sent before trying again.", true],
      ["Not sure it was sent: Send “Hi” Delivery is uncertain. Check with the sending provider before sending another copy.", true],
    ]);
  });

  it("Codex review 3: what ended while nobody listened (a background check, a quit's recovery) is read at start, once ever, from the last week only", async () => {
    const NOW = 50 * 86_400_000;
    const op = (over: Partial<OpInfo>): OpInfo => ({ id: "o1", accountId: 1, kind: "send", state: "failed", attempts: 1, lastError: null, createdAt: NOW - 3_600_000, summary: "Send “Hi”", ...over });
    const listed = [op({}), op({ id: "o2", state: "unknown" }), op({ id: "old", createdAt: NOW - 8 * 86_400_000 }), op({ id: "seen" }), op({ id: "ok", state: "succeeded" })];
    const handlers = new Map<string, (x: unknown) => void>();
    const rpc = { call: vi.fn(async () => listed), on: (e: string, fn: (x: unknown) => void) => (handlers.set(e, fn), () => handlers.delete(e)) } as unknown as RpcLike;
    const said: string[] = [];
    const kept = new Set(["seen"]);
    watchSendOps(rpc, (text) => void said.push(text), kept, () => NOW);
    await vi.waitFor(() => expect(said).toHaveLength(2));
    expect(said[0]).toMatch(/^Couldn’t send/);
    expect(said[1]).toMatch(/^Not sure it was sent/);
    expect([...kept].sort()).toEqual(["o1", "o2", "seen"]);
    // the event for one already read says nothing again
    handlers.get("op")!(op({}));
    expect(said).toHaveLength(2);
  });
});

describe("plan 449 (Codex review 8): send notices one at a time, each until it was seen", () => {
  it("one that went unseen is shown again, a few times at most; the next waits for it", async () => {
    const shown: string[] = [];
    const answers: ("seen" | "replaced")[] = ["replaced", "seen", "replaced", "replaced", "replaced"];
    const say = noticeQueue(async (n: Notice) => (shown.push(n.text), answers.shift()!));
    const a = say({ text: "a", error: true });
    const b = say({ text: "b", error: false });
    await a;
    await b;
    expect(shown).toEqual(["a", "a", "b", "b", "b"]);
  });
});
