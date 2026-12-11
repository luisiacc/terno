import { taskOf } from "@terno/client/dated";
import { initials } from "@terno/client/format";
import { itemParts, itemWhen } from "@terno/client/people";
import { taskMenu } from "@terno/client/today-actions";
import { PERSON_CONVERSATIONS_MAX, personItemId, personItemThread, type PersonItem } from "@terno/core";
import { t } from "@terno/i18n";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useClient } from "../../../client-context";
import { actOnTask } from "../../../lib/act";
import { useBoot } from "../../../lib/boot";
import { composer } from "../../../lib/composer";
import { useRpc } from "../../../lib/use-rpc";
import { readerHref } from "../../../routes";
import { metrics, usePalette } from "../../../theme";
import { Avatar, colorOf } from "../../../ui/avatar";
import { Empty } from "../../../ui/empty";
import { Loading, Pill } from "../../../ui/kit";
import { RowSurface } from "../../../ui/row-surface";
import { SwipeRow } from "../../../ui/swipe-row";
import { ThreadRow } from "../../../ui/thread-row";
import { type } from "../../../ui/type";

/**
 * A person (plan 281, design 11): who they are, Email (a new message to them), what's open between you (each in People's
 * words, opening its conversation; Done and Later on a swipe, as What matters' rows), then your last conversations.
 */
export default function Person() {
  const p = usePalette();
  const client = useClient();
  const boot = useBoot();
  const { email = "", name: shown = "" } = useLocalSearchParams<{ email: string; name: string }>();
  const { data, error } = useRpc("people.person", email ? { email, conversations: PERSON_CONVERSATIONS_MAX } : null, ["todayChanged", "changed", "personRules"]);
  const name = data?.name || shown || email;
  const write = () => void composer.open(client, { kind: "new", to: email }, boot?.accounts ?? []);
  if (error && !data) {
    return (
      <>
        <Stack.Screen options={{ title: "", headerLargeTitleEnabled: false }} />
        <Empty text={t("people.pageFailed")} />
      </>
    );
  }
  return (
    <>
      <Stack.Screen options={{ title: "", headerLargeTitleEnabled: false }} />
      {!data ? (
        <Loading label={name} />
      ) : (
        <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: p.bg }} contentContainerStyle={styles.page}>
          <View style={styles.head}>
            <Avatar initials={initials(name)} color={colorOf(email || name)} size={64} />
            <Text accessibilityRole="header" style={[type.title3, styles.center, { color: p.ink }]}>
              {name}
            </Text>
            <Text selectable style={[type.subhead, styles.center, { color: p.ink2 }]}>
              {email}
            </Text>
            <View style={styles.pills}>
              <Pill filled icon="compose" label={t("mobile.people.email")} onPress={write} />
            </View>
          </View>
          <Text accessibilityRole="header" style={[type.footnote, styles.section, { color: p.ink2 }]}>
            {t("people.between")}
          </Text>
          {data.items.length ? (
            data.items.map((item, i) => <Item key={personItemId(item)} item={item} first={i === 0} />)
          ) : (
            <Text style={[type.subhead, styles.none, { color: p.ink2 }]}>{t("people.noOpen")}</Text>
          )}
          <Text accessibilityRole="header" style={[type.footnote, styles.section, { color: p.ink2 }]}>
            {t("people.recent")}
          </Text>
          {data.conversations.length ? (
            data.conversations.map((thread, i) => <ThreadRow key={thread.id} thread={thread} tab="people" first={i === 0} />)
          ) : (
            <Text style={[type.subhead, styles.none, { color: p.ink2 }]}>{t("people.noConversations")}</Text>
          )}
        </ScrollView>
      )}
    </>
  );
}

/** One thing open between you: its kind and what, and when; Done and Later on a swipe where What matters has them */
function Item({ item, first }: { item: PersonItem; first: boolean }) {
  const p = usePalette();
  const router = useRouter();
  const client = useClient();
  const now = Date.now();
  const thread = personItemThread(item);
  const parts = itemParts(item);
  const when = itemWhen(item, now);
  const task = item.kind === "today" ? taskOf(item.item.why, now, thread) : null;
  const later = taskMenu(task, now).find((m) => m.id === "later");
  const choice = later?.id === "later" ? later.choices[0] : undefined;
  const act = (action: "done" | "later", at?: number) => task && void actOnTask(client, task, action, at);
  return (
    <SwipeRow
      id={personItemId(item)}
      leading={task ? { color: p.done, icon: "check", label: t("dated.done"), run: () => act("done") } : null}
      trailing={task && choice ? { color: p.later, icon: "later", label: t("dated.later"), run: () => act("later", choice.at) } : null}
    >
      <RowSurface first={first} style={styles.item} label={[parts.label, parts.text, when.text].filter(Boolean).join(", ")} onPress={() => router.push(readerHref("people", String(thread.id)))}>
        <Text numberOfLines={2} style={[type.callout, styles.words, { color: when.later ? p.ink2 : p.sentence }]}>
          <Text style={[styles.kind, { color: when.later ? p.ink2 : p.ink }]}>{parts.label}</Text> · {parts.text}
        </Text>
        {when.text ? <Text style={[type.subhead, { color: when.late ? p.danger : p.ink2 }]}>{when.text}</Text> : null}
      </RowSurface>
    </SwipeRow>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  head: { alignItems: "center", gap: 4, paddingHorizontal: metrics.gutter, paddingTop: 8, paddingBottom: 8 },
  center: { textAlign: "center" },
  pills: { flexDirection: "row", gap: 8, marginTop: 12 },
  section: { paddingHorizontal: metrics.gutter, paddingTop: 22, paddingBottom: 6, textTransform: "uppercase" },
  none: { paddingHorizontal: metrics.gutter, paddingVertical: 10 },
  item: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: metrics.gutter, paddingVertical: 12, minHeight: 44 },
  words: { flex: 1 },
  kind: { fontWeight: "500" },
});
