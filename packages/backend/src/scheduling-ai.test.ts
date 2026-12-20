import type { SchedulingInput } from "@terno/ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SchedulingAi } from "./scheduling-ai";

afterEach(() => vi.restoreAllMocks());

const INPUT: SchedulingInput = { subject: "Shoot", zone: "America/Mexico_City", events: [], messages: [] };
const tick = () => new Promise((r) => setTimeout(r, 0));

/** A backend whose model answers only when it's stopped, and whose switches are `on`. */
function setup(on: Set<number>, o: { local?: boolean; fails?: boolean } = {}) {
  const asked: AbortSignal[] = [];
  const tasks: { foreground?: boolean }[] = [];
  /** each window's requests, stopped when it closes */
  const windows = new Map<string, AbortController>();
  const windowOf = (id: string) => windows.get(id) ?? windows.set(id, new AbortController()).get(id)!;
  vi.spyOn(SchedulingAi.prototype, "allowed").mockImplementation(async (id) => on.has(id));
  const readScheduling = vi.fn((_input: SchedulingInput, signal: AbortSignal) => {
    asked.push(signal);
    if (o.fails) return Promise.reject(new Error("refused"));
    return new Promise<null>((_, reject) => signal.addEventListener("abort", () => setTimeout(() => reject(signal.reason), 5)));
  });
  const b = {
    now: () => 0,
    aiService: { begin: (_: string, clientId: string) => ({ signal: windowOf(clientId).signal, release() {} }), reroutes: () => new AbortController().signal, forTask: async (_: string, t: { foreground?: boolean }) => (tasks.push(t), { readScheduling }), modelFor: async () => ({ model: "m", local: o.local === true }) },
    writing: { underPermission: (_: number, signal: AbortSignal) => ({ signal, done() {} }) },
  };
  return { ai: new SchedulingAi(b as unknown as ConstructorParameters<typeof SchedulingAi>[0]), asked, readScheduling, tasks, close: (id: string) => windowOf(id).abort() };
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
});
