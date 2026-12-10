import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { FlatList } from "react-native";
import { DEMO_THREADS } from "../../demo";
import { usePalette } from "../../theme";
import { ThreadRow } from "../../ui/thread-row";

export default function Inbox() {
  const p = usePalette();
  return (
    <>
      <Stack.Screen options={{ title: t("view.inbox") }} />
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        style={{ backgroundColor: p.bg }}
        data={DEMO_THREADS}
        keyExtractor={(x) => x.id}
        renderItem={({ item, index }) => <ThreadRow thread={item} tab="mail" first={index === 0} />}
      />
    </>
  );
}
