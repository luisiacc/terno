import type { PageSource } from "@terno/client/paged";
import type { ListPlace } from "@terno/client/thread-actions";
import { FlashList } from "@shopify/flash-list";
import { useMemo, useState, type ReactElement } from "react";
import { t } from "@terno/i18n";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { useClient } from "../client-context";
import { usePaged } from "../lib/use-paged";
import type { ListTab } from "../routes";
import { usePalette } from "../theme";
import { Empty } from "./empty";
import { Pill } from "./kit";
import { useFlashListMotion } from "./list-motion";
import { swipeOpen } from "./swipe-open";
import { type } from "./type";
import { ThreadRow, type RowActs } from "./thread-row";

/**
 * Plan 397 §1: a list of conversations (a mailbox, a search's results), a page at a time (`usePaged`), recycled rows
 * (FlashList), asking the next page near the end. Pulling it down checks for new mail (`sync.now`) and asks again. The
 * list stays mounted from the start, its spinner inside it, so the native header's insets never change under it (Astra's
 * review, 10). `empty` is what it says with no rows (`arriving` instead while an account's first download runs); `hint` stands in while there's nothing to ask (Search before typing);
 * `keep` shows the last source's rows until the new one's come, shown but not opened or acted on (Astra's review, 3).
 * With `place` its rows act (swipes, menu) through the list. A failure with rows shown says so below them, with Retry
 * (a later page that couldn't be had: Astra's step 2 review, 16). `header` sits over the rows (Search's Ask row, plan 380).
 */
export function ThreadList({ source, tab, label, empty, hint, keep = false, place, arriving, header }: { source: PageSource | null; tab: ListTab; label: string; empty: string; hint?: ReactElement; keep?: boolean; place?: ListPlace; arriving?: string; header?: ReactElement | null }) {
  const p = usePalette();
  const client = useClient();
  const { items, loading, error, list, stale } = usePaged(source, keep);
  const [pulling, setPulling] = useState(false);
  const acts = useMemo<RowActs | undefined>(() => (place && list ? { place, list } : undefined), [place, list]);
  // a row archived or brought back by Undo: the rows below glide into place (list-motion)
  const flash = useFlashListMotion<(typeof items)[number]>();
  const refresh = async () => {
    setPulling(true);
    await client.call("sync.now", { reason: "user" }).catch(() => {});
    list?.refresh();
    setPulling(false);
  };
  const waiting = (
    <View style={styles.wait}>
      <ActivityIndicator accessibilityLabel={label} />
    </View>
  );
  return (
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
      {...(source && list ? { refreshing: pulling, onRefresh: () => void refresh() } : {})}
      ListEmptyComponent={
        !source ? hint : loading ? waiting : arriving && !error ? (
          // an account's first download hasn't brought anything yet: it's coming, not empty (plan 379 §7)
          <Empty inList text={arriving}>
            <ActivityIndicator style={styles.arriving} />
          </Empty>
        ) : (
          <Empty inList text={error ?? empty} />
        )
      }
      ListFooterComponent={
        items.length > 0 && error && list ? (
          <View style={styles.failed}>
            <Text style={[type.footnote, styles.failedText, { color: p.ink2 }]}>{t("list.loadFailed.title")}</Text>
            <Pill label={t("common.retry")} onPress={() => list.refresh()} />
          </View>
        ) : null
      }
      renderItem={({ item, index }) => <ThreadRow thread={item} tab={tab} first={index === 0} {...(acts ? { acts } : {})} inert={stale} />}
    />
  );
}

const styles = StyleSheet.create({
  arriving: { marginTop: 14 },
  content: { flexGrow: 1 },
  wait: { flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 80 },
  failed: { alignItems: "center", gap: 10, paddingVertical: 24, paddingHorizontal: 20 },
  failedText: { textAlign: "center" },
});
