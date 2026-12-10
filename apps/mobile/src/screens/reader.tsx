import { initials, messageDate } from "@terno/client/format";
import { t } from "@terno/i18n";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { demoThread } from "../demo";
import { usePalette } from "../theme";
import { Avatar } from "../ui/avatar";
import { Empty } from "../ui/empty";

/** The conversation (design 04-reader), pushed with iOS's own transition in whichever tab's stack opened it. */
export function Reader() {
  const p = usePalette();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const thread = demoThread(id);
  if (!thread) {
    // a link to a conversation that isn't here (gone, or a stale deep link): say so, and the way back
    return (
      <>
        <Stack.Screen options={{ title: "", headerLargeTitleEnabled: false }} />
        <Empty text={t("mobile.reader.missing")}>
          <Pressable accessibilityRole="button" onPress={() => router.replace("/mail")} style={[styles.pill, { backgroundColor: p.fill }]}>
            <Text style={[styles.pillText, { color: p.accent }]}>{t("review.empty.inbox")}</Text>
          </Pressable>
        </Empty>
      </>
    );
  }
  return (
    <>
      <Stack.Screen options={{ title: "", headerLargeTitleEnabled: false }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: p.bg }} contentContainerStyle={styles.page}>
        <Text accessibilityRole="header" style={[styles.subject, { color: p.ink }]}>
          {thread.subject}
        </Text>
        <View style={styles.from}>
          <Avatar initials={initials(thread.from)} color={thread.color} />
          <View style={styles.who}>
            <Text style={[styles.name, { color: p.ink }]}>{thread.from}</Text>
            <Text style={[styles.date, { color: p.ink2 }]}>{messageDate(thread.at)}</Text>
          </View>
        </View>
        <Text style={[styles.body, { color: p.inkRead }]}>{thread.snippet}</Text>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: 20, paddingBottom: 40 },
  subject: { fontSize: 28, lineHeight: 34, fontWeight: "700", letterSpacing: 0.36, marginTop: 8, marginBottom: 16 },
  from: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 16 },
  who: { flex: 1 },
  name: { fontSize: 17, fontWeight: "600" },
  date: { fontSize: 15, marginTop: 2 },
  body: { fontSize: 17, lineHeight: 24 },
  pill: { marginTop: 16, minHeight: 44, paddingHorizontal: 20, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  pillText: { fontSize: 17, fontWeight: "500" },
});
