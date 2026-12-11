import { listDate } from "@terno/client/format";
import type { Draft } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { FlashList } from "@shopify/flash-list";
import { Stack } from "expo-router";
import { useClient } from "../../../client-context";
import { useBoot } from "../../../lib/boot";
import { composer } from "../../../lib/composer";
import { HeaderActions } from "../../../ui/header-actions";
import { useSyncExternalStore } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useRpc } from "../../../lib/use-rpc";
import { metrics, usePalette } from "../../../theme";
import { Empty } from "../../../ui/empty";
import { Loading } from "../../../ui/kit";
import { RowSurface } from "../../../ui/row-surface";
import { type } from "../../../ui/type";

const NONE = {};

/** The drafts (plan 377 §2), newest first: to whom, the subject and the start of what's written; one opens the composer. */
export default function Drafts() {
  const p = usePalette();
  // the phone's own saves send no event: the list reads again as a composer closes (Astra's step 4 review, 5)
  const touched = useSyncExternalStore(composer.subscribe, composer.touched);
  const { data, error } = useRpc("drafts.list", NONE, ["drafts", "changed"], touched);
  const drafts = [...(data ?? [])].sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <>
      <Stack.Screen options={{ title: t("mobile.drafts") }} />
      <HeaderActions compose={{}} />
      {!data && !error ? (
        <Loading label={t("mobile.drafts")} />
      ) : (
        <FlashList
          contentInsetAdjustmentBehavior="automatic"
          style={{ backgroundColor: p.bg }}
          contentContainerStyle={styles.content}
          data={drafts}
          keyExtractor={(d) => String(d.id)}
          ListEmptyComponent={<Empty inList text={error ?? t("list.empty.title")} />}
          renderItem={({ item, index }) => <DraftRow draft={item} first={index === 0} />}
        />
      )}
    </>
  );
}

function DraftRow({ draft, first }: { draft: Draft; first: boolean }) {
  const p = usePalette();
  const client = useClient();
  const boot = useBoot();
  // as stored now: the row may be older than a save made since
  const open = async () => {
    const now = (await client.call("drafts.list", {}).catch(() => null))?.find((d) => d.id === draft.id);
    void composer.open(client, { kind: "draft", draft: now ?? draft }, boot?.accounts ?? []);
  };
  const to = draft.to.map((a) => a.name || a.email).join(", ");
  const subject = draft.subject || t("common.noSubject");
  return (
    <RowSurface style={styles.row} first={first} onPress={() => void open()} label={[to, subject, draft.bodyText.slice(0, 120)].filter(Boolean).join(", ")}>
      <View style={styles.l1}>
        <Text numberOfLines={1} style={[type.headline, styles.to, { color: p.ink }]}>
          {to || subject}
        </Text>
        <Text style={[type.subhead, { color: p.ink2 }]}>{listDate(draft.updatedAt)}</Text>
      </View>
      {to ? (
        <Text numberOfLines={1} style={[type.subhead, { color: p.inkRead }]}>
          {subject}
        </Text>
      ) : null}
      <Text numberOfLines={2} style={[type.subhead, { color: p.ink2 }]}>
        {draft.bodyText.trim()}
      </Text>
    </RowSurface>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1 },
  row: { paddingHorizontal: metrics.gutter, paddingVertical: 12, gap: 1 },
  l1: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  to: { flex: 1 },
});
