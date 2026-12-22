import { t } from "@terno/i18n";
import { FlashList } from "@shopify/flash-list";
import { Stack } from "expo-router";
import { useMemo } from "react";
import { StyleSheet } from "react-native";
import { useBoot } from "../../../lib/boot";
import { useLeaveWhen } from "../../../lib/leave-when";
import { followupsQuestion, followupsShown } from "../../../lib/followups";
import { aiOffer } from "../../../lib/offer";
import { useMailScope } from "../../../lib/mail-scope";
import { useRpc } from "../../../lib/use-rpc";
import { usePalette } from "../../../theme";
import { Empty } from "../../../ui/empty";
import { HeaderActions } from "../../../ui/header-actions";
import { Loading } from "../../../ui/kit";
import { barGround, groundOptions, listGround, useListCards } from "../../../ui/list-look";
import { ThreadRow } from "../../../ui/thread-row";

/**
 * Plan 380 §7: Follow-ups, the conversations with a follow-up open (`followups.threads`, the desktop's list), kept current
 * by the backend's `followups` event; one opens in the reader, where its follow-ups are. Turned off meanwhile (Settings →
 * AI), the page goes back to Mailboxes.
 */
export default function Followups() {
  const p = usePalette();
  // plan 454: as cards on the canvas where the phone's setting says
  const cards = useListCards();
  const ground = listGround(p, cards);
  const boot = useBoot();
  const shown = boot !== null && followupsShown(aiOffer(boot));
  // plan 419: the Mail scope's (one account's, a Space's), as the menu's number
  const scope = useMailScope();
  const question = useMemo(() => (shown && boot ? followupsQuestion(scope.accounts, scope.ids !== null) : null), [shown, boot, scope.accounts, scope.ids]);
  const { data, error } = useRpc("followups.threads", question, ["followups", "changed"]);
  useLeaveWhen(boot !== null && !shown);
  return (
    <>
      <Stack.Screen options={{ title: t("followups.title"), ...groundOptions(barGround(p, cards)) }} />
      <HeaderActions compose={{ accountId: scope.accountId }} />
      {!data && !error ? (
        <Loading label={t("followups.title")} ground={ground} />
      ) : (
        <FlashList
          contentInsetAdjustmentBehavior="automatic"
          style={{ backgroundColor: ground }}
          contentContainerStyle={cards ? styles.cards : styles.content}
          data={data?.items ?? []}
          keyExtractor={(x) => String(x.id)}
          ListEmptyComponent={<Empty inList text={error ?? t("followups.empty")} />}
          renderItem={({ item, index }) => <ThreadRow thread={item} tab="mail" first={index === 0} icons card={cards} />}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({ content: { flexGrow: 1 }, cards: { flexGrow: 1, paddingTop: 6 } });
