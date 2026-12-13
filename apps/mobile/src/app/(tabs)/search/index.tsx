import { askOffered } from "@terno/client/ai-offer";
import { t } from "@terno/i18n";
import { Stack, useRouter, type Href } from "expo-router";
import type { ListPlace } from "@terno/client/thread-actions";
import { useMemo, useState } from "react";
import { useClient } from "../../../client-context";
import { askSession } from "../../../lib/ask";
import { useBoot } from "../../../lib/boot";
import { aiOffer } from "../../../lib/offer";
import { useSpace } from "../../../lib/space";
import { useSettled } from "../../../lib/use-settled";
import { usePalette } from "../../../theme";
import { ASK_HISTORY_ROUTE, ASK_ROUTE } from "../../../routes";
import { AskRow } from "../../../ui/ask-row";
import { Empty } from "../../../ui/empty";
import { HeaderActions } from "../../../ui/header-actions";
import { ThreadList } from "../../../ui/thread-list";

/**
 * Search (design 06): iOS's own search tab, asking the backend's search as the words change, a page at a time. One list
 * always: before typing its empty state is the hint, after it "No results", so the large title's inset never changes
 * under the bar. Where Ask is offered (plan 380 §6), "Ask your mail" heads the list (the words typed asked as a question)
 * and the ⋯ has the past questions.
 */
/** how long the words hold still before the list asks (plan 425) */
const SEARCH_SETTLE_MS = 150;

export default function Search() {
  const client = useClient();
  const router = useRouter();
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
    // the space's Ask: its accounts only (plan 382, Astra's review, 2)
    const session = askSession(client, reads.accounts);
    // a new question each time: the words typed, or Ask's own page to type one
    session.reset();
    if (q) session.ask(q);
    router.push(ASK_ROUTE as Href);
  };
  const more = useMemo(() => (asks ? [{ key: "askHistory", label: t("palette.askHistory"), icon: "history" as const, onPress: () => router.push(ASK_HISTORY_ROUTE as Href) }] : null), [asks, router]);
  const header = asks ? <AskRow question={q} onPress={ask} /> : null;
  return (
    <>
      <Stack.Screen
        options={{
          title: t("common.search"),
          // the title stays while searching, so the results start below the bar, not under the status bar
          headerSearchBarOptions: {
            placeholder: t("common.search"),
            hideNavigationBar: false,
            onChangeText: (e) => setQuery(e.nativeEvent.text),
            // Android's bar closes by its ←, leaving the words behind: closing it ends the search (plan 384, Neon 8)
            onClose: () => setQuery(""),
            textColor: p.ink,
            hintTextColor: p.ink3,
            headerIconColor: p.accent,
            tintColor: p.accent,
          },
        }}
      />
      {/* the account button, on every tab's root (Astra's step 6 review, 5) */}
      <HeaderActions settings more={more} />
      <ThreadList source={source} tab="search" label={t("common.search")} empty={t("list.empty.searchTitle", { query: asked })} hint={<Empty inList text={t("mobile.search.hint")} />} keep searches inert={q !== asked} place={place} header={header} />
    </>
  );
}
