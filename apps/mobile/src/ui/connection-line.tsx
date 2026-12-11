import { connectionLine } from "@terno/client/connection";
import { t } from "@terno/i18n";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, AppState, StyleSheet, Text, View } from "react-native";
import { useClient } from "../client-context";
import { useBoot } from "../lib/boot";
import { connectionAnnouncer } from "../lib/connection-announce";
import { usePalette } from "../theme";
import { Icon } from "./icon";
import { Pill } from "./kit";
import { type } from "./type";

/** Date.now(), once a second while `ticking` and the app is on the screen (nothing ticks otherwise) */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const run = () => {
      if (timer) clearInterval(timer);
      timer = null;
      setNow(Date.now());
      if (AppState.currentState === "active") timer = setInterval(() => setNow(Date.now()), 1000);
    };
    run();
    const sub = AppState.addEventListener("change", run);
    return () => {
      if (timer) clearInterval(timer);
      sub.remove();
    };
  }, [ticking]);
  return now;
}

/** one for every screen with the line: moving between them says nothing again */
const announce = connectionAnnouncer((text) => AccessibilityInfo.announceForAccessibility(text));

/**
 * Plan 381 §7: one quiet line at the top of the Mail tab's lists and What matters while an account can't reach its
 * server, in plan 20's words (shared with the desktop's pill): "Offline", when it tries again, Retry Now; "Reconnecting…"
 * while it does. Nothing otherwise. The state is said to VoiceOver when it changes, never the countdown.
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

/** this screen is in front and the app on the screen */
function useShown(): boolean {
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(() => AppState.currentState === "active");
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => setActive(state === "active"));
    return () => sub.remove();
  }, []);
  return focused && active;
}

function Line({ accounts }: { accounts: NonNullable<ReturnType<typeof useBoot>>["accounts"] }) {
  const p = usePalette();
  const client = useClient();
  const counting = connectionLine(accounts, -Infinity);
  const now = useNow(counting?.retryAt != null && !counting.reconnecting);
  const line = connectionLine(accounts, now);
  const shown = useShown();
  // the state, said to VoiceOver as it changes (iOS reads no live region); the countdown ticks silently (Astra's review, 15)
  const title = line?.title ?? null;
  useEffect(() => announce(title, shown), [title, shown]);
  if (!line) return null;
  return (
    <View style={[styles.line, { borderBottomColor: p.hair }]}>
      {line.reconnecting ? <ActivityIndicator size="small" /> : <Icon name="offline" size={14} color={p.ink2} />}
      <View style={styles.words}>
        <Text accessibilityRole="summary" numberOfLines={1} style={[type.footnote, styles.title, { color: p.ink }]}>
          {line.title}
        </Text>
        {line.when && (
          <Text accessibilityElementsHidden importantForAccessibility="no-hide-descendants" numberOfLines={1} style={[type.footnote, { color: p.ink2 }]}>
            {line.when}
          </Text>
        )}
      </View>
      <Pill label={t("connection.retryNow")} disabled={line.reconnecting} onPress={() => void client.call("sync.now", { reason: "user" }).catch(() => {})} />
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 20, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  words: { flex: 1, minWidth: 0 },
  title: { fontWeight: "500" },
});
