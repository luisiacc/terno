import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import type { ListPlace } from "@terno/client/thread-actions";
import { useMemo, useState } from "react";
import { Empty } from "../../../ui/empty";
import { HeaderActions } from "../../../ui/header-actions";
import { ThreadList } from "../../../ui/thread-list";

/**
 * Search (design 06): iOS's own search tab, asking the backend's search as the words change, a page at a time. One list
 * always: before typing its empty state is the hint, after it "No results", so the large title's inset never changes
 * under the bar.
 */
export default function Search() {
  const [query, setQuery] = useState("");
  const q = query.trim();
  const source = useMemo(() => (q ? { search: { query: q } } : null), [q]);
  // a search looks everywhere and keeps its rows where they are after an act (they show where they went)
  const place = useMemo<ListPlace>(() => ({ view: "all", categoryId: null, reviewCategoryId: null, folder: null, query: q }), [q]);
  return (
    <>
      <Stack.Screen
        options={{
          title: t("common.search"),
          // the title stays while searching, so the results start below the bar, not under the status bar
          headerSearchBarOptions: { placeholder: t("common.search"), hideNavigationBar: false, onChangeText: (e) => setQuery(e.nativeEvent.text) },
        }}
      />
      {/* the account button, on every tab's root (Astra's step 6 review, 5) */}
      <HeaderActions settings />
      <ThreadList source={source} tab="search" label={t("common.search")} empty={t("list.empty.searchTitle", { query: q })} hint={<Empty inList text={t("mobile.search.hint")} />} keep place={place} />
    </>
  );
}
