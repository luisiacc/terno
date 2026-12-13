import type { PageSource } from "@terno/client/paged";
import type { ListPlace } from "@terno/client/thread-actions";
import { FlashList } from "@shopify/flash-list";
import { useEffect, useMemo, useState, type ReactElement } from "react";
import { t } from "@terno/i18n";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Freeze } from "react-freeze";
import { useClient } from "../client-context";
import { usePaged } from "../lib/use-paged";
import { checkForMail, usePull } from "../lib/use-pull";
import type { ListTab } from "../routes";
import { usePalette } from "../theme";
import { Empty } from "./empty";
import { FailedLine } from "./failed-line";
import { listSight, SightContext } from "./list-sight";
import { useFlashListMotion } from "./list-motion";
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
 * sits over the rows (Search's Ask row, plan 380). `lines: false`: no hairline between rows (the Inbox, owner 2026-12-12).
 * `active` false (a pill not chosen, plan 425): the rows are frozen as they were (nothing under them renders, the scroll
 * stays) and the list notes changes instead of asking; the freeze is under `usePaged`, so the pause still reaches it, and
 * under the list's `Sight`, so a timer in its header hears it too (Codex code review, 8). `inert`: the rows shown aren't
 * for the words typed now (Search before its new words are asked): seen, never opened or acted on (code review, 4).
 */
export function ThreadList({ source, tab, label, empty, hint, keep = false, place, arriving, header, lines = true, active = true, inert = false }: { source: PageSource | null; tab: ListTab; label: string; empty: string; hint?: ReactElement; keep?: boolean; place?: ListPlace; arriving?: string; header?: ReactElement | null; lines?: boolean; active?: boolean; inert?: boolean }) {
  const p = usePalette();
  const [sight] = useState(listSight);
  useEffect(() => sight.set(active), [sight, active]);
  const client = useClient();
  const { items, loading, error, list, stale } = usePaged(source, keep, active);
  const still = stale || inert;
  const acts = useMemo<RowActs | undefined>(() => (place && list ? { place, list } : undefined), [place, list]);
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
        style={{ backgroundColor: p.bg }}
        contentContainerStyle={styles.content}
        data={items}
        extraData={acts}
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
        renderItem={({ item, index }) => <ThreadRow thread={item} tab={tab} first={!lines || index === 0} {...(acts ? { acts } : {})} inert={still} />}
      />
    </Freeze>
    </SightContext.Provider>
  );
}

const styles = StyleSheet.create({
  arriving: { marginTop: 14 },
  content: { flexGrow: 1 },
  wait: { flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 80 },
});
