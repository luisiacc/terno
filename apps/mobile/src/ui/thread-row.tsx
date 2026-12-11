import { initials, listDate } from "@terno/client/format";
import { threadLabel } from "@terno/client/thread-label";
import { formatNumber, t } from "@terno/i18n";
import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ThreadSummary } from "@terno/core";
import { readerHref, type ListTab } from "../routes";
import { metrics, usePalette } from "../theme";
import { Avatar, colorOf } from "./avatar";

/**
 * One conversation in a list (design 02-inbox): avatar, sender and date, subject, two lines of preview. It opens in the
 * stack of the tab it's listed in (`tab`), so Back returns here. One control for VoiceOver, named by `threadLabel`.
 */
export function ThreadRow({ thread, tab, first }: { thread: ThreadSummary; tab: ListTab; first: boolean }) {
  const p = usePalette();
  const router = useRouter();
  const date = listDate(thread.lastDate);
  const from = thread.fromName || thread.fromEmail;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={threadLabel({ ...thread, from, date })}
      onPress={() => router.push(readerHref(tab, String(thread.id)))}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: p.fill }]}
    >
      {!first && <View style={[styles.hair, { backgroundColor: p.hair }]} />}
      {thread.unread && <View style={[styles.unread, { backgroundColor: p.unread }]} />}
      <Avatar initials={initials(from)} color={colorOf(thread.fromEmail || from)} />
      <View style={styles.main}>
        <View style={styles.l1}>
          <Text numberOfLines={1} style={[styles.from, { color: thread.unread ? p.ink : p.inkRead }, thread.unread && styles.bold]}>
            {from}
          </Text>
          {thread.messageCount > 1 && (
            <View style={[styles.count, { backgroundColor: p.fill }]}>
              <Text style={[styles.countText, { color: p.ink2 }]}>{formatNumber(thread.messageCount)}</Text>
            </View>
          )}
          <Text style={[styles.date, { color: p.ink2 }]}>{date}</Text>
        </View>
        <Text numberOfLines={1} style={[styles.subject, { color: thread.unread ? p.ink : p.inkRead }, thread.unread && styles.medium]}>
          {thread.subject || t("common.noSubject")}
        </Text>
        <Text numberOfLines={2} style={[styles.snippet, { color: p.ink2 }]}>
          {thread.snippet}
        </Text>
      </View>
    </Pressable>
  );
}

const PAD_TOP = 12;
const AVATAR = 40;
const DOT = 8;

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 12, paddingTop: PAD_TOP, paddingBottom: 13, paddingHorizontal: 20 },
  hair: { position: "absolute", top: 0, left: metrics.hairInset, right: 0, height: StyleSheet.hairlineWidth },
  // on the avatar's middle
  unread: { position: "absolute", left: 6, top: PAD_TOP + (AVATAR - DOT) / 2, width: DOT, height: DOT, borderRadius: DOT / 2 },
  main: { flex: 1, minWidth: 0 },
  l1: { flexDirection: "row", alignItems: "baseline", gap: 6 },
  from: { flex: 1, fontSize: 17, lineHeight: 22, letterSpacing: -0.41 },
  bold: { fontWeight: "600" },
  medium: { fontWeight: "500" },
  date: { fontSize: 15, lineHeight: 20 },
  // grows with Dynamic Type: the pill's height follows its text, never clips it
  count: { minWidth: 19, minHeight: 18, paddingHorizontal: 5, paddingVertical: 1, borderRadius: 999, alignSelf: "center", alignItems: "center", justifyContent: "center" },
  countText: { fontSize: 12, fontWeight: "500" },
  subject: { fontSize: 15, lineHeight: 20, letterSpacing: -0.24, marginTop: 1 },
  snippet: { fontSize: 15, lineHeight: 20, letterSpacing: -0.24, marginTop: 1 },
});
