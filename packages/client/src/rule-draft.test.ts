import type { FilterRule } from "@terno/core";
import { expect, it } from "vitest";
import { adoptsAuto, applyAsksFirst, categoryOf, checkRule, defaultCondition, emptyRule, folderOf, opChoices, patternProblem, ruleName, setCategoryAction, setFolderAction, toggleAction } from "./rule-draft";

it("starts a field's condition as the builder does", () => {
  expect(defaultCondition("hasAttachment", 3)).toEqual({ field: "hasAttachment", op: "is", value: true });
  expect(defaultCondition("account", 3)).toEqual({ field: "account", op: "is", value: 3 });
  expect(defaultCondition("ageDays", 3)).toEqual({ field: "ageDays", op: "gt", value: 30 });
  expect(defaultCondition("opening", 3)).toEqual({ field: "opening", op: "matches", value: "" });
  expect(defaultCondition("subject", 3)).toEqual({ field: "subject", op: "contains", value: "" });
});

it("offers each field its operators: patterns only where allowed, no 'not' for mentions, an age's 'not' only when held", () => {
  const values = (c: Parameters<typeof opChoices>[0]) => opChoices(c).map((o) => o.value);
  expect(values({ field: "body", op: "contains", value: "" })).not.toContain("matches");
  expect(values({ field: "subject", op: "contains", value: "" })).toContain("not:matches");
  expect(values({ field: "text", op: "contains", value: "" })).toEqual(["contains"]);
  expect(values({ field: "ageDays", op: "gt", value: 3 })).toEqual(["gt", "lt"]);
  expect(values({ field: "ageDays", op: "gt", value: 3, negate: true })).toEqual(["gt", "lt", "not:gt", "not:lt"]);
});

it("keeps one place for the mail: Archive, Delete, Spam and a folder exclude each other; the rest stack", () => {
  let rule: FilterRule = emptyRule();
  rule = toggleAction(rule, "markRead");
  rule = toggleAction(rule, "trash");
  expect(rule.actions.map((a) => a.type)).toEqual(["markRead", "trash"]);
  rule = setFolderAction(rule, { accountId: 1, folder: "Receipts" });
  expect(rule.actions.map((a) => a.type)).toEqual(["markRead", "moveToFolder"]);
  expect(folderOf(rule)).toEqual({ accountId: 1, folder: "Receipts" });
  rule = toggleAction(rule, "archive");
  expect(folderOf(rule)).toBeNull();
  rule = toggleAction(rule, "markRead");
  expect(rule.actions.map((a) => a.type)).toEqual(["archive"]);
  rule = setCategoryAction(rule, 4);
  rule = setCategoryAction(rule, 5);
  expect(categoryOf(rule)).toBe(5);
  expect(categoryOf(setCategoryAction(rule, null))).toBeNull();
});

it("says what keeps a rule from saving, and a pattern's problem as it's typed", () => {
  expect(checkRule(emptyRule())).toMatchObject({ ok: false });
  const ok = checkRule({ ...emptyRule(), conditions: [{ field: "from", op: "contains", value: "uber" }] });
  expect(ok.ok).toBe(true);
  expect(patternProblem({ field: "subject", op: "matches", value: "" })).toBeNull();
  expect(patternProblem({ field: "subject", op: "matches", value: "(unclosed" })).toBe("filters.invalid.pattern.syntax");
  expect(patternProblem({ field: "subject", op: "contains", value: "(unclosed" })).toBeNull();
});

it("names a rule by its first condition when none is typed; an edited automatic rule becomes yours", () => {
  const rule: FilterRule = { match: "all", conditions: [{ field: "fromDomain", op: "equals", value: "uber.com" }], actions: [{ type: "archive" }] };
  expect(ruleName("  ", rule)).toContain("uber.com");
  expect(ruleName(" Rides ", rule)).toBe("Rides");
  const auto = { name: "Uber", rule, auto: true };
  expect(adoptsAuto(auto, "Uber", { ...rule })).toBe(false);
  expect(adoptsAuto(auto, "Rides", rule)).toBe(true);
  expect(adoptsAuto({ ...auto, auto: false }, "Rides", rule)).toBe(false);
});

it("asks before applying a rule for everything, a large one, or one not counted yet", () => {
  const rule: FilterRule = { match: "all", conditions: [{ field: "from", op: "contains", value: "uber" }], actions: [{ type: "archive" }] };
  expect(applyAsksFirst(rule, 12)).toBe(false);
  expect(applyAsksFirst(rule, null)).toBe(true);
  expect(applyAsksFirst(rule, 500)).toBe(true);
  expect(applyAsksFirst({ ...rule, conditions: [{ field: "listId", op: "matches", value: ".+" }] }, 3)).toBe(true);
});
