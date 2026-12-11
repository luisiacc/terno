import type { AskConversationSummary } from "@terno/core";
import { listDate } from "@terno/client/format";
import { t } from "@terno/i18n";
import { FlashList } from "@shopify/flash-list";
import { Stack, useRouter, type Href } from "expo-router";
import { memo, useEffect, useState } from "react";
import { StyleSheet, Text, View, type AccessibilityActionEvent } from "react-native";
import { useAsk } from "../../../lib/use-ask";
import { ASK_ROUTE } from "../../../routes";
import { metrics, usePalette } from "../../../theme";
import { Empty } from "../../../ui/empty";
import { Loading } from "../../../ui/kit";
import { RowSurface } from "../../../ui/row-surface";
import { snack } from "../../../ui/snack-store";
import { SwipeRow } from "../../../ui/swipe-row";
import { type } from "../../../ui/type";

/**
 * Ask's past questions (plan 380 §6), from Search's ⋯: newest first, each with its follow-ups and its day. One opens as it
 * was; Delete (a swipe, or VoiceOver's action) takes it out at once, with its Undo in the snack. Read again whenever
 * conversations go or come back (`gone`), here or elsewhere.
 */
export default function AskHistory() {
  const p = usePalette();
  const router = useRouter();
  const { session, state } = useAsk();
  const [list, setList] = useState<AskConversationSummary[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // deleted here, out of the list until the backend's says so (or the delete fails)
  const [deleted, setDeleted] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => {
    let live = true;
    session.history().then(
      (rows) => {
        if (!live) return;
        setList(rows);
        setFailed(null);
        setDeleted(new Set());
      },
      (error: unknown) => live && setFailed(error instanceof Error ? error.message : String(error)),
    );
    return () => void (live = false);
  }, [session, state.gone]);

  const open = (c: AskConversationSummary) => {
    void session.open(c.id);
    router.push(ASK_ROUTE as Href);
  };
  const remove = (c: AskConversationSummary) => {
    setDeleted((was) => new Set([...was, c.id]));
    session.remove(c.id).then(
      () => snack.show(t("ask.deleted", { title: c.title }), () => session.restore(c.id)),
      () => {
        setDeleted((was) => new Set([...was].filter((id) => id !== c.id)));
        snack.error(t("mobile.ask.deleteFailed"));
      },
    );
  };
  const rows = (list ?? []).filter((c) => !deleted.has(c.id));
  const title = t("palette.askHistory");
  return (
    <>
      <Stack.Screen options={{ title }} />
      {list === null && failed === null ? (
        <Loading label={title} />
      ) : (
        <FlashList
          contentInsetAdjustmentBehavior="automatic"
          style={{ backgroundColor: p.bg }}
          contentContainerStyle={styles.content}
          data={rows}
          keyExtractor={(c) => String(c.id)}
          ListEmptyComponent={<Empty inList text={failed ?? t("palette.askHistoryEmpty")} />}
          renderItem={({ item, index }) => <HistoryRow conversation={item} first={index === 0} onOpen={open} onDelete={remove} />}
        />
      )}
    </>
  );
}

const HistoryRow = memo(function HistoryRow({ conversation, first, onOpen, onDelete }: { conversation: AskConversationSummary; first: boolean; onOpen: (c: AskConversationSummary) => void; onDelete: (c: AskConversationSummary) => void }) {
  const p = usePalette();
  const more = conversation.followUps > 0 ? t("ask.history.followUps", { count: conversation.followUps }) : null;
  const date = listDate(conversation.updatedAt);
  const del = t("mobile.ask.delete");
  const onAction = (e: AccessibilityActionEvent) => e.nativeEvent.actionName === "delete" && onDelete(conversation);
  return (
    <SwipeRow id={conversation.id} trailing={{ color: p.danger, icon: "trash", label: del, run: () => onDelete(conversation) }}>
      <RowSurface first={first} label={[conversation.title, more, date].filter(Boolean).join(", ")} actions={[{ name: "delete", label: del }]} onAction={onAction} onPress={() => onOpen(conversation)} style={styles.row}>
        <View style={styles.l1}>
          <Text numberOfLines={2} style={[type.body, styles.title, { color: p.ink }]}>
            {conversation.title}
          </Text>
          <Text style={[type.subhead, { color: p.ink2 }]}>{date}</Text>
        </View>
        {more ? <Text style={[type.subhead, { color: p.ink2 }]}>{more}</Text> : null}
      </RowSurface>
    </SwipeRow>
  );
});

const styles = StyleSheet.create({
  content: { flexGrow: 1 },
  row: { paddingVertical: 12, paddingHorizontal: metrics.gutter, gap: 2 },
  l1: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  title: { flex: 1 },
});
