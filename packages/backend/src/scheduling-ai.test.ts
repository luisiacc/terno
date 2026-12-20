import type { SchedulingInput } from "@terno/ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SchedulingAi } from "./scheduling-ai";

afterEach(() => vi.restoreAllMocks());

const INPUT: SchedulingInput = { subject: "Shoot", zone: "America/Mexico_City", events: [], messages: [] };
const tick = () => new Promise((r) => setTimeout(r, 0));

/** A backend whose model answers only when it's stopped, and whose switches are `on`. */
function setup(on: Set<number>) {
  const asked: AbortSignal[] = [];
  vi.spyOn(SchedulingAi.prototype, "allowed").mockImplementation(async (id) => on.has(id));
  const readScheduling = vi.fn((_input: SchedulingInput, signal: AbortSignal) => {
    asked.push(signal);
    return new Promise<null>((_, reject) => signal.addEventListener("abort", () => setTimeout(() => reject(signal.reason), 5)));
  });
  const b = {
    now: () => 0,
    aiService: { begin: () => ({ signal: new AbortController().signal, release() {} }), reroutes: () => new AbortController().signal, forTask: async () => ({ readScheduling }) },
    writing: { underPermission: (_: number, signal: AbortSignal) => ({ signal, done() {} }) },
  };
  return { ai: new SchedulingAi(b as unknown as ConstructorParameters<typeof SchedulingAi>[0]), asked, readScheduling };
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
