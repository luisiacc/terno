/** Plan 320 §1.3, §11 "The task layer": a structured task through the call cache's hook. */
import { describe, expect, it, vi } from "vitest";
import { canonicalRequest } from "./canonical";
import { firstRequest } from "./ladder";
import type { CallShare, ShareOutcome } from "./share";
import { createAi } from "./tasks";
import { AiError, type CompletionRequest, type ModelTransport, type ProviderConfig } from "./types";

// passed through, so one test can make it throw as z.toJSONSchema does for a schema JSON Schema can't express
vi.mock("./canonical", async (original) => {
  const m = await original<typeof import("./canonical")>();
  return { ...m, canonicalRequest: vi.fn(m.canonicalRequest) };
});

const config: ProviderConfig = { id: "openai", model: "gpt-test", apiKey: "k", fetch, timeoutMs: 1000, maxRetries: 0 };
const input = { labels: ["work", "home"] as const, items: [{ id: "1", text: "the invoice" }], instructions: "" };
const answer = (label: "work" | "home") => JSON.stringify({ results: [{ id: "1", label, confidence: 0.9 }] });

/** a transport that answers with `replies` in turn and records what it was sent */
function scripted(...replies: (string | Error)[]): ModelTransport & { sent: CompletionRequest[] } {
  const sent: CompletionRequest[] = [];
  return {
    sent,
    complete: async (req) => {
      sent.push(req);
      const next = replies.shift();
      if (next instanceof Error) throw next;
      return { text: next ?? answer("work"), stop: "end" };
    },
  };
}

function hook(outcome: ShareOutcome | (() => Promise<ShareOutcome>), may = true) {
  const share = {
    obtain: vi.fn(async (_request: string) => (typeof outcome === "function" ? outcome() : outcome)),
    mayApply: vi.fn(async () => may),
  } satisfies CallShare;
  return share;
}

const granted = () => ({ kind: "granted" as const, publish: vi.fn<(text: string) => void>(), release: vi.fn<() => void>() });

describe("the call cache in createAi's run", () => {
  it("a hit is checked and used without the transport", async () => {
    const t = scripted();
    const share = hook({ kind: "hit", text: answer("home") });
    const out = await createAi(config, { transport: t, share }).classify(input);
    expect(out).toEqual([{ id: "1", label: "home", confidence: 0.9 }]);
    expect(t.sent).toHaveLength(0);
    expect(share.mayApply).toHaveBeenCalledOnce();
  });

  it("the key's request is exactly the first request sent", async () => {
    const t = scripted();
    const share = hook({ kind: "unshared" });
    await createAi(config, { transport: t, share }).classify(input);
    const { signal: _s, ...sent } = t.sent[0]!;
    expect(share.obtain.mock.calls[0]![0]).toBe(canonicalRequest(sent as ReturnType<typeof firstRequest>));
  });

  it("a hit its check refuses falls back to the model", async () => {
    const t = scripted(answer("work"));
    const share = hook({ kind: "hit", text: '{"results":[{"id":"9","label":"work","confidence":1}]}' });
    expect(await createAi(config, { transport: t, share }).classify(input)).toEqual([{ id: "1", label: "work", confidence: 0.9 }]);
    expect(t.sent).toHaveLength(1);
    expect(share.mayApply).not.toHaveBeenCalled();
  });

  it("a hit the last look refuses ends the task as cancelled, never a model call", async () => {
    const t = scripted();
    const share = hook({ kind: "hit", text: answer("home") }, false);
    await expect(createAi(config, { transport: t, share }).classify(input)).rejects.toMatchObject({ kind: "cancelled" });
    expect(t.sent).toHaveLength(0);
  });

  it("a grant publishes only the accepted text, after a repair", async () => {
    const t = scripted("not json", answer("home"));
    const g = granted();
    await createAi(config, { transport: t, share: hook(g) }).classify(input);
    expect(g.publish).toHaveBeenCalledExactlyOnceWith(answer("home"));
    expect(g.release).not.toHaveBeenCalled();
  });

  it("a grant is released, never published, when the call fails or downgrades", async () => {
    const failed = granted();
    await expect(createAi(config, { transport: scripted(new AiError("down", "unavailable")), share: hook(failed) }).classify(input)).rejects.toThrow();
    expect(failed.release).toHaveBeenCalledOnce();
    expect(failed.publish).not.toHaveBeenCalled();

    const downgraded = granted();
    const t = scripted(new AiError("no schema", "unsupported"), answer("home"));
    await createAi({ ...config, capabilities: { output: "json_schema", contextTokens: null, embeddings: false, probedAt: null } }, { transport: t, share: hook(downgraded) }).classify(input);
    expect(t.sent.map((r) => r.output)).toEqual(["json_schema", "json_object"]);
    expect(downgraded.release).toHaveBeenCalledOnce();
    expect(downgraded.publish).not.toHaveBeenCalled();
  });

  it("without a hook nothing looks up; a schema JSON Schema can't express is unshared", async () => {
    const t = scripted();
    await createAi(config, { transport: t }).classify(input);
    expect(t.sent).toHaveLength(1);

    const share = hook({ kind: "hit", text: "{}" });
    vi.mocked(canonicalRequest).mockImplementationOnce(() => {
      throw new Error("Date cannot be represented in JSON Schema");
    });
    expect(await createAi(config, { transport: scripted(), share }).classify(input)).toHaveLength(1);
    expect(share.obtain).not.toHaveBeenCalled();
  });

  it("the deadline starts after sharing: a long wait then a slow call doesn't time out", async () => {
    vi.useFakeTimers();
    try {
      const t: ModelTransport = { complete: (req) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve({ text: answer("work"), stop: "end" }), 90_000);
        req.signal.addEventListener("abort", () => (clearTimeout(timer), reject(req.signal.reason)));
      }) };
      const g = granted();
      const share = hook(() => new Promise((resolve) => setTimeout(() => resolve(g), 120_000)));
      const out = createAi(config, { transport: t, share, deadlineMs: 100_000 }).classify(input);
      await vi.advanceTimersByTimeAsync(120_000 + 90_000);
      await expect(out).resolves.toHaveLength(1);
      expect(g.publish).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("plan 381: a task waits for the front before the call cache and its deadline", () => {
  it("nothing is leased or timed while held; once ready, the task runs with its whole deadline", async () => {
    vi.useFakeTimers();
    try {
      let open!: () => void;
      const front = new Promise<void>((resolve) => (open = resolve));
      const t = scripted();
      const share = hook(granted());
      const out = createAi(config, { transport: t, share, deadlineMs: 100_000, ready: () => front }).classify(input);
      await vi.advanceTimersByTimeAsync(300_000);
      expect(share.obtain).not.toHaveBeenCalled();
      expect(t.sent).toHaveLength(0);
      open();
      await expect(out).resolves.toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("an abort while held is a cancel, with no request", async () => {
    const t = scripted();
    const stop = new AbortController();
    const ready = (signal: AbortSignal | undefined) => new Promise<void>((_resolve, reject) => signal?.addEventListener("abort", () => reject(signal.reason)));
    const out = createAi(config, { transport: t, ready }).classify(input, stop.signal);
    stop.abort();
    await expect(out).rejects.toMatchObject({ kind: "cancelled" });
    expect(t.sent).toHaveLength(0);
  });
});
