import { RpcError } from "@terno/core/rpc";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { applyRule, setRuleEnabled, turnRulesOff } from "./rules";
import type { RpcLike } from "./rpc";

describe("Rules' acts (plan 382 §3)", () => {
  beforeAll(() => setLocale("en", en));

  it("turns off only the enabled ones, and asks nothing when none is on (Neon's review, 10)", async () => {
    const call = vi.fn(async () => ({ changed: 2, filterUndo: 7 }));
    const rpc = { call } as unknown as RpcLike;
    expect(await turnRulesOff(rpc, [{ id: 1, enabled: true }, { id: 2, enabled: false }, { id: 3, enabled: true }])).toEqual({ changed: 2, filterUndo: 7, error: null });
    expect(call).toHaveBeenCalledWith("filters.setEnabled", { ids: [1, 3], enabled: false });
    call.mockClear();
    expect(await turnRulesOff(rpc, [{ id: 2, enabled: false }])).toEqual({ changed: 0, filterUndo: null, error: null });
    expect(call).not.toHaveBeenCalled();
  });

  it("keeps the Undo of what it turned off before failing partway (Astra's review, 14)", async () => {
    const partial = { call: async () => Promise.reject(new RpcError("INTERNAL", "disk full", { filterUndo: 9 })) } as unknown as RpcLike;
    expect(await turnRulesOff(partial, [{ id: 1, enabled: true }])).toEqual({ changed: 0, filterUndo: 9, error: "disk full" });
    const none = { call: async () => Promise.reject(new RpcError("INTERNAL", "disk full")) } as unknown as RpcLike;
    expect(await turnRulesOff(none, [{ id: 1, enabled: true }])).toEqual({ changed: 0, filterUndo: null, error: "disk full" });
  });

  it("turns one rule on or off by its id alone, never writing the list's copy of it back (Astra's review, 4)", async () => {
    const call = vi.fn(async () => ({ changed: 1, filterUndo: 3 }));
    await setRuleEnabled({ call } as unknown as RpcLike, 4, false);
    expect(call).toHaveBeenCalledWith("filters.setEnabled", { ids: [4], enabled: false });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("applies as a job: hears its own progress only, and says what it changed or how far it got", async () => {
    const listeners = new Set<(p: { jobId: string; done: number; total: number }) => void>();
    let asked: { id: number; jobId: string } | null = null;
    const rpc = {
      on: (_: string, l: (p: { jobId: string; done: number; total: number }) => void) => (listeners.add(l), () => listeners.delete(l)),
      call: vi.fn(async (_: string, p: { id: number; jobId: string }) => {
        asked = p;
        for (const l of listeners) {
          l({ jobId: "other", done: 9, total: 9 });
          l({ jobId: p.jobId, done: 1, total: 4 });
        }
        return { matchedMessages: 3, affectedThreads: 2 };
      }),
    } as unknown as RpcLike;
    const heard: number[][] = [];
    expect(await applyRule(rpc, 5, (done, total) => heard.push([done, total]))).toEqual({ ok: true, text: "Rule applied to 2 conversations" });
    expect(asked!.id).toBe(5);
    expect(heard).toEqual([[1, 4]]);
    expect(listeners.size).toBe(0);
    const failing = { on: () => () => {}, call: async () => Promise.reject(new RpcError("INTERNAL", "disk full", { affectedThreads: 3 })) } as unknown as RpcLike;
    expect(await applyRule(failing, 5)).toEqual({ ok: false, text: "Applied to 3 conversations, then stopped: disk full" });
  });
});
