import { t } from "@terno/i18n";
import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { useWatched, useWriting } from "../../lib/use-writing";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";

/** Settings → Snippets (plan 382 §5): yours, each with its first line and its own page, and New Snippet. */
export default function Snippets() {
  const router = useRouter();
  const lists = useWriting();
  const list = useWatched(lists.snippetCells.list);
  // listed each time it shows (no event says another device changed one)
  useFocusEffect(useCallback(() => lists.snippets.load(), [lists]));
  if (!list) return <Loading label={t("settings.tab.snippets")} />;
  const open = (id: string | null) => router.push({ pathname: "/settings/snippet", params: id ? { id } : {} } as Href);
  return (
    <>
      <Stack.Screen options={{ title: t("settings.tab.snippets") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        <Section title={t("snippets.yours")} note={list.length ? t("mobile.snippets.footer") : t("mobile.snippets.empty")}>
          {list.map((s, i) => {
            const name = s.name || t("snippets.untitled");
            const line = s.bodyText.split("\n").find((l) => l.trim())?.trim();
            return <Row key={s.id} first={i === 0} label={name} lines={line ? [{ text: line.length > 120 ? `${line.slice(0, 119)}…` : line }] : []} accessory={{ kind: "next" }} hint={t("snippets.edit", { name })} onPress={() => open(s.id)} />;
          })}
          <Row first={list.length === 0} label={t("snippets.new")} tone="accent" onPress={() => open(null)} />
        </Section>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({ page: { paddingBottom: 40 } });
