import { comingUpCount, drawn, feedRows, todayLead, type Drawn } from "@terno/client/feed";
import { todayBadge, type DigestRow } from "@terno/core";
import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useMemo, useState, type ReactNode } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { useRpc } from "../../lib/use-rpc";
import { usePalette } from "../../theme";
import { Empty } from "../../ui/empty";
import { DigestItem, FeedItem } from "../../ui/feed-row";

const ASK = { held: [], history: { through: null } };

/**
 * What matters on the phone (plan 375 §4): the desktop's calm list (plan 324) under a large title. Its lead says the
 * numbers ("1 missed and 3 to do today. 5 waiting on you."); then one list with no headings, in the desktop's order
 * (`feedRows`), the newsletters' row after the open part, and the pills: Earlier (closed by default) and N coming up,
 * each opening its rows below them. Asked again whenever What matters changes (`todayChanged`), never polled.
 */
export default function WhatMatters() {
  const p = usePalette();
  const { data: list, error } = useRpc("today.list", ASK, ["todayChanged"]);
  const [comingOpen, setComingOpen] = useState(false);
  const [earlierOpen, setEarlierOpen] = useState(false);
  const now = list?.now ?? Date.now();
  const items = useMemo(() => {
    if (!list) return [];
    // Earlier's lines only while it's open (plan 324: closed by default)
    const rows = feedRows(list, { comingUpOpen: comingOpen, now }).filter((r) => earlierOpen || r.group !== "history");
    return drawn(rows, false);
  }, [list, comingOpen, earlierOpen, now]);
  const title = <Stack.Screen options={{ title: t("today.title") }} />;
  if (!list) {
    return (
      <>
        {title}
        {error ? (
          <Empty text={error} />
        ) : (
          <View style={[styles.wait, { backgroundColor: p.bg }]}>
            <ActivityIndicator accessibilityLabel={t("today.title")} />
          </View>
        )}
      </>
    );
  }
  const lead = todayLead(list.counts);
  const clear = todayBadge(list.counts) === 0;
  const coming = comingUpCount(list);
  const pills = (
    <View style={styles.pills}>
      <Pill label={t("today.history")} icon={earlierOpen ? "chevron.up" : "chevron.down"} open={earlierOpen} onPress={() => setEarlierOpen(!earlierOpen)} />
      {coming > 0 && <Pill label={t("whatMatters.comingUpPill", { count: coming })} icon="calendar" open={comingOpen} onPress={() => setComingOpen(!comingOpen)} />}
    </View>
  );
  return (
    <>
      {title}
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        style={{ backgroundColor: p.bg }}
        contentContainerStyle={styles.content}
        data={items}
        keyExtractor={(d) => d.key}
        ListHeaderComponent={
          <Text accessibilityRole="summary" style={[styles.lead, { color: p.sentence }]}>
            {clear ? t("today.empty") : [lead.due, lead.waiting].filter(Boolean).join(" ")}
          </Text>
        }
        renderItem={({ item, index }) => <Entry d={item} now={now} first={index === 0 || items[index - 1]?.type === "pills"} digest={list.digest} pills={pills} />}
      />
    </>
  );
}

function Entry({ d, now, first, digest, pills }: { d: Drawn; now: number; first: boolean; digest: DigestRow | null; pills: ReactNode }) {
  if (d.type === "pills") return pills;
  if (d.type === "digest") return digest ? <DigestItem digest={digest} first={first} /> : null;
  if (d.type === "item") return <FeedItem row={d.row} now={now} first={first} />;
  return null;
}

function Pill({ label, icon, open, onPress }: { label: string; icon: "chevron.up" | "chevron.down" | "calendar"; open: boolean; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={onPress} hitSlop={6} style={({ pressed }) => [styles.pill, { borderColor: p.hair, backgroundColor: pressed ? p.fill : "transparent" }]}>
      <SymbolView name={icon} size={12} tintColor={open ? p.ink : p.ink2} />
      <Text style={[styles.pillText, { color: open ? p.ink : p.ink2 }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wait: { flex: 1, alignItems: "center", justifyContent: "center" },
  content: { paddingBottom: 120 },
  lead: { fontSize: 17, lineHeight: 22, fontWeight: "500", letterSpacing: -0.43, paddingHorizontal: 20, paddingTop: 2, paddingBottom: 10 },
  pills: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8, paddingVertical: 18 },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32, paddingHorizontal: 13, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth },
  pillText: { fontSize: 14, lineHeight: 18 },
});
