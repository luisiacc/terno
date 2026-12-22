import { momentsOfList } from "@terno/client/clear";
import { comingBucket, comingUpCount, drawn, feedRows, todayLead, type Drawn } from "@terno/client/feed";
import { showsFinished, todayBadge, type DigestRow } from "@terno/core";
import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useMemo, useState, type ReactNode } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated from "react-native-reanimated";
import { useClient } from "../../../client-context";
import { useBoot, useChangeSettings } from "../../../lib/boot";
import { useClearing } from "../../../lib/clearing";
import { useSpace } from "../../../lib/space";
import { checkForMail, usePull } from "../../../lib/use-pull";
import { useRpc } from "../../../lib/use-rpc";
import { useShown } from "../../../lib/use-shown";
import { fieldOf, metrics, usePalette } from "../../../theme";
import { Loading, Pill } from "../../../ui/kit";
import { ConnectionLine } from "../../../ui/connection-line";
import { NotifyCard } from "../../../ui/notify-ask";
import { FailedLine } from "../../../ui/failed-line";
import { DigestItem, FeedItem } from "../../../ui/feed-row";
import { LargeBarTitle, plainBar, seeThroughBar } from "../../../ui/bar-title";
import { ClearSky } from "../../../ui/clear-sky";
import { LightField, PanelCell, useFunMode } from "../../../ui/field";
import { GLASS } from "../../../ui/glass";
import { HeaderActions } from "../../../ui/header-actions";
import { LeaveProvider, ROW_IN, ROW_MOVE, ROW_OUT, useLeaving } from "../../../ui/leaving";
import { useReduceMotion } from "../../../ui/reduce-motion";
import { snack } from "../../../ui/snack-store";
import { swipeOpen } from "../../../ui/swipe-open";
import { type } from "../../../ui/type";

const ASK = { held: [], history: { through: null } };

/**
 * What matters on the phone (plan 375 §4): the desktop's calm list (plan 324) under a large title. Its lead says the
 * numbers ("1 missed and 3 for today. 5 waiting on you."); then one list with no headings, in the desktop's order
 * (`feedRows`), the newsletters' row after the open part, and the pills: Earlier and N coming up, each opening its rows
 * below them. Earlier is the desktop's: the "Show finished items" setting (`today.finished`, off by default), which is
 * what has the backend send the finished rows at all; Coming up is this screen's own. Asked again whenever What matters changes (`todayChanged`), never polled. A row acted
 * on leaves at once and the rest glide into its place (plan 399 §3, `useLeaving`). Pulling it down checks for new mail
 * and asks again, its indicator there until the answer; a failure says so with Retry (plan 400, Astra's review 12, 21).
 * Nothing needing you (plan 424): the desktop's clear sky in the lead's place, and with no item drawn under it, it and
 * what's left (the newsletters' row, the pills) sit in the middle of the screen. A pill opening rows there moves the group
 * to the top as one: the sky glides with the rows on their curve (`ROW_MOVE`) and the rows it opened fade in as it lands.
 * In Fun mode (plan 530) the page is a field of light that warms with what's late, its rows one glass panel (field.tsx).
 * Going clear while you watch (plan 477 §2), the sun comes up and the lead's sentence fades (`useClearing`).
 */
export default function WhatMatters() {
  const p = usePalette();
  const fun = useFunMode();
  const header = useHeaderHeight();
  const { height } = useWindowDimensions();
  // plan 382 §6: a space's What matters
  const { reads } = useSpace();
  const client = useClient();
  // the newsletters' row too: made, its senders left out, one archived (`changed`), as the desktop's; asked once on the way
  // back when it changed out of sight (`useRpc`)
  const { data: list, error, refresh } = useRpc("today.list", { ...ASK, ...reads }, ["todayChanged", "todayDigest", "changed"]);
  const pull = usePull(async () => {
    const checked = await checkForMail(client);
    return (await refresh()) && checked;
  }, JSON.stringify(reads));
  // its own answer's failure first, else the check for new mail's
  const failure = error ?? (pull.failed ? t("mobile.pull.failed") : null);
  const [comingOpen, setComingOpen] = useState(false);
  const boot = useBoot();
  const saveSettings = useChangeSettings();
  // shown at once; its rows come with the answer the setting's change asks for (`todayChanged`)
  const earlierOpen = showsFinished(boot?.settings.today);
  // the pill last opened, in this space, and the rows drawn then: what it opens arrives (`ROW_IN`), never a first answer's
  // rows, another space's or a refresh's elsewhere (Codex's review)
  const [opened, setOpened] = useState<{ which: "coming" | "earlier"; space: string; before: ReadonlySet<string> } | null>(null);
  const space = JSON.stringify(reads);
  const reduced = useReduceMotion();
  const { gone, leave } = useLeaving(list);
  const now = list?.now ?? Date.now();
  const items = useMemo(() => {
    if (!list) return [];
    // Earlier's lines only while it's open: closing it hides them at once, before the answer without them
    const rows = feedRows(list, { comingUpOpen: comingOpen, now }).filter((r) => earlierOpen || r.group !== "history");
    return drawn(rows, false).filter((d) => !gone.has(d.key));
  }, [list, comingOpen, earlierOpen, now, gone]);
  // read once an answer comes, as the desktop's (plan 222)
  const moments = useMemo(() => (list ? momentsOfList(list) : []), [list]);
  // plan 477 §2: asked on every render, the first answer's too (before the early return below)
  const inSight = useShown();
  const rises = useClearing({ space, answer: list ?? null, clear: !!list && todayBadge(list.counts) === 0, shown: inSight });
  // under a see-through bar the page starts at the top: its middle is the middle of what the bar leaves, as without it
  const middle = fun && GLASS ? { minHeight: height - header } : styles.grow;
  const listed = !!list;
  const title = useMemo(() => (
    <>
      {/* the title beside you in the bar, no large title's band under it (owner, 2026-12-12) */}
      <Stack.Screen options={fun ? seeThroughBar(t("today.title"), p, fieldOf(p).base, listed) : plainBar(t("today.title"), p)} />
      <LargeBarTitle title={t("today.title")} />
      <HeaderActions settings />
    </>
  ), [p, fun, listed]);
  if (!list) {
    return (
      <View style={styles.page}>
        {title}
        {error ? (
          <FailedLine where="screen" text={error} onRetry={pull.retry} />
        ) : (
          <Loading label={t("today.title")} {...(fun ? { ground: "transparent" } : {})} />
        )}
        {fun && <LightField late={null} space={space} moves={inSight} />}
      </View>
    );
  }
  const lead = todayLead(list.counts);
  const clear = todayBadge(list.counts) === 0;
  const coming = comingUpCount(list);
  // the sky in the middle while nothing's drawn under it but the newsletters' row and the pills (owner, 2026-12-12)
  const centered = clear && !items.some((d) => d.type === "item");
  const pressed = (which: "coming" | "earlier", opens: boolean, then: () => void) => () => {
    setOpened(opens ? { which, space, before: new Set(items.map((d) => d.key)) } : null);
    then();
  };
  const arrives = (d: Drawn): boolean => {
    if (reduced || !opened || opened.space !== space || opened.before.has(d.key) || d.type !== "item") return false;
    return opened.which === "earlier" ? d.row.group === "history" : comingBucket(d.row.group) !== null;
  };
  const pills = (
    <View style={styles.pills}>
      <Pill label={t("today.history")} icon={earlierOpen ? "up" : "down"} expanded={earlierOpen} onPress={pressed("earlier", !earlierOpen, () => void saveSettings({ today: { finished: !earlierOpen } }).then((ok) => ok || snack.error(t("mobile.settings.saveFailed"))))} />
      {coming > 0 && <Pill label={t("whatMatters.comingUpPill", { count: coming })} icon="calendar" expanded={comingOpen} onPress={pressed("coming", !comingOpen, () => setComingOpen(!comingOpen))} />}
    </View>
  );
  return (
    <View style={styles.page}>
      {title}
      <LeaveProvider value={leave}>
        <Animated.FlatList
          contentInsetAdjustmentBehavior="automatic"
          style={fun ? undefined : { backgroundColor: p.bg }}
          contentContainerStyle={centered ? [styles.content, middle] : styles.content}
          // the space above and below shared: the sky and what follows it in the middle
          ListHeaderComponentStyle={centered ? styles.grow : undefined}
          ListFooterComponentStyle={centered ? styles.grow : undefined}
          data={items}
          keyExtractor={(d) => d.key}
          // rows close a gap (a row done) or make room (its Undo, Earlier opening) by gliding, not jumping
          itemLayoutAnimation={reduced ? undefined : ROW_MOVE}
          onScrollBeginDrag={swipeOpen.closeAny}
          refreshing={pull.refreshing}
          onRefresh={pull.onRefresh}
          // centered, an empty footer holds the half below (a footer's style needs a footer)
          ListFooterComponent={failure ? <FailedLine text={failure} onRetry={pull.retry} /> : centered ? <View /> : undefined}
          ListHeaderComponent={
            <>
              <ConnectionLine />
              <NotifyCard on="matters" />
              {clear ? (
                <View style={centered ? styles.skyCentered : styles.sky}>
                  {/* leaving the middle (or coming back to it) it glides with the rows under it, never jumping ahead of them */}
                  <Animated.View layout={reduced ? undefined : ROW_MOVE}>
                    <ClearSky moments={moments} rises={rises} />
                  </Animated.View>
                </View>
              ) : (
                // the sentence fades as the sky takes its place (plan 477 §2)
                <Animated.View exiting={reduced ? undefined : ROW_OUT}>
                  <Text accessibilityRole="summary" style={[type.subhead, styles.lead, { color: fun ? p.byline : p.sentence }]}>
                    {[lead.due, lead.waiting].filter(Boolean).join(" ")}
                  </Text>
                </Animated.View>
              )}
            </>
          }
          renderItem={({ item, index }) => (
            <Animated.View entering={arrives(item) ? ROW_IN : undefined} exiting={reduced ? undefined : ROW_OUT}>
              <Entry d={item} now={now} first={!onPanel(items[index - 1])} last={!onPanel(items[index + 1])} glass={fun} digest={list.digest} pills={pills} />
            </Animated.View>
          )}
        />
      </LeaveProvider>
      {/* after the list, drawn behind it: the tab bar and the header look for the page's scroll view in its first view */}
      {fun && <LightField late={list.counts.missed + list.counts.overdue} space={space} moves={inSight} />}
    </View>
  );
}

/** a row of the glass panel: what breaks a run of them (the pills, the list's ends) rounds it */
const onPanel = (d: Drawn | undefined): boolean => d?.type === "item" || d?.type === "digest";

function Entry({ d, now, first, last, glass, digest, pills }: { d: Drawn; now: number; first: boolean; last: boolean; glass: boolean; digest: DigestRow | null; pills: ReactNode }) {
  if (d.type === "pills") return pills;
  const row = d.type === "digest" ? digest && <DigestItem digest={digest} first={first} glass={glass} /> : d.type === "item" ? <FeedItem row={d.row} now={now} first={first} leaveKey={d.key} glass={glass} /> : null;
  return glass && row ? <PanelCell first={first} last={last}>{row}</PanelCell> : row;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { paddingBottom: 120 },
  // the rows' role, the subhead (plan 450)
  lead: { fontWeight: "500", paddingHorizontal: metrics.gutter, paddingTop: 2, paddingBottom: 16 },
  pills: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8, paddingVertical: 18 },
  grow: { flexGrow: 1 },
  sky: { paddingTop: 8, paddingBottom: 20 },
  // at the foot of the header's half, so it and the rows after it meet in the middle
  skyCentered: { flexGrow: 1, justifyContent: "flex-end", paddingBottom: 20 },
});
