import { folderRows } from "@terno/client/folder-tree";
import { adoptsAuto, applyAsksFirst, categoriesOf, checkRule, clearCategoryActions, folderOf, hasAction, ruleName, setFolderAction, SIMPLE_ACTIONS, toggleAction, toggleCategoryAction } from "@terno/client/rule-draft";
import { conditionText } from "@terno/client/rule-text";
import { broadRule } from "@terno/client/rule-words";
import { listDate } from "@terno/client/format";
import { applyAsShown, PREVIEW_SAMPLE } from "@terno/client/rules";
import type { FilterAction, FilterRule, ThreadSummary } from "@terno/core";
import { t, translate } from "@terno/i18n";
import { Stack, useRouter, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, ScrollView, StyleSheet } from "react-native";
import { useClient } from "../../client-context";
import { useBoot } from "../../lib/boot";
import { ruleEdit, useRuleEdit } from "../../lib/rule-edit";
import { FieldRow } from "../../ui/field-row";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";
import { menuSheet, type MenuEntry } from "../../ui/menu-store";
import { snack } from "../../ui/snack-store";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** the preview waits this long after the last change before it asks (Neon's review, 9) */
const PREVIEW_MS = 300;

/**
 * Settings → Rules → a rule (plan 382 §3), the desktop's builder on a page: its name; When: all or any of its conditions,
 * each opening its own page; Then: the actions to toggle, a category, a folder, and a forward it already has (kept as it
 * is: who it goes to is changed on a computer); how much mail it matches now; Save for new mail, Apply to existing mail
 * (saved first) and Delete. Saving a rule for nearly everything, or applying one to much mail (or mail not counted yet),
 * asks first. An automatic rule you change becomes yours.
 */
export default function RulePage() {
  const router = useRouter();
  const client = useClient();
  const boot = useBoot();
  const edit = useRuleEdit();
  const [matches, setMatches] = useState<number | null>(null);
  const [sample, setSample] = useState<ThreadSummary[]>([]);
  const [counted, setCounted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const asked = useRef(0);
  const key = edit ? JSON.stringify(edit.rule) : "";
  const checked = edit ? checkRule(edit.rule) : null;
  // the count of what it matches now: after a pause, and only the newest question's answer is shown (Neon's review, 9)
  useEffect(() => {
    const mine = ++asked.current;
    setMatches(null);
    setSample([]);
    setCounted(false);
    if (!checked?.ok) return;
    const rule = checked.rule;
    const timer = setTimeout(() => {
      // the newest few with the count, so you see what it would act on (Astra's review, 3)
      client.call("filters.preview", { rule, limit: PREVIEW_SAMPLE }).then(
        (r) => mine === asked.current && (setMatches(r.count), setSample(r.sample), setCounted(true)),
        () => mine === asked.current && setCounted(true),
      );
    }, PREVIEW_MS);
    return () => clearTimeout(timer);
    // the rule by value (`key`)
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [client, key]);
  // leaving the builder, the rule being edited goes with it
  useEffect(() => () => ruleEdit.end(), []);

  if (!boot || !edit) return <Loading label={t("settings.tab.filters")} />;
  const rule = edit.rule;
  const email = (id: number) => boot.accounts.find((a) => a.id === id)?.email ?? t("filters.cond.unknownAccount", { id });
  // every category it files into (one made elsewhere may hold several: Astra's review, 10)
  const categoryIds = categoriesOf(rule);
  const categoryNames = categoryIds.map((id) => boot.categories.find((c) => c.id === id)?.name ?? t("filters.categoryGone"));
  const folder = folderOf(rule);
  const folderName = folder ? (boot.folders.find((f) => f.accountId === folder.accountId && f.key === folder.folder)?.path.join(" / ") ?? null) : null;
  const forward = rule.actions.find((a): a is Extract<FilterAction, { type: "forward" }> => a.type === "forward");
  const setRule = (change: (r: FilterRule) => FilterRule) => ruleEdit.rule(change);

  const chooseCategory = () =>
    menuSheet.open(
      [{ key: "none", label: t("filters.noCategory"), checked: categoryIds.length === 0, onPress: () => setRule(clearCategoryActions) }, ...boot.categories.map((c): MenuEntry => ({ key: `c:${c.id}`, label: c.name, checked: categoryIds.includes(c.id), onPress: () => setRule((r) => toggleCategoryAction(r, c.id)) }))],
      t("filters.category.label"),
    );
  const chooseFolder = () =>
    menuSheet.open(
      [
        { key: "none", label: t("filters.noFolder"), checked: folder === null, onPress: () => setRule((r) => setFolderAction(r, null)) },
        ...boot.accounts.map(
          (a): MenuEntry => ({
            key: `a:${a.id}`,
            label: a.email,
            choices: () =>
              folderRows(boot.folders, a.id)
                .flatMap((f) => (f.selectable && f.key !== null ? [{ key: f.key, name: f.name, depth: f.depth }] : []))
                .slice(0, 250)
                .map((f): MenuEntry => ({ key: f.key, label: `${"  ".repeat(f.depth)}${f.name}`, checked: folder?.accountId === a.id && folder.folder === f.key, onPress: () => setRule((r) => setFolderAction(r, { accountId: a.id, folder: f.key })) })),
          }),
        ),
      ],
      t("filters.moveToFolder"),
    );

  /** Apply's second question: more mail matches now than was shown (Astra's review, 3) */
  const confirmMore = (count: number) =>
    new Promise<boolean>((resolve) =>
      Alert.alert(t("filters.confirm.applyTitle", { count }), t("filters.confirm.applyMore"), [
        { text: t("common.cancel"), style: "cancel", onPress: () => resolve(false) },
        { text: t("filters.saveApplyCount", { count }), onPress: () => resolve(true) },
      ], { cancelable: true, onDismiss: () => resolve(false) }),
    );
  /** `shown`: the count the page showed when Save and Apply was pressed (Apply runs on that, or asks again) */
  const save = async (apply: boolean, shown: number | null = null) => {
    if (!checked?.ok) return setAttempted(true);
    setBusy(true);
    try {
      const name = ruleName(edit.name, checked.rule, email);
      // plan 90: an automatic rule you changed is yours now (turning it on or off isn't a change)
      const adopted = edit.loaded !== undefined && adoptsAuto(edit.loaded, name, checked.rule);
      const f = await client.call("filters.save", { ...(edit.id !== undefined ? { id: edit.id } : {}), name, enabled: edit.enabled, source: edit.source, rule: checked.rule, ...(adopted ? { auto: false } : {}) });
      if (router.canGoBack()) router.back();
      if (!apply) return snack.show(t("filters.savedNamed", { name: f.name }));
      // the job goes on after the page: what it did is said when it's done (Neon's review, 10)
      snack.show(t("actions.job", { title: t("filters.applying", { name: f.name }) }));
      const r = await applyAsShown(client, f, shown, confirmMore);
      if (!r) return snack.show(t("filters.savedNamed", { name: f.name }));
      if (r.ok) snack.show(r.text);
      else snack.error(r.text);
    } catch (error) {
      setBusy(false);
      snack.error(errorText(error));
    }
  };
  const confirmSave = () => {
    if (!checked?.ok) return setAttempted(true);
    if (!broadRule(checked.rule)) return void save(false);
    Alert.alert(t("filters.confirm.saveTitle"), t("filters.confirm.saveBody"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("filters.confirm.save"), onPress: () => void save(false) },
    ]);
  };
  const applyLabel = matches ? t("filters.saveApplyCount", { count: matches }) : t("filters.saveApply");
  const confirmApply = () => {
    if (!checked?.ok) return setAttempted(true);
    const shown = matches;
    if (!applyAsksFirst(checked.rule, shown)) return void save(true, shown);
    Alert.alert(matches === null ? t("filters.confirm.applyUncounted") : t("filters.confirm.applyTitle", { count: matches }), t("filters.confirm.applyBody"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: applyLabel, onPress: () => void save(true, shown) },
    ]);
  };
  const remove = () =>
    Alert.alert(edit.name ? t("filters.delete.title", { name: edit.name }) : t("filters.delete.titleUnnamed"), t("filters.delete.description"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("filters.delete.confirm"),
        style: "destructive",
        onPress: () =>
          void client.call("filters.delete", { id: edit.id! }).then(
            () => {
              snack.show(t("filters.deleted", { name: edit.name }));
              if (router.canGoBack()) router.back();
            },
            (e: unknown) => snack.error(errorText(e)),
          ),
      },
    ]);
  const preview = !checked?.ok ? t("filters.preview.incomplete") : !counted ? t("filters.preview.calculating") : matches === null ? null : matches === 0 ? t("filters.preview.none") : t("mobile.rules.matches", { count: matches });
  const openCondition = (index: number) => router.push({ pathname: "/settings/rule-condition", params: { index: String(index) } } as Href);

  return (
    <>
      <Stack.Screen options={{ title: edit.id === undefined ? t("mobile.rules.newTitle") : edit.name || t("settings.tab.filters") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
        <Section title={t("filters.name")}>
          <FieldRow first value={edit.name} maxLength={120} placeholder={rule.conditions[0] && checked?.ok ? ruleName("", checked.rule, email) : t("filters.name.placeholder")} onChangeText={(name) => ruleEdit.set({ name })} returnKeyType="done" accessibilityLabel={t("filters.name")} />
        </Section>
        <Section title={t("mobile.rules.when")}>
          <Row first label={t("mobile.rules.matchAll")} accessory={{ kind: "check", on: rule.match === "all" }} onPress={() => setRule((r) => ({ ...r, match: "all" }))} />
          <Row first={false} label={t("mobile.rules.matchAny")} accessory={{ kind: "check", on: rule.match === "any" }} onPress={() => setRule((r) => ({ ...r, match: "any" }))} />
        </Section>
        <Section>
          {rule.conditions.map((c, i) => (
            <Row key={i} first={i === 0} label={conditionText(c, email)} accessory={{ kind: "next" }} onPress={() => openCondition(i)} />
          ))}
          <Row first={false} label={t("filters.addCondition")} tone="accent" onPress={() => openCondition(ruleEdit.addCondition(boot.accounts[0]?.id ?? 1))} />
        </Section>
        <Section title={t("mobile.rules.then")} note={forward ? t(edit.forwardPaused ? "filters.forward.paused" : "mobile.rules.forwardKept") : undefined}>
          {SIMPLE_ACTIONS.map((a, i) => (
            <Row key={a.type} first={i === 0} label={translate({ key: a.label })} accessory={{ kind: "check", on: hasAction(rule, a.type), many: true }} onPress={() => setRule((r) => toggleAction(r, a.type))} />
          ))}
          <Row first={false} label={t("filters.category.label")} value={categoryNames.length ? categoryNames.join(", ") : t("filters.noCategory")} accessory={{ kind: "next" }} onPress={chooseCategory} />
          <Row first={false} label={t("filters.moveToFolder")} value={folder ? (folderName ?? t("filters.folderGone")) : t("filters.noFolder")} lines={folder ? [{ text: t("filters.folderAccountOnly", { account: email(folder.accountId) }) }] : []} accessory={{ kind: "next" }} onPress={chooseFolder} />
          {forward && <Row first={false} label={t("filters.action.forward")} value={forward.to.map((a) => a.name || a.email).join(", ")} />}
        </Section>
        <Section title={t("mobile.rules.matching")} note={matches !== null && matches > sample.length && sample.length > 0 ? t("mobile.rules.newestShown", { count: sample.length }) : undefined}>
          {preview && <Row first label={preview} />}
          {checked?.ok && sample.map((th) => <Row key={th.id} first={false} label={th.fromName || th.fromEmail} lines={[{ text: th.subject || t("common.noSubject") }]} value={listDate(th.lastDate)} />)}
        </Section>
        {attempted && !checked?.ok && (
          <Section>
            <Row first label={translate({ key: checked!.ok ? "filters.incomplete" : checked!.problem })} tone="danger" />
          </Section>
        )}
        <Section>
          <Row first label={t("filters.saveNew")} tone="accent" value={busy ? "…" : undefined} onPress={busy ? undefined : confirmSave} />
          <Row first={false} label={applyLabel} tone="accent" onPress={busy ? undefined : confirmApply} />
        </Section>
        {edit.id !== undefined && (
          <Section>
            <Row first label={t("filters.delete.confirm")} tone="danger" onPress={busy ? undefined : remove} />
          </Section>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({ page: { paddingBottom: 40 } });
