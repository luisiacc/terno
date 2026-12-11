import { taskOf } from "@terno/client/dated";
import { initials } from "@terno/client/format";
import { itemParts, itemWhen, personLaterPresets } from "@terno/client/people";
import type { ListPlace } from "@terno/client/thread-actions";
import { presetLabel, presetWhen } from "@terno/client/when";
import { PERSON_CONVERSATIONS_MAX, personItemId, personItemThread, type PersonItem } from "@terno/core";
import { t } from "@terno/i18n";
import { Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { ScrollView, StyleSheet, Text, View, type AccessibilityActionEvent } from "react-native";
import { useClient } from "../../../client-context";
import { actOnPersonItem } from "../../../lib/act";
import { useBoot } from "../../../lib/boot";
import { composer } from "../../../lib/composer";
import { usePeopleScope } from "../../../lib/people";
import { useSpace } from "../../../lib/space";
import { useRpc } from "../../../lib/use-rpc";
import { personOfParams, readerHref } from "../../../routes";
import { metrics, usePalette } from "../../../theme";
import { Avatar, colorOf } from "../../../ui/avatar";
import { ContextRow, type MenuEntry } from "../../../ui/context-row";
import { Empty } from "../../../ui/empty";
import { Loading, Pill } from "../../../ui/kit";
import { useOwnedMenu } from "../../../ui/menu-store";
import { SwipeRow } from "../../../ui/swipe-row";
import { ThreadRow } from "../../../ui/thread-row";
import { whenBeside } from "../../../ui/row-layout";
import { type } from "../../../ui/type";

/**
 * Where a person's conversations are listed from: every place (All Mail), so an act in the reader goes back only when a
 * conversation leaves your mail, never because it left the Inbox (Astra's step 5 review, 8)
 */
const PEOPLE_PLACE: ListPlace = { view: "all", query: "", folder: null, categoryId: null, reviewCategoryId: null };

/**
 * A person (plan 281, design 11): who they are, Email (a new message to them, from the account of your last conversation),
 * what's open between you (each in People's words, opening its conversation; Done and Later on a swipe, a long press
 * and VoiceOver's actions), what's put off under Later, then your last conversations. In the list's accounts (plan 356).
 */
export default function Person() {
  const p = usePalette();
  const client = useClient();
  const boot = useBoot();
  const space = useSpace();
  const router = useRouter();
  const person = personOfParams(useLocalSearchParams<{ email: string; name: string }>());
  const filter = usePeopleScope();
  const { data, error } = useRpc("people.person", person ? { email: person.email, conversations: PERSON_CONVERSATIONS_MAX, filter } : null, ["todayChanged", "changed", "personRules"]);
  const title = <Stack.Screen options={{ title: "", headerLargeTitleEnabled: false }} />;
  // a route that names nobody, or a person the backend has no page for (one of your own addresses): said, with a way back
  if (!person || data === null) {
    return (
      <>
        {title}
        <Empty text={t("mobile.people.gone")}>
          <Pill label={t("menu.back")} onPress={() => router.back()} />
        </Empty>
      </>
    );
  }
  if (error && !data) {
    return (
      <>
        {title}
        <Empty text={t("people.pageFailed")} />
      </>
    );
  }
  const name = data?.name || person.name || person.email;
  const now = Date.now();
  // (the newest conversation's account, as the desktop's page writes: Astra's step 5 review, 4; in a space, one of its
  // accounts: plan 382, Astra's review, 7)
  const write = () => void composer.open(client, { kind: "new", to: person.email, accountId: data?.conversations[0]?.accountId ?? null }, boot?.accounts ?? [], space.ids);
  const open = data?.items.filter((i) => !itemWhen(i, now).later) ?? [];
  const later = data?.items.filter((i) => itemWhen(i, now).later) ?? [];
  return (
    <>
      {title}
      {!data ? (
        <Loading label={name} />
      ) : (
        <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: p.bg }} contentContainerStyle={styles.page}>
          <View style={styles.head}>
            <Avatar initials={initials(name)} color={colorOf(person.email || name)} size={64} />
            <Text accessibilityRole="header" style={[type.title3, styles.center, { color: p.ink }]}>
              {name}
            </Text>
            <Text selectable style={[type.subhead, styles.center, { color: p.ink2 }]}>
              {person.email}
            </Text>
            <View style={styles.pills}>
              <Pill filled icon="compose" label={t("mobile.people.email")} onPress={write} />
            </View>
          </View>
          {/* what's shown stays when a refresh fails; it says so (Astra's step 5 review, 13) */}
          {error ? <Text style={[type.subhead, styles.none, { color: p.danger }]}>{t("people.pageFailed")}</Text> : null}
          <Text accessibilityRole="header" style={[type.footnote, styles.section, { color: p.ink2 }]}>
            {t("people.between")}
          </Text>
          {open.length ? (
            open.map((item, i) => <Item key={personItemId(item)} item={item} first={i === 0} now={now} />)
          ) : (
            <Text style={[type.subhead, styles.none, { color: p.ink2 }]}>{t("people.noOpen")}</Text>
          )}
          {later.length > 0 && (
            <>
              <Text accessibilityRole="header" style={[type.footnote, styles.section, { color: p.ink2 }]}>
                {t("people.laterGroup")}
              </Text>
              {later.map((item, i) => (
                <Item key={personItemId(item)} item={item} first={i === 0} now={now} />
              ))}
            </>
          )}
          <Text accessibilityRole="header" style={[type.footnote, styles.section, { color: p.ink2 }]}>
            {t("people.recent")}
          </Text>
          {data.conversations.length ? (
            data.conversations.map((thread, i) => <ThreadRow key={thread.id} thread={thread} tab="people" first={i === 0} acts={{ place: PEOPLE_PLACE, list: null }} />)
          ) : (
            <Text style={[type.subhead, styles.none, { color: p.ink2 }]}>{t("people.noConversations")}</Text>
          )}
        </ScrollView>
      )}
    </>
  );
}

/**
 * One thing between you: its kind and what, and when. Done and Later (its first moment) on a swipe; a long press, the
 * swipe's More and VoiceOver's actions have Done and every Later moment (Astra's step 5 review, 5 and 6). A reply owed
 * to you acts through its follow-up.
 */
function Item({ item, first, now }: { item: PersonItem; first: boolean; now: number }) {
  const p = usePalette();
  const router = useRouter();
  const client = useClient();
  const thread = personItemThread(item);
  const parts = itemParts(item);
  const when = itemWhen(item, now);
  const beside = whenBeside(when.text);
  const presets = personLaterPresets(item, now);
  // (a reply owed to you always; one of What matters' when it has an act: the row's own rule)
  const actable = item.kind === "awaiting" || taskOf(item.item.why, now, thread) !== null;
  const act = (action: "done" | "later", at?: number) => void actOnPersonItem(client, item, action, at);
  const href = readerHref("people", String(thread.id), PEOPLE_PLACE) as Href;
  const openMenu = useOwnedMenu(personItemId(item));
  const menu: MenuEntry[] | null = actable
    ? [
        { key: "done", label: t("dated.done"), icon: "done", onPress: () => act("done") },
        ...(presets.length ? [{ key: "later", label: t("dated.later"), icon: "later" as const, choices: presets.map((c) => ({ key: c.id, label: presetLabel(c.id), subtitle: presetWhen(c, now), onPress: () => act("later", c.at) })) }] : []),
      ]
    : null;
  const actions = menu ? [{ name: "done", label: t("dated.done") }, ...(presets[0] ? [{ name: "later", label: t("dated.later") }] : [])] : undefined;
  const onAction = (e: AccessibilityActionEvent) => (e.nativeEvent.actionName === "done" ? act("done") : presets[0] && act("later", presets[0].at));
  return (
    <SwipeRow
      id={personItemId(item)}
      leading={menu ? { color: p.done, icon: "check", label: t("dated.done"), run: () => act("done") } : null}
      trailing={menu && presets[0] ? { color: p.later, icon: "later", label: t("dated.later"), run: () => act("later", presets[0]!.at) } : null}
      more={menu ? () => openMenu(menu) : null}
    >
      <ContextRow href={href} menu={menu} first={first} style={styles.item} label={[parts.label, parts.text, when.text].filter(Boolean).join(", ")} actions={actions} onAction={onAction} onPress={() => router.push(href)}>
        <View style={styles.words}>
          <Text numberOfLines={2} style={[type.callout, { color: when.later ? p.ink2 : p.sentence }]}>
            <Text style={[styles.kind, { color: when.later ? p.ink2 : p.ink }]}>{parts.label}</Text> · {parts.text}
          </Text>
          {/* a long when goes under the words, never squeezing them (What matters' rule, `whenBeside`) */}
          {when.text && !beside ? <Text style={[type.subhead, { color: when.late ? p.danger : p.ink2 }]}>{when.text}</Text> : null}
        </View>
        {when.text && beside ? <Text style={[type.subhead, { color: when.late ? p.danger : p.ink2 }]}>{when.text}</Text> : null}
      </ContextRow>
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
  words: { flex: 1, minWidth: 0, gap: 2 },
  kind: { fontWeight: "500" },
});
