import { defaultCondition, opChoices, patternOf, patternProblem, RULE_FIELDS } from "@terno/client/rule-draft";
import { sensedOp, withSensedOp } from "@terno/client/rule-words";
import type { Condition } from "@terno/core";
import { formatNumber, t, translate } from "@terno/i18n";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { ScrollView, StyleSheet } from "react-native";
import { useBoot } from "../../lib/boot";
import { ruleEdit, useRuleEdit } from "../../lib/rule-edit";
import { FieldRow } from "../../ui/field-row";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";

/**
 * A rule's condition (plan 382 §3): which part of the mail it reads, how it compares (each operator beside its "not", by
 * the desktop's rules: `opChoices`), and what it compares with: words, a number of days, an account, or nothing for
 * attachments. A pattern that can't run says why under it. Remove Condition while the rule has another.
 */
export default function RuleCondition() {
  const router = useRouter();
  const boot = useBoot();
  const edit = useRuleEdit();
  const index = Number(useLocalSearchParams<{ index: string }>().index);
  const c = edit?.rule.conditions[index];
  if (!boot || !edit || !c) return <Loading label={t("mobile.rules.condition")} />;
  const set = (next: Condition) => ruleEdit.condition(index, next);
  const op = sensedOp(c);
  const problem = patternOf(c) !== null ? patternProblem(c) : null;
  return (
    <>
      <Stack.Screen options={{ title: t("mobile.rules.condition") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
        <Section title={t("filters.field.label")}>
          {RULE_FIELDS.map((f, i) => (
            <Row key={f.value} first={i === 0} label={translate({ key: f.label })} accessory={{ kind: "check", on: c.field === f.value }} onPress={() => c.field !== f.value && set(defaultCondition(f.value, boot.accounts[0]?.id ?? 1))} />
          ))}
        </Section>
        <Section title={t("filters.op.label")}>
          {opChoices(c).map((o, i) => (
            <Row key={o.value} first={i === 0} label={translate({ key: o.label })} accessory={{ kind: "check", on: op === o.value }} onPress={() => set(withSensedOp(c, o.value))} />
          ))}
        </Section>
        {c.field === "account" ? (
          <Section title={t("filters.field.account")}>
            {boot.accounts.map((a, i) => (
              <Row key={a.id} first={i === 0} label={a.email} accessory={{ kind: "check", on: c.value === a.id }} onPress={() => set({ ...c, value: a.id })} />
            ))}
          </Section>
        ) : c.field === "ageDays" ? (
          <Section title={t("filters.age.days")}>
            <FieldRow
              first
              keyboardType="number-pad"
              value={c.value ? formatNumber(c.value, { useGrouping: false }) : ""}
              onChangeText={(v) => set({ ...c, value: Math.min(36500, Number(v.replace(/\D/g, "")) || 0) })}
              accessibilityLabel={t("filters.age.days")}
            />
          </Section>
        ) : c.field === "hasAttachment" ? null : (
          <Section title={t("filters.value.label")} note={problem ? undefined : patternOf(c) !== null ? t("filters.pattern.help") : undefined}>
            <FieldRow
              first
              autoCapitalize="none"
              autoCorrect={false}
              value={c.value}
              onChangeText={(value) => set({ ...c, value })}
              placeholder={t(patternOf(c) !== null ? "filters.placeholder.pattern" : c.field === "from" ? "filters.placeholder.from" : c.field === "fromDomain" ? "filters.placeholder.domain" : "filters.placeholder.text")}
              accessibilityLabel={t("filters.value.label")}
            />
            {problem && <Row first={false} label={translate({ key: problem })} tone="danger" />}
          </Section>
        )}
        {edit.rule.conditions.length > 1 && (
          <Section>
            <Row
              first
              label={t("filters.removeCondition")}
              tone="danger"
              onPress={() => {
                if (router.canGoBack()) router.back();
                ruleEdit.removeCondition(index);
              }}
            />
          </Section>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({ page: { paddingBottom: 40 } });
