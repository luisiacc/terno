import { categoryNoteOffered } from "@terno/client/ai-offer";
import type { SettingsChange } from "@terno/client/boot";
import type { AppSettings } from "@terno/core/rpc";
import { statsLine } from "../../lib/category-stats";
import { t } from "@terno/i18n";
import { Stack, useRouter, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useClient } from "../../client-context";
import { useBoot, useChangeSettings, useCounts } from "../../lib/boot";
import { useRpc } from "../../lib/use-rpc";
import { markOf, usePalette } from "../../theme";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";
import { snack } from "../../ui/snack-store";

const MODES: { value: AppSettings["autoCategorize"]; label: "settings.categories.mode.off" | "settings.categories.mode.suggest" | "settings.categories.mode.auto" }[] = [
  { value: "off", label: "settings.categories.mode.off" },
  { value: "suggest", label: "settings.categories.mode.suggest" },
  { value: "auto", label: "settings.categories.mode.auto" },
];

/**
 * Settings → Categories (plan 382 §2), as the desktop's tab: Smart categorization's mode and Ask AI for help, then the
 * categories in their order, each with what it learned and its own page, New Category, and the senders Terno asks about.
 */
export default function Categories() {
  const p = usePalette();
  const router = useRouter();
  const client = useClient();
  const boot = useBoot();
  const counts = useCounts();
  const save = useChangeSettings();
  const stats = useRpc("categorize.stats", {}, ["categories", "counts"]).data;
  const kept = useRpc("putAway.kept", {}, ["categories"]).data?.senders;
  const [gone, setGone] = useState<string[]>([]);
  // plan 134: said once, on the first look after it happened; it stays for that visit (Neon's review, 11)
  const [widened] = useState(() => boot?.settings.aiCategorizeWidened ?? false);
  // plan 505: while AI is hidden its row isn't here, nor is its one notice used up
  const noAi = boot?.settings.hideAi === true;
  const clearWidened = boot?.settings.aiCategorizeWidened === true && !noAi;
  useEffect(() => {
    if (clearWidened) void save({ aiCategorizeWidened: false });
  }, [clearWidened, save]);
  if (!boot) return <Loading label={t("settings.tab.categories")} />;
  const s = boot.settings;
  const change = (patch: SettingsChange) =>
    void save(patch).then((ok) => {
      if (!ok) snack.error(t("mobile.settings.saveFailed"));
    });
  const aiReady = categoryNoteOffered({ devAi: boot.devAi ?? null, settings: s, accounts: boot.accounts });
  const keptShown = (kept ?? []).filter((k) => !gone.includes(`${k.categoryId}:${k.sender}`));
  const unkeep = async (categoryId: number, sender: string) => {
    try {
      await client.call("putAway.removeKept", { categoryId, sender });
      setGone((g) => [...g, `${categoryId}:${sender}`]);
    } catch (error) {
      snack.error(t("putAway.kept.removeFailed", { sender, error: error instanceof Error ? error.message : String(error) }));
    }
  };
  return (
    <>
      <Stack.Screen options={{ title: t("settings.tab.categories") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        <Section title={t("settings.categories.smart")} note={t("mobile.categories.smart.hint")}>
          {MODES.map((m, i) => (
            <Row key={m.value} first={i === 0} label={t(m.label)} accessory={{ kind: "check", on: s.autoCategorize === m.value }} onPress={() => change({ autoCategorize: m.value })} />
          ))}
        </Section>
        {!noAi && <Section note={!aiReady ? t("settings.categories.askAi.noAi") : widened && !s.aiCategorize ? t("settings.categories.askAi.widened") : t("mobile.categories.askAi.hint")}>
          <Row first label={t("settings.categories.askAi")} accessory={{ kind: "switch", on: s.aiCategorize, disabled: !aiReady && !s.aiCategorize, onChange: (aiCategorize) => change({ aiCategorize }) }} />
        </Section>}
        <Section title={t("settings.tab.categories")} note={s.autoCategorize === "auto" ? t("settings.categories.footer.auto") : t("settings.categories.footer")}>
          {boot.categories.map((c, i) => {
            const line = statsLine(stats?.find((x) => x.categoryId === c.id), counts?.categorySuggestions[c.id] ?? 0);
            const lines = [...(line ? [line] : []), ...(!c.showInInbox ? [{ text: t("category.hiddenFromInboxBadge") }] : [])];
            return (
              <Row
                key={c.id}
                first={i === 0}
                lead={<View style={[styles.dot, { backgroundColor: markOf(p, c.color) }]} />}
                label={c.name}
                lines={lines}
                accessory={{ kind: "next" }}
                onPress={() => router.push({ pathname: "/settings/category", params: { id: String(c.id) } } as Href)}
              />
            );
          })}
          <Row first={boot.categories.length === 0} label={t("settings.categories.new")} tone="accent" onPress={() => router.push("/settings/new-category" as Href)} />
        </Section>
        {keptShown.length > 0 && (
          <Section title={t("putAway.kept.title")} note={t("putAway.kept.hint")}>
            {keptShown.map((k, i) => {
              const category = boot.categories.find((c) => c.id === k.categoryId);
              return (
                <Row
                  key={`${k.categoryId}:${k.sender}`}
                  first={i === 0}
                  lead={category ? <View style={[styles.dot, { backgroundColor: markOf(p, category.color) }]} /> : undefined}
                  label={k.sender}
                  lines={category ? [{ text: category.name }] : []}
                  value={t("putAway.kept.removeShort")}
                  hint={t("putAway.kept.remove", { sender: k.sender })}
                  onPress={() => void unkeep(k.categoryId, k.sender)}
                />
              );
            })}
          </Section>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  dot: { width: 10, height: 10, borderRadius: 5 },
});
