import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { useState } from "react";
import { FlatList } from "react-native";
import { DEMO_THREADS } from "../../demo";
import { usePalette } from "../../theme";
import { Empty } from "../../ui/empty";
import { ThreadRow } from "../../ui/thread-row";

export default function Search() {
  const p = usePalette();
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const found = q ? DEMO_THREADS.filter((x) => `${x.from} ${x.subject} ${x.snippet}`.toLowerCase().includes(q)) : [];
  return (
    <>
      <Stack.Screen
        options={{
          title: t("common.search"),
          headerSearchBarOptions: { placeholder: t("common.search"), onChangeText: (e) => setQuery(e.nativeEvent.text) },
        }}
      />
      {q && found.length === 0 ? (
        <Empty text={t("list.empty.searchTitle", { query: query.trim() })} />
      ) : (
        <FlatList
          contentInsetAdjustmentBehavior="automatic"
          style={{ backgroundColor: p.bg }}
          data={found}
          keyExtractor={(x) => x.id}
          renderItem={({ item, index }) => <ThreadRow thread={item} tab="search" first={index === 0} />}
        />
      )}
    </>
  );
}
