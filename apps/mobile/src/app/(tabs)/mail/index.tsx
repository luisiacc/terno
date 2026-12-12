import { inboxArriving } from "@terno/client/account-status";
import { reviewTotals } from "@terno/client/review";
import type { ListPlace } from "@terno/client/thread-actions";
import { t } from "@terno/i18n";
import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useBoot } from "../../../lib/boot";
import { followupsQuestion, followupsShown, lateCount } from "../../../lib/followups";
import { mailAccount, useMailScope } from "../../../lib/mail-scope";
import { menuSections, tabbedAccounts, type MenuRow, type Page } from "../../../lib/mailboxes";
import { choosePill, inboxPills, pillsAt, settlePills, type InboxPill, type PillState } from "../../../lib/inbox-pills";
import { aiOffer } from "../../../lib/offer";
import { useSpace } from "../../../lib/space";
import { useRpc } from "../../../lib/use-rpc";
import { DRAFTS_ROUTE, FOLDERS_ROUTE, FOLLOWUPS_ROUTE, mailboxHref, TO_SORT_ROUTE } from "../../../routes";
import { usePalette } from "../../../theme";
import { ConnectionLine } from "../../../ui/connection-line";
import { HeaderActions } from "../../../ui/header-actions";
import { Icon } from "../../../ui/icon";
import { MailboxMenu } from "../../../ui/mailbox-menu";
import { PillTabs } from "../../../ui/pill-tabs";
import { ThreadList } from "../../../ui/thread-list";
import { type } from "../../../ui/type";

const PAGES: Record<Page, string> = { drafts: DRAFTS_ROUTE, followups: FOLLOWUPS_ROUTE, toSort: TO_SORT_ROUTE };

/**
 * Plan 412: the Mail tab opens on the Inbox, all accounts' (the Space's while one is on). The bar says which Inbox, and
 * Mailboxes ⌄ opens the menu: another account or Space re-scopes it in place, any other mailbox opens over it. Under the
 * bar, soft pills split it: Inbox (without its newsletters), Newsletters, Promotions (Gmail's, where an account in scope
 * separates them) and All. A pill once shown stays mounted while the scope holds, so its pages and scroll stay.
 */
export default function Inbox() {
  const p = usePalette();
  const router = useRouter();
  const boot = useBoot();
  const space = useSpace();
  const scope = useMailScope();
  const header = useHeaderHeight();
  // the scope's counts (the menu's mailboxes and categories), every account's from the bootstrap
  const scoped = useRpc("counts.get", scope.ids ? { accounts: [...scope.ids] } : null, ["counts"]).data;
  const counts = scope.ids ? scoped : boot?.counts;
  // the pills' unread, by the lists' own rules (plan 412, Codex review 3)
  const parts = useRpc("counts.inboxParts", boot ? scope.reads : null, ["counts", "changed"]).data;
  // Promotions is a pill where the backend reads it as one (Astra's review, 8); until it answers, by the same rule here
  const promotions = parts ? parts.promotionsShown : tabbedAccounts(scope, "promotions").length > 0;
  const pills = useMemo(() => inboxPills(parts ?? null, promotions), [parts, promotions]);
  // the pill chosen, and those shown since the scope last changed (kept mounted: their pages and places stay), settled
  // as drawn: a scope, a pill gone, or an Inbox opened from a notification (Astra's review, 6, 7)
  const key = JSON.stringify(scope.reads);
  const opens = useSyncExternalStore(mailAccount.subscribe, mailAccount.opens);
  const [kept, setKept] = useState<PillState>(() => pillsAt(key, opens));
  const state = settlePills(kept, key, opens, pills.map((x) => x.key));
  if (state !== kept) setKept(state);
  const { pill, shown } = state;
  const choose = (next: InboxPill) => setKept(choosePill(state, next));
  // plan 380 §7: Follow-ups where they're offered, with those late among those its list shows; To sort with suggestions
  const followups = boot !== null && followupsShown(aiOffer(boot));
  const { data: open } = useRpc("followups.list", followups ? {} : null, ["followups"]);
  const question = useMemo(() => (followups && boot ? followupsQuestion(scope.accounts, scope.ids !== null) : null), [followups, boot, scope.accounts, scope.ids]);
  const { data: listed } = useRpc("followups.threads", question, ["followups", "changed"]);
  const late = useMemo(() => lateCount(open?.rows, listed?.items), [open, listed]);
  const [menu, setMenu] = useState(false);
  const sections = useMemo(
    () =>
      boot && counts && menu
        ? menuSections({ accounts: boot.accounts, spaces: space.offered, categories: boot.categories, folders: boot.folders, allCounts: boot.counts, counts, scope, ai: { followups: followups ? { late, listed: listed?.items.length ?? 0 } : null, toSort: reviewTotals(boot.categories, counts.categorySuggestions).total } })
        : [],
    [boot, counts, menu, space.offered, scope, followups, late, listed],
  );
  // a tab left for another closes the menu (it's this screen's)
  useFocusEffect(useCallback(() => () => setMenu(false), []));
  const onRow = (row: MenuRow) => {
    if (row.kind === "scope") return scope.choose(row.choice);
    if (row.kind === "folders") return router.push(FOLDERS_ROUTE as Href);
    if (row.open === "drafts" || row.open === "followups" || row.open === "toSort") return router.push(PAGES[row.open] as Href);
    // Inbox is this screen
    if (row.key === "inbox") return;
    router.push(mailboxHref(row.open) as Href);
  };
  const arriving = boot && inboxArriving(scope.accounts, scope.accountId) ? t("firstSync.title") : undefined;
  const title = t("view.inbox");
  return (
    <>
      <Stack.Screen options={{ title, headerLargeTitleEnabled: false, headerTransparent: false, headerTitle: "", headerShadowVisible: false, headerStyle: { backgroundColor: p.bg } }} />
      <TitleOf title={title} scope={scope.label} />
      <HeaderActions compose={{ accountId: scope.accountId }} settings lead={<MenuButton open={menu} onPress={() => setMenu(true)} />} />
      <View style={[styles.page, { backgroundColor: p.bg }]}>
        {pills.length > 1 && <PillTabs tabs={pills} chosen={pill} onChoose={choose} label={title} />}
        {shown.map((x) => (
          <View key={`${key}:${x}`} style={[styles.page, x !== pill && styles.hidden]}>
            <PillList pill={x} reads={scope.reads} arriving={x === "main" ? arriving : undefined} />
          </View>
        ))}
      </View>
      <MailboxMenu open={menu} top={header + 4} sections={sections} onClose={() => setMenu(false)} onRow={onRow} />
    </>
  );
}

/** one pill's list: the Inbox's part, or Gmail's Promotions, for the scope */
function PillList({ pill, reads, arriving }: { pill: InboxPill; reads: { accountId?: number; accounts?: number[] }; arriving: string | undefined }) {
  const source = useMemo(() => ({ list: { view: "inbox" as const, ...reads, ...(pill === "promotions" ? { tab: "promotions" as const } : { part: pill }) } }), [pill, reads]);
  const place = useMemo<ListPlace>(() => ({ view: "inbox", accountId: reads.accountId ?? null, categoryId: null, reviewCategoryId: null, folder: null, query: "", ...(pill === "promotions" ? { gmailTab: "promotions" } : { inboxPart: pill }) }), [pill, reads]);
  const label = t(pill === "main" ? "view.inbox" : pill === "newsletters" ? "mobile.mail.newsletters" : pill === "promotions" ? "view.tab.promotions" : "mobile.mail.all");
  return <ThreadList source={source} tab="mail" label={label} empty={t(pill === "main" ? "list.empty.inboxTitle" : "list.empty.title")} place={place} arriving={arriving} header={pill === "main" ? <ConnectionLine /> : null} lines={false} />;
}

/** the bar's start: the mailbox, the scope small under it (B, plan 412 §1) */
function TitleOf({ title, scope }: { title: string; scope: string }) {
  const p = usePalette();
  const words = (
    <View accessible accessibilityRole="header" accessibilityLabel={`${title}, ${scope}`} style={styles.title}>
      <Text numberOfLines={1} style={[type.title3, styles.name, { color: p.ink }]}>
        {title}
      </Text>
      <Text numberOfLines={1} style={[type.footnote, { color: p.ink2 }]}>
        {scope}
      </Text>
    </View>
  );
  if (Platform.OS === "ios")
    return (
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.View hidesSharedBackground>{words}</Stack.Toolbar.View>
      </Stack.Toolbar>
    );
  return <Stack.Screen options={{ headerLeft: () => words }} />;
}

/** Mailboxes ⌄, in words, so it says what's inside */
function MenuButton({ open, onPress }: { open: boolean; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t("mobile.mailboxes")} accessibilityHint={t("mobile.mail.menu.hint")} accessibilityState={{ expanded: open }} hitSlop={8} onPress={onPress} style={({ pressed }) => [styles.menuButton, { opacity: pressed ? 0.6 : 1 }]}>
      <Text numberOfLines={1} style={[type.body, { color: p.accent }]}>
        {t("mobile.mailboxes")}
      </Text>
      <Icon name="down" size={12} color={p.accent} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  hidden: { display: "none" },
  title: { maxWidth: 170, paddingLeft: Platform.OS === "ios" ? 4 : 0 },
  name: { fontWeight: "600" },
  menuButton: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 4, minHeight: 44 },
});
