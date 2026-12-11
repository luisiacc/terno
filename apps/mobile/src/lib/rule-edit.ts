import { defaultCondition, emptyRule } from "@terno/client/rule-draft";
import type { Condition, Filter, FilterRule } from "@terno/core";
import { useSyncExternalStore } from "react";

/**
 * Plan 382 §3: the rule being edited on the phone, held between the rule's page and its condition page (the desktop
 * keeps it in its dialog). `start` opens one: a saved rule as it was loaded (`loaded`: what an automatic rule was, so
 * an edit makes it yours), or a new one.
 */
export interface RuleEdit {
  id?: number;
  name: string;
  enabled: boolean;
  source: Filter["source"];
  rule: FilterRule;
  /** a saved rule as loaded: whether it's Terno's, and what it was */
  loaded?: Pick<Filter, "name" | "rule" | "auto">;
  forwardPaused?: boolean;
}

let current: RuleEdit | null = null;
const listeners = new Set<() => void>();
const publish = (next: RuleEdit | null) => {
  current = next;
  for (const l of listeners) l();
};

export const ruleEdit = {
  get: (): RuleEdit | null => current,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  start(f: Filter | null): void {
    publish(f ? { id: f.id, name: f.name, enabled: f.enabled, source: f.source, rule: f.rule, loaded: { name: f.name, rule: f.rule, auto: f.auto }, forwardPaused: f.forwardPaused } : { name: "", enabled: true, source: "manual", rule: emptyRule() });
  },
  set(patch: Partial<RuleEdit>): void {
    if (current) publish({ ...current, ...patch });
  },
  rule(change: (rule: FilterRule) => FilterRule): void {
    if (current) publish({ ...current, rule: change(current.rule) });
  },
  condition(index: number, c: Condition): void {
    ruleEdit.rule((r) => ({ ...r, conditions: r.conditions.map((x, i) => (i === index ? c : x)) }));
  },
  /** a new condition at the end (Sender contains …), its index */
  addCondition(accountId: number): number {
    const at = current?.rule.conditions.length ?? 0;
    ruleEdit.rule((r) => ({ ...r, conditions: [...r.conditions, defaultCondition("from", accountId)] }));
    return at;
  },
  /** never the last one: a rule has one condition at least */
  removeCondition(index: number): void {
    ruleEdit.rule((r) => (r.conditions.length > 1 ? { ...r, conditions: r.conditions.filter((_, i) => i !== index) } : r));
  },
  end(): void {
    publish(null);
  },
};

export const useRuleEdit = (): RuleEdit | null => useSyncExternalStore(ruleEdit.subscribe, ruleEdit.get);
