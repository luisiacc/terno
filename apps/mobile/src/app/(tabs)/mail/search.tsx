import { t } from "@terno/i18n";
import { Stack, useNavigation } from "expo-router";
import type { ListPlace } from "@terno/client/thread-actions";
import { useEffect, useMemo, useRef, useState } from "react";
import type { SearchBarCommands } from "react-native-screens";
import { useSpace } from "../../../lib/space";
import { useSettled } from "../../../lib/use-settled";
import { usePalette } from "../../../theme";
import { Empty } from "../../../ui/empty";
import { groundOptions, listGround, useListCards } from "../../../ui/list-look";
import { ThreadList } from "../../../ui/thread-list";

/**
 * Search (design 06), from the Mail bar's Search (plan 431): pushed on Mail's stack, the field focused once it's in place,
 * asking the backend's search as the words change, a page at a time. A result opens in Mail's stack, and Back finds the
 * results as they were (the field isn't focused again). One list always: before typing its empty state is the hint, after
 * it "No results". Search is only search: Ask is its own tab (the owner took the "Ask your mail" row out, plan 431).
 */
/** how long the words hold still before the list asks (plan 425) */
const SEARCH_SETTLE_MS = 150;

/** the native stack's own event, which the router's navigation type doesn't name */
type StackEvents = { addListener(type: "transitionEnd", listener: (e: { data?: { closing?: boolean } }) => void): () => void };

export default function Search() {
  const navigation = useNavigation();
  const p = usePalette();
  // plan 454: the results on the canvas under cards
  const ground = listGround(p, useListCards());
  const [query, setQuery] = useState("");
  const q = query.trim();
  // plan 382 §6: a search in a space looks in its accounts
  const { reads } = useSpace();
  // the list asks once the words hold still a moment (plan 425: not once per key)
  const asked = useSettled(q, SEARCH_SETTLE_MS, "");
  const source = useMemo(() => (asked ? { search: { query: asked, ...reads } } : null), [asked, reads]);
  // a search looks everywhere and keeps its rows where they are after an act (they show where they went)
  const place = useMemo<ListPlace>(() => ({ view: "all", categoryId: null, reviewCategoryId: null, folder: null, query: asked }), [asked]);
  // the field takes the keyboard once the push has landed (iOS's search bar has no autoFocus), never again on Back
  const field = useRef<SearchBarCommands>(null);
  const focused = useRef(false);
  useEffect(
    () =>
      (navigation as unknown as StackEvents).addListener("transitionEnd", (e) => {
        if (focused.current || e.data?.closing) return;
        focused.current = true;
        field.current?.focus();
      }),
    [navigation],
  );
  // the same options while the colors are (a new object sets the native bar again)
  const options = useMemo(
    () => ({
      ...groundOptions(ground),
      title: t("common.search"),
      headerLargeTitleEnabled: false,
      headerSearchBarOptions: {
        ref: field,
        placeholder: t("common.search"),
        hideNavigationBar: false,
        onChangeText: (e: { nativeEvent: { text: string } }) => setQuery(e.nativeEvent.text),
        // Android's bar closes by its ←, leaving the words behind: closing it ends the search (plan 384, Neon 8)
        onClose: () => setQuery(""),
        // Android's Back leaves the page, never only folds the bar first: Search is a page of its own now (Astra's
        // code review, 5)
        disableBackButtonOverride: true,
        textColor: p.ink,
        hintTextColor: p.ink3,
        headerIconColor: p.accent,
        tintColor: p.accent,
      },
    }),
    [p, ground],
  );
  return (
    <>
      <Stack.Screen options={options} />
      <ThreadList source={source} tab="mail" label={t("common.search")} empty={t("list.empty.searchTitle", { query: asked })} hint={<Empty inList text={t("mobile.search.hint")} />} keep searches inert={q !== asked} place={place} />
    </>
  );
}
