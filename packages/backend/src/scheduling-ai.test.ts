import type { SchedulingInput } from "@terno/ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SchedulingAi } from "./scheduling-ai";

afterEach(() => vi.restoreAllMocks());

const INPUT: SchedulingInput = { subject: "Shoot", zone: "America/Mexico_City", events: [], messages: [] };
const tick = () => new Promise((r) => setTimeout(r, 0));

/** A backend whose model answers only when it's stopped, and whose switches are `on`. */
function setup(on: Set<number>, o: { local?: boolean; fails?: boolean; failNow?: { fail: () => void } } = {}) {
  const asked: AbortSignal[] = [];
  const tasks: { foreground?: boolean }[] = [];
  /** each window's requests under way, stopped when it closes, as the service's are: one begun after that runs */
  const windows = new Map<string, Set<AbortController>>();
  const begin = (clientId: string) => {
    const c = new AbortController();
    const mine = windows.get(clientId) ?? windows.set(clientId, new Set()).get(clientId)!;
    mine.add(c);
    return { signal: c.signal, release: () => void mine.delete(c) };
  };
  vi.spyOn(SchedulingAi.prototype, "allowed").mockImplementation(async (id) => on.has(id));
  const readScheduling = vi.fn((_input: SchedulingInput, signal: AbortSignal) => {
    asked.push(signal);
    if (o.fails) return Promise.reject(new Error("refused"));
    return new Promise<null>((_, reject) => {
      signal.addEventListener("abort", () => setTimeout(() => reject(signal.reason), 5));
      // the first one asked fails when told to, as a deadline or the provider would
      if (o.failNow && asked.length === 1) o.failNow.fail = () => reject(new Error("timed out"));
    });
  });
  const b = {
    now: () => 0,
    aiService: { begin: (_: string, clientId: string) => begin(clientId), reroutes: () => new AbortController().signal, forTask: async (_: string, t: { foreground?: boolean }) => (tasks.push(t), { readScheduling }), modelFor: async () => ({ model: "m", local: o.local === true }) },
    writing: { underPermission: (_: number, signal: AbortSignal) => ({ signal, done() {} }) },
  };
  return { ai: new SchedulingAi(b as unknown as ConstructorParameters<typeof SchedulingAi>[0]), asked, readScheduling, tasks, close: (id: string) => windows.get(id)?.forEach((c) => c.abort()) };
}

describe("the AI reading of an unclear email (plan 514)", () => {
  it("asks nothing when a switch it's told of was turned off before the request was listening (Astra's review)", async () => {
    const { ai, readScheduling } = setup(new Set([1]));
    await ai.read({ accountId: 1, accounts: [1, 2], key: "a", input: INPUT }, "window");
    expect(readScheduling).not.toHaveBeenCalled();
    expect(ai.reading("a")).toBeUndefined();
    expect(ai.gaveUp("a")).toBe(false);
  });

  it("never runs more than two at once, while the one it stopped is still settling (Astra's review)", async () => {
    const { ai, asked } = setup(new Set([1]));
    for (const key of ["a", "b", "c", "d"]) void ai.read({ accountId: 1, accounts: [1], key, input: INPUT }, "window");
    await tick();
    expect(asked.filter((s) => !s.aborted)).toHaveLength(2);
    await new Promise((r) => setTimeout(r, 20));
  });
});

describe("an early read of mail just arrived (plan 519)", () => {
  const request = (key: string) => ({ accountId: 1, accounts: [1], key, input: INPUT });
  const settle = () => new Promise((r) => setTimeout(r, 20));

  it("runs as a background task, and never on a local server", async () => {
    const { ai, tasks } = setup(new Set([1]));
    void ai.read(request("a"), "window", true);
    await tick();
    expect(tasks).toEqual([{ foreground: false }]);
    const local = setup(new Set([1]), { local: true });
    await local.ai.read(request("a"), "window", true);
    expect(local.readScheduling).not.toHaveBeenCalled();
  });

  it("is skipped when two run, and gives way first to a read on open (Astra's review)", async () => {
    const { ai, asked } = setup(new Set([1]));
    void ai.read(request("open"), "window");
    void ai.read(request("early"), "window", true);
    await tick();
    await ai.read(request("skipped"), "window", true);
    expect(asked).toHaveLength(2);
    void ai.read(request("opened"), "window");
    await tick();
    // the early one stopped, the one on screen kept
    expect(asked.map((s) => s.aborted)).toEqual([false, true, false]);
    await settle();
  });

  it("joined by a read on open, it no longer gives way first", async () => {
    const { ai, asked } = setup(new Set([1]));
    void ai.read(request("open"), "window");
    void ai.read(request("a"), "window", true);
    void ai.read(request("a"), "window");
    await tick();
    void ai.read(request("b"), "window");
    await tick();
    expect(asked.map((s) => s.aborted)).toEqual([true, false, false]);
    await settle();
  });

  it("joined and then stopped by the window that began it, the read on open asks itself (Astra's review)", async () => {
    const { ai, asked, close } = setup(new Set([1]));
    void ai.read(request("a"), "other", true);
    void ai.read(request("a"), "window");
    await tick();
    close("other");
    await settle();
    expect(asked).toHaveLength(2);
    expect(asked[1]!.aborted).toBe(false);
  });

  it("keeps no failure of its own against the read on open (Astra's review)", async () => {
    const early = setup(new Set([1]), { fails: true });
    await early.ai.read(request("a"), "window", true);
    expect(early.ai.gaveUp("a")).toBe(false);
    await early.ai.read(request("a"), "window");
    expect(early.ai.gaveUp("a")).toBe(true);
  });

  it("a read on open that joins a guess which fails asks again itself, in the foreground (Astra's review)", async () => {
    const failNow = { fail: () => {} };
    const { ai, asked, tasks } = setup(new Set([1]), { failNow });
    void ai.read(request("a"), "other", true);
    const opened = ai.read(request("a"), "window");
    await tick();
    failNow.fail();
    await tick();
    await tick();
    expect(asked).toHaveLength(2);
    expect(tasks).toEqual([{ foreground: false }, { foreground: true }]);
    expect(ai.gaveUp("a")).toBe(false);
    void opened;
    await settle();
  });

  it("joined, then given way to a newer conversation: nothing waiting on it asks again (Astra's review)", async () => {
    const { ai, asked } = setup(new Set([1]));
    void ai.read(request("a"), "other", true);
    void ai.read(request("a"), "window");
    void ai.read(request("b"), "window");
    await tick();
    void ai.read(request("c"), "window");
    await settle();
    // a gave way (b and c came after it), and isn't asked again
    expect(asked).toHaveLength(3);
    expect(asked.filter((s) => s.aborted)).toHaveLength(1);
  });

  it("joined by a window that has closed, nothing is asked again for it (Astra's review)", async () => {
    const { ai, asked, close } = setup(new Set([1]));
    void ai.read(request("a"), "other", true);
    void ai.read(request("a"), "window");
    await tick();
    close("window");
    close("other");
    await settle();
    expect(asked).toHaveLength(1);
  });
});
