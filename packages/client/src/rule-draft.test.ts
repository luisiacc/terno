import type { FilterRule } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterEach, beforeEach, expect, it } from "vitest";
import { adoptsAuto, applyAsksFirst, categoriesOf, checkRule, clearCategoryActions, defaultCondition, emptyRule, folderOf, opChoices, patternProblem, ruleName, setFolderAction, toggleAction, toggleCategoryAction } from "./rule-draft";

beforeEach(() => setLocale("en", en));
afterEach(() => setLocale("en", en));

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
});

it("takes away only the folder when No folder is chosen: Archive, Delete or Spam stays (Astra's review, 13)", () => {
  const archived: FilterRule = { ...emptyRule(), actions: [{ type: "archive" }, { type: "markRead" }] };
  expect(setFolderAction(archived, null).actions).toEqual([{ type: "archive" }, { type: "markRead" }]);
  const filed = setFolderAction(archived, { accountId: 1, folder: "Receipts" });
  expect(filed.actions).toEqual([{ type: "markRead" }, { type: "moveToFolder", accountId: 1, folder: "Receipts" }]);
  expect(setFolderAction(filed, null).actions).toEqual([{ type: "markRead" }]);
  // another folder takes the first one's place
  expect(setFolderAction(filed, { accountId: 1, folder: "Travel" }).actions).toEqual([{ type: "markRead" }, { type: "moveToFolder", accountId: 1, folder: "Travel" }]);
});

it("shows every category a rule files into, and toggles only the one chosen (Astra's review, 10)", () => {
  let rule: FilterRule = { ...emptyRule(), actions: [{ type: "addCategory", categoryId: 4 }, { type: "archive" }, { type: "addCategory", categoryId: 5 }] };
  expect(categoriesOf(rule)).toEqual([4, 5]);
  rule = toggleCategoryAction(rule, 4);
  expect(rule.actions).toEqual([{ type: "archive" }, { type: "addCategory", categoryId: 5 }]);
  rule = toggleCategoryAction(rule, 6);
  expect(categoriesOf(rule)).toEqual([5, 6]);
  expect(clearCategoryActions(rule).actions).toEqual([{ type: "archive" }]);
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

it("names a rule in the user's language, never longer than filters.save takes (Astra's review, 15)", () => {
  const rule: FilterRule = { match: "all", conditions: [{ field: "fromDomain", op: "equals", value: "uber.com" }], actions: [{ type: "archive" }] };
  setLocale("es", es);
  expect(ruleName("", rule)).toBe(es["filters.cond.text"].replace("{field}", es["filters.field.fromDomain"]).replace("{op}", es["filters.op.equals"]).replace("{value}", "uber.com"));
  setLocale("en", en);
  const long: FilterRule = { ...rule, conditions: [{ field: "listId", op: "contains", value: "x".repeat(300) }] };
  expect([...ruleName("", long)].length).toBe(120);
  expect(ruleName("", long).endsWith("…")).toBe(true);
  expect([...ruleName("y".repeat(200), rule)].length).toBe(120);
  // an account's condition names the account
  expect(ruleName("", { ...rule, conditions: [{ field: "account", op: "is", value: 2 }] }, () => "me@x.test")).toContain("me@x.test");
});

it("asks before applying a rule for everything, a large one, or one not counted yet", () => {
  const rule: FilterRule = { match: "all", conditions: [{ field: "from", op: "contains", value: "uber" }], actions: [{ type: "archive" }] };
  expect(applyAsksFirst(rule, 12)).toBe(false);
  expect(applyAsksFirst(rule, null)).toBe(true);
  expect(applyAsksFirst(rule, 500)).toBe(true);
  expect(applyAsksFirst({ ...rule, conditions: [{ field: "listId", op: "matches", value: ".+" }] }, 3)).toBe(true);
});
