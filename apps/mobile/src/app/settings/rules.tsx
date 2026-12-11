import { conditionText } from "@terno/client/rule-text";
import { setRuleEnabled, turnRulesBack, turnRulesOff } from "@terno/client/rules";
import type { Filter } from "@terno/core";
import { t, translate, type TextKey } from "@terno/i18n";
import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { useClient } from "../../client-context";
import { useBoot } from "../../lib/boot";
import { ruleEdit } from "../../lib/rule-edit";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";
import { snack } from "../../ui/snack-store";

const SOURCE = { manual: "filters.source.manual", ai: "filters.source.ai", learned: "filters.source.learned" } as const;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** whether Terno's rules are unfolded, for the session (plan 219): back from one, they're as they were */
const autoFold = { open: false };

/**
 * Settings → Rules (plan 382 §3), as the desktop's tab: your rules, each with its switch beside the way into it; the
 * synced ones not active on this phone, and why; the categories that forward, on or off; then the rules Terno made,
 * folded under their count, with Turn All Off and its Undo. Read again each time the page shows (no event says a rule
 * changed).
 */
export default function Rules() {
  const router = useRouter();
  const client = useClient();
  const boot = useBoot();
  const [filters, setFilters] = useState<Filter[] | null>(null);
  const [inactive, setInactive] = useState<{ syncId: string; name: string; reason: TextKey }[]>([]);
  const [open, setOpen] = useState(autoFold.open);
  const [undoOff, setUndoOff] = useState<number | null>(null);
  const asked = useRef(0);
  const refresh = useCallback(() => {
    const mine = ++asked.current;
    client.call("filters.list", {}).then(
      (list) => mine === asked.current && setFilters(list),
      (e: unknown) => snack.error(errorText(e)),
    );
    client.call("filters.inactive", {}).then(
      (r) => mine === asked.current && setInactive(r.filters),
      () => {},
    );
  }, [client]);
  useFocusEffect(refresh);
  if (!boot || !filters) return <Loading label={t("settings.tab.filters")} />;

  const email = (id: number) => boot.accounts.find((a) => a.id === id)?.email ?? t("filters.cond.unknownAccount", { id });
  const summary = (f: Filter) => [f.rule.conditions[0] ? conditionText(f.rule.conditions[0], email) : null, f.rule.conditions.length > 1 ? t("filters.cond.more", { n: f.rule.conditions.length - 1 }) : null].filter(Boolean).join(" ");
  const edit = (f: Filter | null) => {
    ruleEdit.start(f);
    router.push("/settings/rule" as Href);
  };
  // only its switch: never the list's copy of the rule written back over another device's edit (Astra's review, 4)
  const setEnabled = (f: Filter, enabled: boolean) =>
    void setRuleEnabled(client, f.id, enabled).then(
      () => (setUndoOff(null), refresh()),
      (e: unknown) => snack.error(errorText(e)),
    );
  const row = (f: Filter, i: number) => (
    <Row
      key={f.id}
      first={i === 0}
      label={f.name}
      lines={[{ text: [t(f.auto ? "filters.source.auto" : SOURCE[f.source]), t("filters.hits", { count: f.hits }), summary(f)].join(" · ") }]}
      hint={t("filters.edit", { name: f.name })}
      onPress={() => edit(f)}
      trailing={{ on: f.enabled, label: t("filters.enable", { name: f.name }), onChange: (on) => setEnabled(f, on) }}
    />
  );
  const yours = filters.filter((f) => !f.auto);
  const auto = filters.filter((f) => f.auto);
  const on = auto.filter((f) => f.enabled).length;
  const forwarding = boot.categories.filter((c) => c.forward);
  const allOff = async () => {
    const r = await turnRulesOff(client, auto);
    if (r.error === null) snack.show(t("filters.auto.allOff", { count: r.changed }));
    else snack.error(r.error);
    // a failure partway still offers the Undo of what it turned off (Astra's review, 14)
    setUndoOff(r.filterUndo);
    refresh();
  };
  // the Undo stays until it has worked
  const back = (filterUndo: number) => void turnRulesBack(client, filterUndo).then(() => (setUndoOff(null), refresh()), (e: unknown) => snack.error(errorText(e)));
  return (
    <>
      <Stack.Screen options={{ title: t("settings.tab.filters") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        <Section title={t("filters.group.yours")} note={t("filters.footer")}>
          {yours.map(row)}
          {yours.length === 0 && <Row first label={t("filters.empty")} />}
          <Row first={false} label={t("filters.newFilter")} tone="accent" onPress={() => edit(null)} />
        </Section>
        {inactive.length > 0 && (
          <Section title={t("mobile.rules.inactive")}>
            {inactive.map((f, i) => (
              <Row key={f.syncId} first={i === 0} label={f.name} lines={[{ text: translate({ key: f.reason }) }]} />
            ))}
          </Section>
        )}
        {forwarding.length > 0 && (
          <Section title={t("filters.group.categoryForwards")} note={t("mobile.rules.forwardsHint")}>
            {forwarding.map((c, i) => (
              <Row
                key={c.id}
                first={i === 0}
                label={c.name}
                lines={[{ text: t("filters.categoryForward.to", { to: c.forward!.addresses.map((a) => a.name || a.email).join(", ") }) }]}
                accessory={{
                  kind: "switch",
                  on: c.forward!.enabled,
                  onChange: (enabled) => void client.call("categories.setForward", { categoryId: c.id, forward: { addresses: c.forward!.addresses, enabled } }).catch((e: unknown) => snack.error(errorText(e))),
                }}
              />
            ))}
          </Section>
        )}
        {auto.length > 0 && (
          <Section title={t("filters.group.autoCount", { count: auto.length })} note={t("filters.group.autoFooter")}>
            <Row
              first
              label={t(open ? "mobile.rules.hideAuto" : "mobile.rules.showAuto")}
              tone="accent"
              onPress={() => {
                autoFold.open = !open;
                setOpen(!open);
              }}
            />
            {open && auto.map((f) => row(f, 1))}
            {undoOff !== null ? (
              <Row first={false} label={t("common.undo")} hint={t("filters.auto.allOffUndo")} tone="accent" onPress={() => back(undoOff)} />
            ) : (
              on > 1 && <Row first={false} label={t("filters.auto.turnAllOff")} tone="accent" onPress={() => void allOff()} />
            )}
          </Section>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({ page: { paddingBottom: 40 } });
