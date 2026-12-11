import type { Filter } from "@terno/core";
import { describe, expect, it } from "vitest";
import { ruleEdit } from "./rule-edit";

describe("the rule being edited (plan 382 §3)", () => {
  it("opens a saved one as loaded, edits its conditions, and never drops the last", () => {
    const f = { id: 4, name: "Bills", enabled: true, source: "manual", auto: true, hits: 0, rule: { match: "all", conditions: [{ field: "from", op: "contains", value: "bank" }], actions: [{ type: "archive" }] } } as unknown as Filter;
    ruleEdit.start(f);
    expect(ruleEdit.get()).toMatchObject({ id: 4, loaded: { name: "Bills", auto: true } });
    expect(ruleEdit.addCondition(1)).toBe(1);
    ruleEdit.condition(1, { field: "subject", op: "contains", value: "invoice" });
    expect(ruleEdit.get()!.rule.conditions).toHaveLength(2);
    ruleEdit.removeCondition(0);
    ruleEdit.removeCondition(0);
    expect(ruleEdit.get()!.rule.conditions).toEqual([{ field: "subject", op: "contains", value: "invoice" }]);
    ruleEdit.start(null);
    expect(ruleEdit.get()).toMatchObject({ name: "", source: "manual", enabled: true });
    expect(ruleEdit.get()!.id).toBeUndefined();
    ruleEdit.end();
    expect(ruleEdit.get()).toBeNull();
  });
});
