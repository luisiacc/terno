import { askOffered } from "@terno/client/ai-offer";
import { t } from "@terno/i18n";
import { Stack, useNavigation, useRouter, type Href } from "expo-router";
import type { ListPlace } from "@terno/client/thread-actions";
import { useEffect, useMemo, useRef, useState } from "react";
import type { SearchBarCommands } from "react-native-screens";
import { useClient } from "../../../client-context";
import { askSession } from "../../../lib/ask";
import { useBoot } from "../../../lib/boot";
import { aiOffer } from "../../../lib/offer";
import { useSpace } from "../../../lib/space";
import { useSettled } from "../../../lib/use-settled";
import { usePalette } from "../../../theme";
import { ASK_ROUTE } from "../../../routes";
import { AskRow } from "../../../ui/ask-row";
import { Empty } from "../../../ui/empty";
import { ThreadList } from "../../../ui/thread-list";

/**
 * Search (design 06), from the Mail bar's Search (plan 431): pushed on Mail's stack, the field focused once it's in place,
 * asking the backend's search as the words change, a page at a time. A result opens in Mail's stack, and Back finds the
 * results as they were (the field isn't focused again). One list always: before typing its empty state is the hint, after
 * it "No results". Where Ask is offered (plan 380 §6), with words typed, "Ask your mail" heads the list: the words asked
 * as a question on the Ask tab.
 */
/** how long the words hold still before the list asks (plan 425) */
const SEARCH_SETTLE_MS = 150;

/** the native stack's own event, which the router's navigation type doesn't name */
type StackEvents = { addListener(type: "transitionEnd", listener: (e: { data?: { closing?: boolean } }) => void): () => void };

export default function Search() {
  const client = useClient();
  const router = useRouter();
  const navigation = useNavigation();
  const boot = useBoot();
  const p = usePalette();
  const [query, setQuery] = useState("");
  const q = query.trim();
  // plan 382 §6: a search in a space looks in its accounts
  const { reads } = useSpace();
  // the list asks once the words hold still a moment (plan 425: not once per key); Ask's row has them as typed
  const asked = useSettled(q, SEARCH_SETTLE_MS, "");
  const source = useMemo(() => (asked ? { search: { query: asked, ...reads } } : null), [asked, reads]);
  // a search looks everywhere and keeps its rows where they are after an act (they show where they went)
  const place = useMemo<ListPlace>(() => ({ view: "all", categoryId: null, reviewCategoryId: null, folder: null, query: asked }), [asked]);
  const asks = boot !== null && askOffered(aiOffer(boot));
  const ask = () => {
    // the space's Ask: its accounts only (plan 382, Astra's review, 2); the words typed, a new question
    const session = askSession(client, reads.accounts);
    session.reset();
    session.ask(q);
    // to the Ask tab's root, popping whatever its stack had open over it (a reader, the past questions), never a second
    // root pushed over them (Neon's critique, 6; Astra's code review, 2)
    router.dismissTo(ASK_ROUTE as Href);
  };
  const header = asks && q ? <AskRow question={q} onPress={ask} /> : null;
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
    [p],
  );
  return (
    <>
      <Stack.Screen options={options} />
      <ThreadList source={source} tab="mail" label={t("common.search")} empty={t("list.empty.searchTitle", { query: asked })} hint={<Empty inList text={t("mobile.search.hint")} />} keep searches inert={q !== asked} place={place} header={header} />
    </>
  );
}
