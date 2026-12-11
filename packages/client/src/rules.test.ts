import type { FilterRule } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { applyAsShown, applyRule, setRuleEnabled, turnRulesOff } from "./rules";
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

  it("applies only what was shown: counted again first, more than shown asks again (Astra's review, 3)", async () => {
    const rule: FilterRule = { match: "all", conditions: [{ field: "from", op: "contains", value: "uber" }], actions: [{ type: "archive" }] };
    let count = 4;
    const call = vi.fn(async (method: string) => (method === "filters.preview" ? { count, sample: [] } : { matchedMessages: count, affectedThreads: count }));
    const rpc = { call, on: () => () => {} } as unknown as RpcLike;
    const confirm = vi.fn(async () => false);
    // as shown: no second question
    expect(await applyAsShown(rpc, { id: 5, rule }, 4, confirm)).toEqual({ ok: true, text: "Rule applied to 4 conversations" });
    expect(confirm).not.toHaveBeenCalled();
    expect(call).toHaveBeenCalledWith("filters.preview", { rule, limit: 0 });
    // more mail since: asked with the new count; a no applies nothing
    count = 900;
    call.mockClear();
    expect(await applyAsShown(rpc, { id: 5, rule }, 4, confirm)).toBeNull();
    expect(confirm).toHaveBeenCalledWith(900);
    expect(call.mock.calls.map((c) => c[0])).toEqual(["filters.preview"]);
    // a yes applies
    confirm.mockResolvedValueOnce(true);
    expect(await applyAsShown(rpc, { id: 5, rule }, 4, confirm)).toEqual({ ok: true, text: "Rule applied to 900 conversations" });
    // none shown (not counted yet): the count is said before anything runs
    confirm.mockClear();
    expect(await applyAsShown(rpc, { id: 5, rule }, null, confirm)).toBeNull();
    expect(confirm).toHaveBeenCalledWith(900);
    // fewer than shown: runs
    count = 2;
    confirm.mockClear();
    expect((await applyAsShown(rpc, { id: 5, rule }, 4, confirm))?.ok).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    // no count to be had: nothing runs
    const failing = { call: async () => Promise.reject(new Error("busy")), on: () => () => {} } as unknown as RpcLike;
    expect(await applyAsShown(failing, { id: 5, rule }, 4, confirm)).toEqual({ ok: false, text: "Couldn’t apply the rule: busy" });
  });
});
