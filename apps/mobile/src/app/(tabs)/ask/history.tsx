import { askOffered } from "@terno/client/ai-offer";
import type { AskConversationSummary } from "@terno/core";
import { listDate } from "@terno/client/format";
import { t } from "@terno/i18n";
import { FlashList } from "@shopify/flash-list";
import { Stack, useFocusEffect, useNavigation, useRouter } from "expo-router";
import { memo, useCallback, useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View, type AccessibilityActionEvent } from "react-native";
import { openPast } from "../../../lib/ask";
import { useBoot } from "../../../lib/boot";
import { useLeaveWhen } from "../../../lib/leave-when";
import { aiOffer } from "../../../lib/offer";
import { useAsk } from "../../../lib/use-ask";
import { metrics, usePalette } from "../../../theme";
import { Empty } from "../../../ui/empty";
import { Loading } from "../../../ui/kit";
import { RowSurface } from "../../../ui/row-surface";
import { snack } from "../../../ui/snack-store";
import { animateNextListChange, useFlashListMotion } from "../../../ui/list-motion";
import { swipeOpen } from "../../../ui/swipe-open";
import { SwipeRow } from "../../../ui/swipe-row";
import { type } from "../../../ui/type";

/**
 * Ask's past questions (plan 380 §6), from the Ask tab's ⋯ (plan 431): newest first, each with its follow-ups and its
 * day. One opens as it was, once it's read (a gone one or a failed read stays here and says so); Delete (a swipe, or VoiceOver's action) takes
 * it out at once, with its Undo in the snack. Read again on each return here and whenever conversations go, come back
 * or gain a turn (`gone`, `saved`), here or elsewhere. Only where Ask is offered: elsewhere nothing of Ask starts (no
 * session, no reads: plan 431, Astra's code review, 6), and turned off the page goes back once it's in front (Astra's
 * review of steps 5 and 6, 3, 11 and 13). The row being opened says so, a small spinner
 * where its day was (plan 400, Astra's review 21). One opened goes back to the Ask tab's root, which shows it.
 */
export default function AskHistory() {
  const boot = useBoot();
  const offered = boot !== null && askOffered(aiOffer(boot));
  useLeaveWhen(boot !== null && !offered);
  if (offered) return <History />;
  const title = t("palette.askHistory");
  return (
    <>
      <Stack.Screen options={{ title }} />
      <Loading label={title} />
    </>
  );
}

function History() {
  const p = usePalette();
  const router = useRouter();
  const navigation = useNavigation();
  const { session, state } = useAsk();
  const [list, setList] = useState<AskConversationSummary[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // deleted here, out of the list until the backend's says so (or the delete fails)
  const [deleted, setDeleted] = useState<ReadonlySet<number>>(new Set());
  // the one being opened: one at a time
  const [opening, setOpening] = useState<number | null>(null);
  // read on each focus too: a follow-up asked on the answer page moved its conversation to the top
  const [focused, setFocused] = useState(0);
  useFocusEffect(useCallback(() => setFocused((n) => n + 1), []));
  useEffect(() => {
    if (focused === 0) return;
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
  }, [session, state.gone, state.saved, focused]);

  const open = (c: AskConversationSummary) => {
    if (opening !== null) return;
    setOpening(c.id);
    void openPast(session, c.id).then((opened) => {
      setOpening(null);
      // left meanwhile (another opened, the page gone): nothing more
      if (!navigation.isFocused()) return;
      if (opened === "opened") router.back();
      else if (opened === "gone") snack.error(t("mobile.ask.gone"));
      else if (opened === "failed") snack.error(t("mobile.ask.openFailed"));
    });
  };
  const remove = (c: AskConversationSummary) => {
    // the row leaves at once and the rest glide up (list-motion); a failed delete brings it back the same way
    animateNextListChange();
    setDeleted((was) => new Set([...was, c.id]));
    session.remove(c.id).then(
      () => snack.show(t("ask.deleted", { title: c.title }), () => session.restore(c.id)),
      () => {
        animateNextListChange();
        setDeleted((was) => new Set([...was].filter((id) => id !== c.id)));
        snack.error(t("mobile.ask.deleteFailed"));
      },
    );
  };
  const rows = (list ?? []).filter((c) => !deleted.has(c.id));
  const flash = useFlashListMotion<AskConversationSummary>();
  const title = t("palette.askHistory");
  return (
    <>
      <Stack.Screen options={{ title }} />
      {list === null && failed === null ? (
        <Loading label={title} />
      ) : (
        <FlashList
          ref={flash}
          onScrollBeginDrag={swipeOpen.closeAny}
          contentInsetAdjustmentBehavior="automatic"
          style={{ backgroundColor: p.bg }}
          contentContainerStyle={styles.content}
          data={rows}
          keyExtractor={(c) => String(c.id)}
          extraData={opening}
          ListEmptyComponent={<Empty inList text={failed ?? t("palette.askHistoryEmpty")} />}
          renderItem={({ item, index }) => <HistoryRow conversation={item} first={index === 0} opening={opening === item.id} onOpen={open} onDelete={remove} />}
        />
      )}
    </>
  );
}

const HistoryRow = memo(function HistoryRow({ conversation, first, opening, onOpen, onDelete }: { conversation: AskConversationSummary; first: boolean; opening: boolean; onOpen: (c: AskConversationSummary) => void; onDelete: (c: AskConversationSummary) => void }) {
  const p = usePalette();
  const more = conversation.followUps > 0 ? t("ask.history.followUps", { count: conversation.followUps }) : null;
  const date = listDate(conversation.updatedAt);
  const del = t("mobile.ask.delete");
  const onAction = (e: AccessibilityActionEvent) => e.nativeEvent.actionName === "delete" && onDelete(conversation);
  return (
    <SwipeRow id={conversation.id} trailing={{ color: p.swipe.trash, icon: "trash", label: del, run: () => onDelete(conversation), leaves: true, destructive: true }}>
      {/* opening, the row says so to VoiceOver too: its spinner is inside the one element it reads (Astra's code review of plan 400, 11) */}
      <RowSurface first={first} busy={opening} label={[conversation.title, more, opening ? t("mobile.ask.loading") : date].filter(Boolean).join(", ")} actions={[{ name: "delete", label: del }]} onAction={onAction} onPress={() => onOpen(conversation)} style={styles.row}>
        <View style={styles.l1}>
          <Text numberOfLines={2} style={[type.body, styles.title, { color: p.ink }]}>
            {conversation.title}
          </Text>
          {opening ? <ActivityIndicator size="small" accessibilityLabel={t("mobile.ask.loading")} /> : <Text style={[type.subhead, { color: p.ink2 }]}>{date}</Text>}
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
