import { connectionLine } from "@terno/client/connection";
import { syncFacts } from "@terno/core";
import { t } from "@terno/i18n";
import { useContext, useEffect, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { useClient } from "../client-context";
import { useBoot } from "../lib/boot";
import { connectionAnnouncer } from "../lib/connection-announce";
import { useCopied } from "../lib/copy";
import { usePalette } from "../theme";
import { Icon } from "./icon";
import { SightContext } from "./list-sight";
import { Pill } from "./kit";
import { type } from "./type";
import { useShown } from "../lib/use-shown";

/**
 * Date.now(), once a second while `ticking`, the app is on the screen, its screen is in front and its list the one shown
 * (nothing ticks otherwise: plan 425, Codex code review 8). The list's sight is heard, not rendered: a frozen pill's
 * line can't draw, but it stops.
 */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  const inFront = useShown();
  const sight = useContext(SightContext);
  useEffect(() => {
    if (!ticking || !inFront) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const run = () => {
      if (timer) clearInterval(timer);
      timer = null;
      if (AppState.currentState !== "active" || !sight.shown()) return;
      setNow(Date.now());
      timer = setInterval(() => setNow(Date.now()), 1000);
    };
    run();
    const sub = AppState.addEventListener("change", run);
    const offSight = sight.on(run);
    return () => {
      if (timer) clearInterval(timer);
      sub.remove();
      offSight();
    };
  }, [ticking, inFront, sight]);
  return now;
}

/** one for every screen with the line: moving between them says nothing again */
const announce = connectionAnnouncer((text) => AccessibilityInfo.announceForAccessibility(text));

/**
 * Plan 381 §7: one quiet line at the top of the Mail tab's lists and What matters while an account can't reach its
 * server, in plan 20's words (shared with the desktop's pill): "Offline", when it tries again, Retry Now; "Reconnecting…"
 * while it does. Nothing otherwise. The state is said to VoiceOver when it changes, never the countdown.
 * Plan 451: Retry Now works while it reconnects too (a pass that hangs would otherwise hold the line for good), and a
 * long press copies the syncing's details (`sync.details`) for a report, the line saying Copied for a moment.
 */
export function ConnectionLine() {
  const accounts = useBoot()?.accounts;
  const offline = !!accounts?.some((a) => a.syncState.connection);
  useEffect(() => {
    if (!offline) announce(null, false);
  }, [offline]);
  if (!offline || !accounts) return null;
  return <Line accounts={accounts} />;
}

function Line({ accounts }: { accounts: NonNullable<ReturnType<typeof useBoot>>["accounts"] }) {
  const p = usePalette();
  const client = useClient();
  const counting = connectionLine(accounts, -Infinity);
  const now = useNow(counting?.retryAt != null && !counting.reconnecting);
  const line = connectionLine(accounts, now);
  const shown = useShown();
  const { said, copy, failed } = useCopied();
  // what this line was drawn from beside the backend's own view (a screen that missed a change shows up as a difference),
  // known values only (Codex code review 3); details that can't be had say so, the clipboard left as it was (review 9)
  const copyDetails = () =>
    void client.call("sync.details", {}).then(
      (details) => copy(JSON.stringify({ shown: { at: Date.now(), accounts: accounts.map((a) => ({ id: a.id, ...syncFacts(a.syncState) })) }, details }, null, 2)),
      failed,
    );
  // the state, said to VoiceOver as it changes (iOS reads no live region); the countdown ticks silently (Astra's review, 15)
  const title = line?.title ?? null;
  useEffect(() => announce(title, shown), [title, shown]);
  if (!line) return null;
  return (
    <View style={[styles.line, { borderBottomColor: p.hair }]}>
      {line.reconnecting ? <ActivityIndicator size="small" /> : <Icon name="offline" size={14} color={p.ink2} />}
      {/* one element for VoiceOver: the state (a summary, its words only) with the copy as its action (Codex code review 10) */}
      <Pressable
        style={styles.words}
        accessibilityRole="summary"
        accessibilityLabel={said ?? line.title}
        onLongPress={copyDetails}
        accessibilityActions={[{ name: "copyDetails", label: t("connection.copyDetails") }]}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === "copyDetails") copyDetails();
        }}
      >
        <Text numberOfLines={1} style={[type.footnote, styles.title, { color: p.ink }]}>
          {said ?? line.title}
        </Text>
        {line.when && (
          <Text accessibilityElementsHidden importantForAccessibility="no-hide-descendants" numberOfLines={1} style={[type.footnote, { color: p.ink2 }]}>
            {line.when}
          </Text>
        )}
      </Pressable>
      <Pill label={t("connection.retryNow")} onPress={() => void client.call("sync.now", { reason: "user" }).catch(() => {})} />
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 20, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  words: { flex: 1, minWidth: 0 },
  title: { fontWeight: "500" },
});
