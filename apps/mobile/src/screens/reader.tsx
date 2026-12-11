import type { MessageDetail } from "@terno/core";
import { initials, messageDate } from "@terno/client/format";
import { threadsChanged } from "@terno/client/query";
import { t } from "@terno/i18n";
import { Stack, useFocusEffect, useIsPreview, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRpc } from "../lib/use-rpc";
import { useClient } from "../client-context";
import { usePalette } from "../theme";
import { Avatar, colorOf } from "../ui/avatar";
import { Empty } from "../ui/empty";

/**
 * The conversation (design 04-reader), pushed with iOS's own transition in whichever tab's stack opened it: its subject,
 * then every message, oldest first, each with who wrote it, when and its words (plain text until the WebView reader of
 * Stage 2). Opening it marks it read, as the desktop does; the lists under it follow from their answers.
 */
export function Reader() {
  const p = usePalette();
  const router = useRouter();
  const client = useClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  const threadId = Number(id);
  const valid = Number.isInteger(threadId) && threadId > 0;
  const { data, error } = useRpc("threads.get", valid ? { threadId } : null, [threadsChanged([threadId])]);
  // only opening it reads it: never a long press's preview, nor the screen the preview loads under it before it's
  // opened, which isn't focused (Astra's review of plan 377 step 1, 11; seen on the simulator)
  const preview = useIsPreview();
  const unread = data?.thread.unread === true;
  useFocusEffect(
    useCallback(() => {
      // a failure leaves it unread, as it was
      if (unread && !preview) client.call("threads.act", { threadIds: [threadId], action: "markRead" }).catch(() => {});
    }, [client, unread, threadId, preview]),
  );
  if (!valid || (error && !data)) {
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
      {!data ? (
        <View style={[styles.wait, { backgroundColor: p.bg }]}>
          <ActivityIndicator accessibilityLabel={t("mobile.loading")} />
        </View>
      ) : (
        <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: p.bg }} contentContainerStyle={styles.page}>
          <Text accessibilityRole="header" style={[styles.subject, { color: p.ink }]}>
            {data.thread.subject || t("common.noSubject")}
          </Text>
          {data.messages.map((m, i) => (
            <Message key={m.id} message={m} first={i === 0} />
          ))}
        </ScrollView>
      )}
    </>
  );
}

function Message({ message, first }: { message: MessageDetail; first: boolean }) {
  const p = usePalette();
  const name = message.from.name || message.from.email;
  return (
    <View style={[styles.message, !first && { borderTopColor: p.hair, borderTopWidth: StyleSheet.hairlineWidth }]}>
      <View style={styles.from}>
        <Avatar initials={initials(name)} color={colorOf(message.from.email || name)} />
        <View style={styles.who}>
          <Text numberOfLines={1} style={[styles.name, { color: p.ink }]}>
            {name}
          </Text>
          <Text style={[styles.date, { color: p.ink2 }]}>{messageDate(message.date)}</Text>
        </View>
      </View>
      <Text selectable style={[styles.body, { color: p.inkRead }]}>
        {(message.bodyText ?? message.snippet).trim()}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: 20, paddingBottom: 40 },
  wait: { flex: 1, alignItems: "center", justifyContent: "center" },
  subject: { fontSize: 28, lineHeight: 34, fontWeight: "700", letterSpacing: 0.36, marginTop: 8, marginBottom: 8 },
  message: { paddingVertical: 16 },
  from: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 12 },
  who: { flex: 1, minWidth: 0 },
  name: { fontSize: 17, fontWeight: "600" },
  date: { fontSize: 15, marginTop: 2 },
  body: { fontSize: 17, lineHeight: 24 },
  pill: { marginTop: 16, minHeight: 44, paddingHorizontal: 20, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  pillText: { fontSize: 17, fontWeight: "500" },
});
