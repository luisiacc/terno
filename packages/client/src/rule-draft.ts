import { capFilterName, checkPattern, filterIssueKey, filterRuleSchema, PATTERN_FIELDS, sameRule, type Condition, type Filter, type FilterAction, type FilterRule } from "@terno/core";
import { t, type TextKey } from "@terno/i18n";
import { conditionText } from "./rule-text";
import { BROAD_COUNT, broadRule, type SensedOp } from "./rule-words";

/**
 * Plan 382: the rule builder's model (plan 89; operators with their "not", plan 161; a folder as a place, plan 128),
 * moved out of the desktop's dialog so the phone builds rules by the same rules. Labels are i18n keys: each host says
 * them in its own controls.
 */

export type Field = Condition["field"];
/** the actions a builder toggles on their own (a category, a folder and a forward carry more) */
export type SimpleAction = Exclude<FilterAction["type"], "addCategory" | "forward" | "moveToFolder">;

/** the fields, in the builder's order */
export const RULE_FIELDS = [
  { value: "from", label: "filters.field.from" },
  { value: "fromDomain", label: "filters.field.fromDomain" },
  { value: "subject", label: "filters.field.subject" },
  { value: "body", label: "filters.field.body" },
  { value: "text", label: "filters.field.text" },
  { value: "opening", label: "filters.field.opening" },
  { value: "recipients", label: "filters.field.recipients" },
  { value: "listId", label: "filters.field.listId" },
  { value: "hasAttachment", label: "filters.field.hasAttachment" },
  { value: "account", label: "filters.field.account" },
  { value: "ageDays", label: "filters.field.ageDays" },
] as const satisfies readonly { value: Field; label: TextKey }[];

export interface OpChoice {
  value: SensedOp;
  label: TextKey;
}

/**
 * plan 89: a word field only mentions; a pattern only where the field allows one (never the body). Plan 161: each
 * operator with its "not" beside it, as Mail and Gmail say it, instead of a separate toggle; a word field and the
 * start of mail only ever turn true, so they have no "not". A "not" an older rule holds on an age is still offered, and
 * kept, as what it is.
 */
export function opChoices(c: Condition): OpChoice[] {
  switch (c.field) {
    case "hasAttachment":
      return [
        { value: "is", label: "filters.attach.has" },
        { value: "not:is", label: "filters.attach.hasNot" },
      ];
    case "account":
      return [
        { value: "is", label: "filters.op.equals" },
        { value: "not:is", label: "filters.op.notEquals" },
      ];
    case "ageDays":
      return [
        { value: "gt", label: "filters.age.gt" },
        { value: "lt", label: "filters.age.lt" },
        ...(c.negate ? ([{ value: "not:gt", label: "filters.age.notGt" }, { value: "not:lt", label: "filters.age.notLt" }] as const) : []),
      ];
    case "text":
      return [{ value: "contains", label: "filters.op.mentions" }];
    case "opening":
      return [{ value: "matches", label: "filters.op.matches" }];
    default:
      return [
        { value: "contains", label: "filters.op.contains" },
        { value: "not:contains", label: "filters.op.notContains" },
        { value: "equals", label: "filters.op.equals" },
        { value: "not:equals", label: "filters.op.notEquals" },
        { value: "startsWith", label: "filters.op.startsWith" },
        { value: "not:startsWith", label: "filters.op.notStartsWith" },
        { value: "endsWith", label: "filters.op.endsWith" },
        { value: "not:endsWith", label: "filters.op.notEndsWith" },
        ...((PATTERN_FIELDS as readonly string[]).includes(c.field) ? ([{ value: "matches", label: "filters.op.matches" }, { value: "not:matches", label: "filters.op.notMatches" }] as const) : []),
      ];
  }
}

/** the toggled actions, in the builder's order */
export const SIMPLE_ACTIONS = [
  { type: "archive", label: "filters.action.archive" },
  { type: "trash", label: "filters.action.trash" },
  { type: "spam", label: "filters.action.spam" },
  { type: "markRead", label: "filters.action.markRead" },
  { type: "star", label: "filters.action.star" },
] as const satisfies readonly { type: SimpleAction; label: TextKey }[];

/** one place a rule sends mail (plan 128): these exclude each other */
const EXCLUSIVE: ReadonlySet<string> = new Set(["archive", "trash", "spam", "moveToFolder"]);

export const emptyRule = (): FilterRule => ({ match: "all", conditions: [{ field: "from", op: "contains", value: "" }], actions: [{ type: "archive" }] });

/** A field's first condition, as the builder starts it when the field is picked. */
export function defaultCondition(field: Field, accountId: number): Condition {
  switch (field) {
    case "hasAttachment":
      return { field, op: "is", value: true };
    case "account":
      return { field, op: "is", value: accountId };
    case "ageDays":
      return { field, op: "gt", value: 30 };
    case "opening":
      return { field, op: "matches", value: "" };
    default:
      return { field, op: "contains", value: "" };
  }
}

export const hasAction = (rule: FilterRule, type: FilterAction["type"]): boolean => rule.actions.some((a) => a.type === type);

/** On or off; turned on, it takes the place of another that sends the mail somewhere. */
export function toggleAction(rule: FilterRule, type: SimpleAction): FilterRule {
  if (hasAction(rule, type)) return { ...rule, actions: rule.actions.filter((a) => a.type !== type) };
  return { ...rule, actions: [...rule.actions.filter((a) => !(EXCLUSIVE.has(type) && EXCLUSIVE.has(a.type))), { type }] };
}

/**
 * Move to a folder of one account, in the place of Archive, Delete or Spam; null takes only the folder away (Archive,
 * Delete or Spam the rule has stays: Astra's review, 13).
 */
export function setFolderAction(rule: FilterRule, to: { accountId: number; folder: string } | null): FilterRule {
  if (!to) return { ...rule, actions: rule.actions.filter((a) => a.type !== "moveToFolder") };
  return { ...rule, actions: [...rule.actions.filter((a) => !EXCLUSIVE.has(a.type)), { type: "moveToFolder" as const, ...to }] };
}

/** The categories a rule files into, in its order (a rule may hold several: synced, or made on another device). */
export const categoriesOf = (rule: FilterRule): number[] => rule.actions.flatMap((a) => (a.type === "addCategory" ? [a.categoryId] : []));

/** Files into this category, or no longer (Astra's review, 10): the rule's other categories stay as they are. */
export function toggleCategoryAction(rule: FilterRule, categoryId: number): FilterRule {
  const has = rule.actions.some((a) => a.type === "addCategory" && a.categoryId === categoryId);
  return { ...rule, actions: has ? rule.actions.filter((a) => !(a.type === "addCategory" && a.categoryId === categoryId)) : [...rule.actions, { type: "addCategory" as const, categoryId }] };
}

/** Files into no category. */
export const clearCategoryActions = (rule: FilterRule): FilterRule => ({ ...rule, actions: rule.actions.filter((a) => a.type !== "addCategory") });
export const folderOf = (rule: FilterRule): { accountId: number; folder: string } | null => {
  const a = rule.actions.find((x) => x.type === "moveToFolder");
  return a?.type === "moveToFolder" ? { accountId: a.accountId, folder: a.folder } : null;
};

export const PATTERN_ISSUES = {
  syntax: "filters.invalid.pattern.syntax",
  length: "filters.invalid.pattern.length",
  unsupported: "filters.invalid.pattern.unsupported",
  complex: "filters.invalid.pattern.complex",
} as const satisfies Record<NonNullable<ReturnType<typeof checkPattern>>, TextKey>;

/** A condition's pattern, when it holds one (null: it isn't a pattern) */
export const patternOf = (c: Condition): string | null => (c.field !== "hasAttachment" && c.field !== "account" && c.field !== "ageDays" && c.op === "matches" ? c.value : null);

/** What's wrong with a condition's pattern as typed (an empty one is just "fill in"), or null. */
export function patternProblem(c: Condition): (typeof PATTERN_ISSUES)[keyof typeof PATTERN_ISSUES] | null {
  const pattern = patternOf(c)?.trim();
  const issue = pattern ? checkPattern(pattern) : null;
  return issue ? PATTERN_ISSUES[issue] : null;
}

/** The rule as it can be saved, or the builder's words for what keeps it from saving. */
export function checkRule(rule: FilterRule): { ok: true; rule: FilterRule } | { ok: false; problem: TextKey } {
  const parsed = filterRuleSchema.safeParse(rule);
  return parsed.success ? { ok: true, rule: parsed.data } : { ok: false, problem: filterIssueKey(parsed.error.issues) };
}

/**
 * The name it's saved under: the one typed, else its first condition in the builder's words, in the user's language
 * (`conditionText`), cut to what `filters.save` takes (Astra's review, 15).
 */
export const ruleName = (name: string, rule: FilterRule, accountEmail: (id: number) => string = (id) => t("filters.cond.unknownAccount", { id })): string =>
  capFilterName(name.trim() || conditionText(rule.conditions[0]!, accountEmail));

/**
 * Plan 90: an automatic rule the user changed is theirs now (turning it on or off isn't a change). Compared as rules:
 * key order, padding and case don't make an edit.
 */
export const adoptsAuto = (loaded: Pick<Filter, "name" | "rule" | "auto">, name: string, rule: FilterRule): boolean => loaded.auto === true && (loaded.name !== name || !sameRule(loaded.rule, rule));

/**
 * Plan 162 (after ai162-r03): applying a rule to the mail already here asks first when it takes in everything, when it
 * matches BROAD_COUNT conversations or more, or while its count isn't known.
 */
export const applyAsksFirst = (rule: FilterRule, matches: number | null): boolean => broadRule(rule) || matches === null || matches >= BROAD_COUNT;
