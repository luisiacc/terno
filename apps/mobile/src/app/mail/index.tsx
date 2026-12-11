import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { ActivityIndicator, FlatList, StyleSheet, View } from "react-native";
import { useRpc } from "../../lib/use-rpc";
import { usePalette } from "../../theme";
import { Empty } from "../../ui/empty";
import { ThreadRow } from "../../ui/thread-row";

const INBOX = { view: "inbox" as const, limit: 100 };

/** The Inbox (design 02-inbox), asked again whenever mail changes (`changed`: a conversation read, archived, arrived). */
export default function Inbox() {
  const p = usePalette();
  const { data, error } = useRpc("threads.list", INBOX, ["changed"]);
  return (
    <>
      <Stack.Screen options={{ title: t("view.inbox") }} />
      {!data ? (
        error ? (
          <Empty text={error} />
        ) : (
          <View style={[styles.wait, { backgroundColor: p.bg }]}>
            <ActivityIndicator accessibilityLabel={t("view.inbox")} />
          </View>
        )
      ) : (
        <FlatList
          contentInsetAdjustmentBehavior="automatic"
          style={{ backgroundColor: p.bg }}
          data={data.items}
          keyExtractor={(x) => String(x.id)}
          contentContainerStyle={{ flexGrow: 1 }}
          ListEmptyComponent={<Empty inList text={t("list.empty.inboxTitle")} />}
          renderItem={({ item, index }) => <ThreadRow thread={item} tab="mail" first={index === 0} />}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  wait: { flex: 1, alignItems: "center", justifyContent: "center" },
});
