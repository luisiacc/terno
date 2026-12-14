import { describe, expect, it } from "vitest";
import { NET_WORDS, PASSES_KEPT, SyncTrace } from "./sync-trace";

describe("plan 451: the sync trace", () => {
  it("keeps the last network words and passes, oldest first out", () => {
    let now = 0;
    const trace = new SyncTrace(() => now);
    for (let i = 0; i < NET_WORDS + 5; i++) trace.network(i % 2 === 0, "wake");
    expect(trace.snapshot().network).toHaveLength(NET_WORDS);
    expect(trace.snapshot().network[0]).toEqual({ at: 0, online: false, reason: "wake" });
    for (let i = 0; i < PASSES_KEPT + 3; i++) {
      now = i;
      const pass = trace.begin(1, false);
      pass.say("ok");
      pass.settle(false);
    }
    const passes = trace.snapshot().accounts.get(1)!.passes;
    expect(passes).toHaveLength(PASSES_KEPT);
    expect(passes[0]!.startedAt).toBe(3);
  });

  it("a pass that said its outcome still shows running until its run settles, then is done once", () => {
    let now = 10;
    const trace = new SyncTrace(() => now);
    const pass = trace.begin(1, false);
    expect(trace.snapshot().accounts.get(1)!.running).toEqual([{ startedAt: 10, step: "waiting", stepAt: 10, quick: false, said: null }]);
    now = 20;
    pass.step("mail");
    pass.say("retry");
    pass.say("ok");
    // the outcome is said, but whatever follows it (resuming ops, a status write) may still hang: it's running
    expect(trace.snapshot().accounts.get(1)!.running[0]).toMatchObject({ step: "mail", stepAt: 20, said: "retry" });
    now = 30;
    pass.settle(false);
    pass.settle(true);
    expect(trace.snapshot().accounts.get(1)).toEqual({ running: [], passes: [{ startedAt: 10, endedAt: 30, step: "mail", outcome: "retry", quick: false }] });
  });

  it("a run that ends unsaid is settled: threw (even after an outcome), skipped before its mail, stale after", () => {
    const trace = new SyncTrace(() => 0);
    const said = trace.begin(1, false);
    said.say("ok");
    said.settle(true);
    const early = trace.begin(1, true);
    early.step("provider");
    early.settle(false);
    const late = trace.begin(1, false);
    late.step("finishing");
    late.settle(false);
    trace.refused(1, "paused", false);
    expect(trace.snapshot().accounts.get(1)!.passes.map((p) => p.outcome)).toEqual(["threw", "skipped", "stale", "paused"]);
  });

  it("a pass queued behind a running one shows beside it", () => {
    const trace = new SyncTrace(() => 0);
    const first = trace.begin(1, false);
    first.step("mail");
    const queued = trace.begin(1, false);
    expect(trace.snapshot().accounts.get(1)!.running.map((p) => p.step)).toEqual(["mail", "waiting"]);
    first.settle(false);
    expect(trace.snapshot().accounts.get(1)!.running.map((p) => p.step)).toEqual(["waiting"]);
    queued.settle(false);
  });

  it("Codex critique 8: a removed account's pass that ends late brings nothing back", () => {
    const trace = new SyncTrace(() => 0);
    const pass = trace.begin(1, false);
    pass.step("mail");
    trace.forget(1);
    pass.say("ok");
    pass.settle(false);
    expect(trace.snapshot().accounts.has(1)).toBe(false);
    // a new pass of an account with that id starts clean
    trace.begin(1, false).settle(false);
    expect(trace.snapshot().accounts.get(1)!.passes).toHaveLength(1);
  });
});
