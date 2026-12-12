import { t } from "@terno/i18n";
import { FlashList } from "@shopify/flash-list";
import { Stack, useRouter } from "expo-router";
import { useEffect, useMemo } from "react";
import { StyleSheet } from "react-native";
import { useBoot } from "../../../lib/boot";
import { followupsQuestion, followupsShown } from "../../../lib/followups";
import { aiOffer } from "../../../lib/offer";
import { useMailScope } from "../../../lib/mail-scope";
import { useRpc } from "../../../lib/use-rpc";
import { usePalette } from "../../../theme";
import { Empty } from "../../../ui/empty";
import { HeaderActions } from "../../../ui/header-actions";
import { Loading } from "../../../ui/kit";
import { ThreadRow } from "../../../ui/thread-row";

/**
 * Plan 380 §7: Follow-ups, the conversations with a follow-up open (`followups.threads`, the desktop's list), kept current
 * by the backend's `followups` event; one opens in the reader, where its follow-ups are. Turned off meanwhile (Settings →
 * AI), the page goes back to Mailboxes.
 */
export default function Followups() {
  const p = usePalette();
  const router = useRouter();
  const boot = useBoot();
  const shown = boot !== null && followupsShown(aiOffer(boot));
  // plan 419: the Mail scope's (one account's, a Space's), as the menu's number
  const scope = useMailScope();
  const question = useMemo(() => (shown && boot ? followupsQuestion(scope.accounts, scope.ids !== null) : null), [shown, boot, scope.accounts, scope.ids]);
  const { data, error } = useRpc("followups.threads", question, ["followups", "changed"]);
  useEffect(() => {
    if (boot && !shown && router.canGoBack()) router.back();
  }, [boot, shown, router]);
  return (
    <>
      <Stack.Screen options={{ title: t("followups.title") }} />
      <HeaderActions compose={{ accountId: scope.accountId }} />
      {!data && !error ? (
        <Loading label={t("followups.title")} />
      ) : (
        <FlashList
          contentInsetAdjustmentBehavior="automatic"
          style={{ backgroundColor: p.bg }}
          contentContainerStyle={styles.content}
          data={data?.items ?? []}
          keyExtractor={(x) => String(x.id)}
          ListEmptyComponent={<Empty inList text={error ?? t("followups.empty")} />}
          renderItem={({ item, index }) => <ThreadRow thread={item} tab="mail" first={index === 0} />}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({ content: { flexGrow: 1 } });
