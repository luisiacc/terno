import { comingUpCount, drawn, feedRows, todayLead, type Drawn } from "@terno/client/feed";
import { todayBadge, type DigestRow } from "@terno/core";
import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { useMemo, useState, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSpace } from "../../../lib/space";
import { useRpc } from "../../../lib/use-rpc";
import { metrics, usePalette } from "../../../theme";
import { Empty } from "../../../ui/empty";
import { Loading, Pill } from "../../../ui/kit";
import { ConnectionLine } from "../../../ui/connection-line";
import { DigestItem, FeedItem } from "../../../ui/feed-row";
import { HeaderActions } from "../../../ui/header-actions";
import { LeaveProvider, ROW_MOVE, ROW_OUT, useLeaving } from "../../../ui/leaving";
import { useReduceMotion } from "../../../ui/reduce-motion";
import { swipeOpen } from "../../../ui/swipe-open";

const ASK = { held: [], history: { through: null } };

/**
 * What matters on the phone (plan 375 §4): the desktop's calm list (plan 324) under a large title. Its lead says the
 * numbers ("1 missed and 3 to do today. 5 waiting on you."); then one list with no headings, in the desktop's order
 * (`feedRows`), the newsletters' row after the open part, and the pills: Earlier (closed by default) and N coming up,
 * each opening its rows below them. Asked again whenever What matters changes (`todayChanged`), never polled. A row acted
 * on leaves at once and the rest glide into its place (plan 399 §3, `useLeaving`).
 */
export default function WhatMatters() {
  const p = usePalette();
  // plan 382 §6: a space's What matters
  const { reads } = useSpace();
  const { data: list, error } = useRpc("today.list", { ...ASK, ...reads }, ["todayChanged"]);
  const [comingOpen, setComingOpen] = useState(false);
  const [earlierOpen, setEarlierOpen] = useState(false);
  const reduced = useReduceMotion();
  const { gone, leave } = useLeaving(list);
  const now = list?.now ?? Date.now();
  const items = useMemo(() => {
    if (!list) return [];
    // Earlier's lines only while it's open (plan 324: closed by default)
    const rows = feedRows(list, { comingUpOpen: comingOpen, now }).filter((r) => earlierOpen || r.group !== "history");
    return drawn(rows, false).filter((d) => !gone.has(d.key));
  }, [list, comingOpen, earlierOpen, now, gone]);
  const title = (
    <>
      <Stack.Screen options={{ title: t("today.title") }} />
      <HeaderActions settings />
    </>
  );
  if (!list) {
    return (
      <>
        {title}
        {error ? (
          <Empty text={error} />
        ) : (
          <Loading label={t("today.title")} />
        )}
      </>
    );
  }
  const lead = todayLead(list.counts);
  const clear = todayBadge(list.counts) === 0;
  const coming = comingUpCount(list);
  const pills = (
    <View style={styles.pills}>
      <Pill label={t("today.history")} icon={earlierOpen ? "up" : "down"} expanded={earlierOpen} onPress={() => setEarlierOpen(!earlierOpen)} />
      {coming > 0 && <Pill label={t("whatMatters.comingUpPill", { count: coming })} icon="calendar" expanded={comingOpen} onPress={() => setComingOpen(!comingOpen)} />}
    </View>
  );
  return (
    <>
      {title}
      <LeaveProvider value={leave}>
        <Animated.FlatList
          contentInsetAdjustmentBehavior="automatic"
          style={{ backgroundColor: p.bg }}
          contentContainerStyle={styles.content}
          data={items}
          keyExtractor={(d) => d.key}
          // rows close a gap (a row done) or make room (its Undo, Earlier opening) by gliding, not jumping
          itemLayoutAnimation={reduced ? undefined : ROW_MOVE}
          onScrollBeginDrag={swipeOpen.closeAny}
          ListHeaderComponent={
            <>
              <ConnectionLine />
              <Text accessibilityRole="summary" style={[styles.lead, { color: p.sentence }]}>
                {clear ? t("today.empty") : [lead.due, lead.waiting].filter(Boolean).join(" ")}
              </Text>
            </>
          }
          renderItem={({ item, index }) => (
            <Animated.View exiting={reduced ? undefined : ROW_OUT}>
              <Entry d={item} now={now} first={index === 0 || items[index - 1]?.type === "pills"} digest={list.digest} pills={pills} />
            </Animated.View>
          )}
        />
      </LeaveProvider>
    </>
  );
}

function Entry({ d, now, first, digest, pills }: { d: Drawn; now: number; first: boolean; digest: DigestRow | null; pills: ReactNode }) {
  if (d.type === "pills") return pills;
  if (d.type === "digest") return digest ? <DigestItem digest={digest} first={first} /> : null;
  if (d.type === "item") return <FeedItem row={d.row} now={now} first={first} leaveKey={d.key} />;
  return null;
}

const styles = StyleSheet.create({
  content: { paddingBottom: 120 },
  lead: { fontSize: 17, lineHeight: 22, fontWeight: "500", letterSpacing: -0.43, paddingHorizontal: metrics.gutter, paddingTop: 2, paddingBottom: 16 },
  pills: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8, paddingVertical: 18 },
});
