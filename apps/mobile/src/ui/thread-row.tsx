import { Link } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { DemoThread } from "../demo";
import { usePalette } from "../theme";
import { Avatar } from "./avatar";

/** One conversation in a list (design 02-inbox): avatar, sender and date, subject, two lines of preview. */
export function ThreadRow({ thread, first }: { thread: DemoThread; first: boolean }) {
  const p = usePalette();
  return (
    <Link href={{ pathname: "/mail/[id]", params: { id: thread.id } }} asChild>
      <Pressable style={({ pressed }) => [styles.row, pressed && { backgroundColor: p.fill }]}>
        {!first && <View style={[styles.hair, { backgroundColor: p.hair }]} />}
        {thread.unread && <View style={[styles.unread, { backgroundColor: p.unread }]} />}
        <Avatar initials={thread.initials} color={thread.color} />
        <View style={styles.main}>
          <View style={styles.l1}>
            <Text numberOfLines={1} style={[styles.from, { color: thread.unread ? p.ink : p.inkRead }, thread.unread && styles.bold]}>
              {thread.from}
            </Text>
            {thread.count != null && (
              <View style={[styles.count, { backgroundColor: p.fill }]}>
                <Text style={[styles.countText, { color: p.ink2 }]}>{thread.count}</Text>
              </View>
            )}
            <Text style={[styles.date, { color: p.ink2 }]}>{thread.date}</Text>
          </View>
          <Text numberOfLines={1} style={[styles.subject, { color: thread.unread ? p.ink : p.inkRead }, thread.unread && styles.medium]}>
            {thread.subject}
          </Text>
          <Text numberOfLines={2} style={[styles.snippet, { color: p.ink2 }]}>
            {thread.snippet}
          </Text>
        </View>
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 12, paddingTop: 12, paddingBottom: 13, paddingHorizontal: 20 },
  hair: { position: "absolute", top: 0, left: 72, right: 0, height: StyleSheet.hairlineWidth },
  unread: { position: "absolute", left: 6, top: 19, width: 8, height: 8, borderRadius: 4 },
  main: { flex: 1, minWidth: 0 },
  l1: { flexDirection: "row", alignItems: "baseline", gap: 6 },
  from: { flex: 1, fontSize: 17, lineHeight: 22, letterSpacing: -0.41 },
  bold: { fontWeight: "600" },
  medium: { fontWeight: "500" },
  date: { fontSize: 15, lineHeight: 20 },
  count: { minWidth: 19, height: 18, paddingHorizontal: 5, borderRadius: 9, alignSelf: "center", alignItems: "center", justifyContent: "center" },
  countText: { fontSize: 12, fontWeight: "500" },
  subject: { fontSize: 15, lineHeight: 20, letterSpacing: -0.24, marginTop: 1 },
  snippet: { fontSize: 15, lineHeight: 20, letterSpacing: -0.24, marginTop: 1 },
});
