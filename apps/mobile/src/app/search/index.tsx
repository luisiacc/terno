import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { useState } from "react";
import { FlatList } from "react-native";
import { useRpc } from "../../lib/use-rpc";
import { usePalette } from "../../theme";
import { Empty } from "../../ui/empty";
import { ThreadRow } from "../../ui/thread-row";

/**
 * Search (design 06): iOS's own search tab, asking the backend's search as the words change. One list always: its empty
 * state is the hint before typing and "No results" after, so the large title's inset never changes under the bar.
 */
export default function Search() {
  const p = usePalette();
  const [query, setQuery] = useState("");
  const q = query.trim();
  const { data } = useRpc("threads.search", q ? { query: q, limit: 100 } : null, ["changed"]);
  const found = q ? (data?.items ?? []) : [];
  return (
    <>
      <Stack.Screen
        options={{
          title: t("common.search"),
          // the title stays while searching, so the results start below the bar, not under the status bar
          headerSearchBarOptions: { placeholder: t("common.search"), hideNavigationBar: false, onChangeText: (e) => setQuery(e.nativeEvent.text) },
        }}
      />
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        style={{ backgroundColor: p.bg }}
        contentContainerStyle={{ flexGrow: 1 }}
        data={found}
        keyExtractor={(x) => String(x.id)}
        ListEmptyComponent={!q ? <Empty inList text={t("mobile.search.hint")} /> : data ? <Empty inList text={t("list.empty.searchTitle", { query: q })} /> : undefined}
        renderItem={({ item, index }) => <ThreadRow thread={item} tab="search" first={index === 0} />}
      />
    </>
  );
}
