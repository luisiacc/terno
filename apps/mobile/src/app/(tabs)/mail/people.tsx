import { peopleRows, type PeopleRow } from "@terno/client/people";
import { lastEmailsWanted } from "@terno/client/people-list";
import { t } from "@terno/i18n";
import { FlashList, type ViewToken } from "@shopify/flash-list";
import { aiFeaturesOffered } from "@terno/client/ai-offer";
import { Stack, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useBoot } from "../../../lib/boot";
import { useMailScope } from "../../../lib/mail-scope";
import { aiOffer } from "../../../lib/offer";
import { usePeopleList } from "../../../lib/people";
import { metrics, usePalette } from "../../../theme";
import { Empty } from "../../../ui/empty";
import { HeaderActions } from "../../../ui/header-actions";
import { Loading, Pill } from "../../../ui/kit";
import { PersonListRow } from "../../../ui/person-list-row";
import { type } from "../../../ui/type";

type Row = Extract<PeopleRow, { kind: "person" }>;

/**
 * People (plan 281, design 08): one list, longest wait first: who has something open with you, its first thing in words
 * and how long it's waited, then everyone else you write to, quieter, with your last email. A row opens their page, and
 * holds its place while they're worked on. Read only while it's shown (`usePeopleList`); a refresh that fails says so
 * over the rows it keeps, with Try Again. Plan 431: opened from the Mail menu, pushed on Mail's stack, in the Space's
 * accounts as before; AI features turned off meanwhile (Settings → AI) take it back, as Follow-ups.
 */
export default function People() {
  const p = usePalette();
  const router = useRouter();
  const boot = useBoot();
  const offered = boot !== null && aiFeaturesOffered(aiOffer(boot));
  useEffect(() => {
    if (boot && !offered && router.canGoBack()) router.back();
  }, [boot, offered, router]);
  // New message from the Mail scope's account, as every Mail page (the same object while it is: HeaderActions is memoized)
  const { accountId } = useMailScope();
  const compose = useMemo(() => ({ accountId }), [accountId]);
  const { state, store } = usePeopleList();
  const { list, failed, held, lastEmails } = state;
  const rows = useMemo(() => peopleRows(list, "", null, held, "longest").filter((r): r is Row => r.kind === "person"), [list, held]);
  const now = Date.now();
  // plan 430: the rows on screen, then a screen's worth below and above, so a row's date is mostly there before it scrolls
  // in; asked again when the rows change under a still screen (FlashList tells only of indices that come and go)
  const seen = useRef<number[]>([]);
  const rowsNow = useRef(rows);
  rowsNow.current = rows;
  const onViewable = useCallback(
    ({ viewableItems }: { viewableItems: ViewToken<Row>[] }) => {
      seen.current = viewableItems.flatMap((v) => (v.index === null ? [] : [v.index]));
      store.askLastEmails(lastEmailsWanted(rowsNow.current, seen.current));
    },
    [store],
  );
  useEffect(() => {
    if (seen.current.length) store.askLastEmails(lastEmailsWanted(rows, seen.current));
  }, [rows, store]);
  const notice = failed ? t("people.listFailed") : list?.index === "off" ? t("people.off") : null;
  return (
    <>
      <Stack.Screen options={{ title: t("people.title") }} />
      <HeaderActions compose={compose} />
      {!list && !failed ? (
        <Loading label={t("people.title")} />
      ) : (
        <FlashList
          contentInsetAdjustmentBehavior="automatic"
          style={{ backgroundColor: p.bg }}
          contentContainerStyle={styles.content}
          data={rows}
          keyExtractor={(r) => r.key}
          getItemType={(r) => (r.open?.items.length ? "open" : "quiet")}
          onViewableItemsChanged={onViewable}
          ListHeaderComponent={
            rows.length > 0 && notice ? (
              <View style={styles.notice}>
                <Text style={[type.subhead, styles.noticeText, { color: p.ink2 }]}>{notice}</Text>
                {failed && <Pill label={t("app.tryAgain")} onPress={store.refresh} />}
              </View>
            ) : null
          }
          ListEmptyComponent={
            <Empty inList text={notice ?? (list?.index === "warming" ? t("people.warming") : t("people.empty"))}>
              {failed && <Pill label={t("app.tryAgain")} onPress={store.refresh} />}
            </Empty>
          }
          renderItem={({ item, index }) => <PersonListRow row={item} first={index === 0} now={now} last={lastEmails.get(item.email)} onOpen={() => store.hold(item.key)} />}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1 },
  notice: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: metrics.gutter, paddingVertical: 10 },
  noticeText: { flex: 1 },
});
