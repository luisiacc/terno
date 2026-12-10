import { Stack, useLocalSearchParams } from "expo-router";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { demoThread } from "../../demo";
import { usePalette } from "../../theme";
import { Avatar } from "../../ui/avatar";

/** The conversation (design 04-reader), pushed with iOS's own transition. */
export default function Reader() {
  const p = usePalette();
  const { id } = useLocalSearchParams<{ id: string }>();
  const thread = demoThread(id);
  if (!thread) return null;
  return (
    <>
      <Stack.Screen options={{ title: "", headerLargeTitleEnabled: false }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: p.bg }} contentContainerStyle={styles.page}>
        <Text style={[styles.subject, { color: p.ink }]}>{thread.subject}</Text>
        <View style={styles.from}>
          <Avatar initials={thread.initials} color={thread.color} />
          <View style={styles.who}>
            <Text style={[styles.name, { color: p.ink }]}>{thread.from}</Text>
            <Text style={[styles.date, { color: p.ink2 }]}>{thread.date}</Text>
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
});
