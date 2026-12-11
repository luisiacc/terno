import type { PageSource } from "@terno/client/paged";
import { FlashList } from "@shopify/flash-list";
import { useState, type ReactElement } from "react";
import { useClient } from "../client-context";
import { usePaged } from "../lib/use-paged";
import type { ListTab } from "../routes";
import { usePalette } from "../theme";
import { Empty } from "./empty";
import { Loading } from "./kit";
import { ThreadRow } from "./thread-row";

/**
 * Plan 377 §1: a list of conversations (a mailbox, a search's results), a page at a time (`usePaged`), recycled rows
 * (FlashList), asking the next page near the end. Pulling it down checks for new mail (`sync.now`) and asks again.
 * `empty` is what it says with no rows; `hint` stands in for the list while there's nothing to ask (Search before typing);
 * `keep` shows the last source's rows until the new one's come.
 */
export function ThreadList({ source, tab, label, empty, hint, keep = false }: { source: PageSource | null; tab: ListTab; label: string; empty: string; hint?: ReactElement; keep?: boolean }) {
  const p = usePalette();
  const client = useClient();
  const { items, loading, error, list } = usePaged(source, keep);
  const [pulling, setPulling] = useState(false);
  if (source && loading && !items.length) return <Loading label={label} />;
  const refresh = async () => {
    setPulling(true);
    await client.call("sync.now", { reason: "user" }).catch(() => {});
    list?.refresh();
    setPulling(false);
  };
  return (
    <FlashList
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: p.bg }}
      contentContainerStyle={{ flexGrow: 1 }}
      data={items}
      keyExtractor={(x) => String(x.id)}
      onEndReached={() => list?.more()}
      onEndReachedThreshold={1}
      {...(source ? { refreshing: pulling, onRefresh: () => void refresh() } : {})}
      ListEmptyComponent={!source ? hint : <Empty inList text={error ?? empty} />}
      renderItem={({ item, index }) => <ThreadRow thread={item} tab={tab} first={index === 0} />}
    />
  );
}
