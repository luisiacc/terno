import type { PageSource } from "@terno/client/paged";
import type { ListPlace } from "@terno/client/thread-actions";
import { rowMatchOf, type ThreadSummary } from "@terno/core";
import { FlashList, type ViewToken } from "@shopify/flash-list";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { t } from "@terno/i18n";
import { ActivityIndicator, Platform, StyleSheet, View } from "react-native";
import { Freeze } from "react-freeze";
import { useClient } from "../client-context";
import { searchOf } from "../lib/client-scope";
import { useExcerpts } from "../lib/use-excerpts";
import { usePaged } from "../lib/use-paged";
import { checkForMail, usePull } from "../lib/use-pull";
import { useShown } from "../lib/use-shown";
import type { ListTab } from "../routes";
import { usePalette } from "../theme";
import { Empty } from "./empty";
import { FailedLine } from "./failed-line";
import { listGround, useListCards } from "./list-look";
import { listSight, SightContext } from "./list-sight";
import { useFlashListMotion } from "./list-motion";
import { useReduceMotion } from "./reduce-motion";
import { swipeOpen } from "./swipe-open";
import { ThreadRow, type RowActs } from "./thread-row";

/**
 * Plan 397 §1: a list of conversations (a mailbox, a search's results), a page at a time (`usePaged`), recycled rows
 * (FlashList), asking the next page near the end. Pulling it down checks for new mail (`sync.now`) and asks again. The
 * list stays mounted from the start, its spinner inside it, so the native header's insets never change under it (Astra's
 * review, 10). `empty` is what it says with no rows (`arriving` instead while an account's first download runs); `hint` stands in while there's nothing to ask (Search before typing);
 * `keep` shows the last source's rows until the new one's come, shown but not opened or acted on (Astra's review, 3).
 * With `place` its rows act (swipes, menu) through the list. A failure says so in words with Retry, below the rows shown
 * (a later page that couldn't be had: Astra's step 2 review, 16) or in their place. The pull's indicator stays until the
 * list's answer has come, and a check or an ask that failed is said the same way (plan 400, Astra's review 12). `header`
 * sits over the rows (Search's Ask row, plan 380). Rows after the first carry a faint hairline (the owner, 2026-12-13),
 * or each is a card on the canvas where the phone's setting says (plan 454).
 * `active` false (a pill not chosen, plan 425): the rows are frozen as they were (nothing under them renders, the scroll
 * stays) and the list notes changes instead of asking; the freeze is under `usePaged`, so the pause still reaches it, and
 * under the list's `Sight`, so a timer in its header hears it too (Codex code review, 8). `inert`: the rows shown aren't
 * for the words typed now (Search before its new words are asked): seen, never opened or acted on (code review, 4).
 * Plan 428: a search's rows show why they're there, by the question they answer (kept rows by theirs): its words marked,
 * and for a row whose own words don't show it, the sentence it matched in, asked for the rows on screen. Only a list that
 * shows search results (`searches`, fixed at mount) tracks its rows on screen: a mailbox's scroll pays nothing for it
 * (Codex code review, 7). Nothing is asked while its rows are inert or stale, or it isn't in sight (review, 3).
 * `showsNew` (plan 481): new mail coming in above while you're at the top scrolls into view. Only a list that rests at
 * offset 0, under an opaque bar (the Inbox's): under a pushed mailbox's large transparent title the scroll would end under
 * it. iOS, and never under Reduce Motion (the scroll is animated): there it holds your place, as before.
 */
export function ThreadList({ source, tab, label, empty, hint, keep = false, place, arriving, header, active = true, inert = false, searches = false, showsNew = false }: { source: PageSource | null; tab: ListTab; label: string; empty: string; hint?: ReactElement; keep?: boolean; place?: ListPlace; arriving?: string; header?: ReactElement | null; active?: boolean; inert?: boolean; searches?: boolean; showsNew?: boolean }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  const cards = useListCards();
  const [sight] = useState(listSight);
  useEffect(() => sight.set(active), [sight, active]);
  const client = useClient();
  const { items, loading, error, list, stale, of } = usePaged(source, keep, active);
  const still = stale || inert;
  // plan 428: one match per question the rows answer
  const [tracks] = useState(searches);
  const shown = useShown();
  const query = useMemo(() => (tracks ? searchOf(of) : null), [tracks, of]);
  const match = useMemo(() => (query ? rowMatchOf(query) : null), [of, query]);
  const excerpts = useExcerpts(match ? of : null, query, match, ROW_WORDS);
  // the rows on screen, by index (FlashList reports none when rows change under the same indices): never React state
  const seen = useRef<{ first: number; last: number } | null>(null);
  const latest = useRef<{ items: readonly ThreadSummary[]; asking: boolean; want: (rows: readonly ThreadSummary[]) => void }>({ items, asking: false, want: excerpts.want });
  const wantSeen = useCallback(() => {
    const r = seen.current;
    const { items: rows, asking, want } = latest.current;
    // nothing to ask (out of sight, inert, nothing on screen): what was waiting goes too
    want(r && asking ? rows.slice(r.first, r.last + 1) : []);
  }, []);
  useEffect(() => {
    latest.current = { items, asking: match !== null && !still && active && shown, want: excerpts.want };
    wantSeen();
  }, [items, match, still, active, shown, excerpts.want, wantSeen]);
  const onViewable = useCallback(
    ({ viewableItems }: { viewableItems: ViewToken<ThreadSummary>[] }) => {
      const at = viewableItems.flatMap((v) => (v.index === null || v.index === undefined ? [] : [v.index]));
      seen.current = at.length ? { first: Math.min(...at), last: Math.max(...at) } : null;
      wantSeen();
    },
    [wantSeen],
  );
  const acts = useMemo<RowActs | undefined>(() => (place && list ? { place, list } : undefined), [place, list]);
  // plan 454: the setting changing redraws the rows FlashList holds, whose data hasn't (Codex's critique, 6)
  const extra = useMemo(() => ({ acts, match, byThread: excerpts.byThread, cards }), [acts, match, excerpts.byThread, cards]);
  // a row archived or brought back by Undo: the rows below glide into place (list-motion)
  const flash = useFlashListMotion<(typeof items)[number]>();
  const pull = usePull(async () => {
    const checked = await checkForMail(client);
    return (await list?.refresh()) !== "failed" && checked;
  }, source && JSON.stringify(source));
  // the list's own failure first (its rows are what's missing), else the check for new mail's
  const failure = error && list ? t("list.loadFailed.title") : pull.failed ? t("mobile.pull.failed") : null;
  const waiting = (
    <View style={styles.wait}>
      <ActivityIndicator accessibilityLabel={label} />
    </View>
  );
  return (
    <SightContext.Provider value={sight}>
    <Freeze freeze={!active}>
      <FlashList
        ref={flash}
        contentInsetAdjustmentBehavior="automatic"
        style={{ backgroundColor: listGround(p, cards) }}
        contentContainerStyle={cards ? styles.cards : styles.content}
        data={items}
        // plan 481: new mail coming in above while you're at the top scrolls into view (FlashList holds your place
        // when you're further down)
        {...(showsNew && Platform.OS === "ios" && !reduced ? { maintainVisibleContentPosition: SHOWS_NEW } : {})}
        extraData={extra}
        {...(tracks ? { onViewableItemsChanged: onViewable, viewabilityConfig: VIEWABLE } : {})}
        keyExtractor={(x) => String(x.id)}
        onEndReached={() => list?.more()}
        onEndReachedThreshold={1}
        // a row left swiped open closes as the list moves (swipe-open)
        onScrollBeginDrag={swipeOpen.closeAny}
        ListHeaderComponent={header}
        {...(source && list ? { refreshing: pull.refreshing, onRefresh: pull.onRefresh } : {})}
        ListEmptyComponent={
          !source ? hint : loading ? waiting : failure ? (
            <FailedLine where="list" text={failure} onRetry={pull.retry} />
          ) : arriving && !error ? (
            // an account's first download hasn't brought anything yet: it's coming, not empty (plan 379 §7)
            <Empty inList text={arriving}>
              <ActivityIndicator style={styles.arriving} />
            </Empty>
          ) : (
            <Empty inList text={error ?? empty} />
          )
        }
        ListFooterComponent={items.length > 0 && failure ? <FailedLine text={failure} onRetry={pull.retry} /> : null}
        renderItem={({ item, index }) => <ThreadRow thread={item} tab={tab} first={index === 0} {...(acts ? { acts } : {})} inert={still} match={match} excerpt={item.inSpam || item.inTrash ? undefined : excerpts.byThread.get(item.id)} icons card={cards} />}
      />
    </Freeze>
    </SightContext.Provider>
  );
}

/**
 * Plan 479: FlashList keeps the row you're on in place as rows come in above it (its default). Within this many points
 * of the top, the list then scrolls up to show them, a native animated scroll, so the rows glide down and the new mail
 * comes in from the top. Further down (reading row 20), nothing moves.
 */
const SHOWS_NEW = { autoscrollToTopThreshold: 40 };
/** plan 428: a row on screen as soon as half of it shows (no wait for a touch, no dwell: the asker has its own window) */
const VIEWABLE = { itemVisiblePercentThreshold: 50, minimumViewTime: 0, waitForInteraction: false };
/** what a phone row shows (what explains it): the sender's name or address, the subject, the preview */
const ROW_WORDS = (t: ThreadSummary) => [t.fromName || t.fromEmail, t.subject, t.snippet];

const styles = StyleSheet.create({
  arriving: { marginTop: 14 },
  content: { flexGrow: 1 },
  // cards: a gap over the first, as between two
  cards: { flexGrow: 1, paddingTop: 6 },
  wait: { flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 80 },
});
