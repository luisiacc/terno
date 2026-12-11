import { formatNumber, t } from "@terno/i18n";
import { FlashList } from "@shopify/flash-list";
import { Stack, useFocusEffect, useNavigation, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useBoot } from "../../../lib/boot";
import { reviewTotals } from "@terno/client/review";
import { followupsQuestion, followupsShown, lateCount } from "../../../lib/followups";
import { phoneFoldFile } from "../../../host/fold-file";
import { firstInbox, mailboxRows, shownRows, type MailboxRow, type Page } from "../../../lib/mailboxes";
import { aiOffer } from "../../../lib/offer";
import { useSpace } from "../../../lib/space";
import { useRpc } from "../../../lib/use-rpc";
import { DRAFTS_ROUTE, FOLLOWUPS_ROUTE, mailboxHref, TO_SORT_ROUTE } from "../../../routes";
import { markOf, metrics, usePalette } from "../../../theme";
import { HeaderActions } from "../../../ui/header-actions";
import { SpaceSwitcher } from "../../../ui/space-switcher";
import { Icon } from "../../../ui/icon";
import { Loading, ripple, showsPressed } from "../../../ui/kit";
import { animateNextListChange, useFlashListMotion } from "../../../ui/list-motion";
import { useReduceMotion } from "../../../ui/reduce-motion";
import { type } from "../../../ui/type";

/**
 * Mailboxes (design 03), the Mail tab's root: the Inbox (all accounts', then each one's), the places, Drafts, the
 * categories and each account's folders, with unread counts. As the tab is first shown, the Inbox is put over it without
 * the push's motion, as Apple Mail opens, so Back from the Inbox says Mailboxes; not when the tab opened on another of its
 * screens (a link to Drafts or Trash), whose Back comes here (Astra's step 2 review, 10).
 */
export default function Mailboxes() {
  const p = usePalette();
  const router = useRouter();
  const boot = useBoot();
  // plan 382 §6: in a space, its accounts' boxes and their counts (the bootstrap's are every account's)
  const space = useSpace();
  const spaceCounts = useRpc("counts.get", space.ids ? { accounts: [...space.ids] } : null, ["counts"]).data;
  const counts = space.ids ? spaceCounts : boot?.counts;
  // plan 380 §7: Follow-ups where they're offered, with the conversations late (the desktop's sidebar number) among those
  // its list shows (Astra's review of steps 5 and 6, 10); To sort with the suggestions waiting; a space's, in one
  const followups = boot !== null && followupsShown(aiOffer(boot));
  const { data: open } = useRpc("followups.list", followups ? {} : null, ["followups"]);
  const question = useMemo(() => (followups && boot ? followupsQuestion(space.accounts, space.ids !== null) : null), [followups, boot, space.accounts, space.ids]);
  const { data: listed } = useRpc("followups.threads", question, ["followups", "changed"]);
  const late = useMemo(() => lateCount(open?.rows, listed?.items), [open, listed]);
  // plan 385 §1: Follow-ups only while its list has conversations
  const shown = listed?.items.length ?? 0;
  const all = useMemo(() => (boot && counts ? mailboxRows({ ...boot, accounts: space.accounts, counts }, { followups: followups ? { late, listed: shown } : null, toSort: reviewTotals(boot.categories, counts.categorySuggestions).total }) : []), [boot, counts, space.accounts, followups, late, shown]);
  // Show more, as it was left on this device
  const [more, setMore] = useState(() => phoneFoldFile.read());
  // the rows it reveals fade in as those below glide, and leave as they close (plan 400, Astra's review, 20)
  const list = useFlashListMotion<MailboxRow>();
  const toggle = useCallback(() => {
    animateNextListChange();
    setMore(!more);
    void phoneFoldFile.write(!more);
  }, [more]);
  const rows = useMemo(() => shownRows(all, more), [all, more]);
  const navigation = useNavigation();
  // the stack as it was made: a link that opened another of the tab's screens put this one under it
  const opened = useRef<boolean | null>(null);
  opened.current ??= (navigation.getState()?.routes.length ?? 1) > 1;
  // on the tab's first focus, not on mounting: every tab mounts at launch, and a push from an unfocused one moves the app
  // to its tab. The accounts say which Inbox (one kept out of all accounts' has its own: Astra's step 2 review, 11)
  const accounts = boot ? space.accounts : null;
  useFocusEffect(
    useCallback(() => {
      if (opened.current || !accounts) return;
      opened.current = true;
      router.push(mailboxHref({ ...firstInbox(accounts), instant: "1" }) as Href);
    }, [router, accounts]),
  );
  return (
    <>
      <Stack.Screen options={{ title: t("mobile.mailboxes") }} />
      <SpaceSwitcher />
      <HeaderActions compose={{}} settings />
      {!boot || !counts ? (
        <Loading label={t("mobile.mailboxes")} />
      ) : (
        <FlashList
          ref={list}
          contentInsetAdjustmentBehavior="automatic"
          style={{ backgroundColor: p.bg }}
          contentContainerStyle={styles.content}
          data={rows}
          keyExtractor={(r) => r.key}
          getItemType={(r) => r.kind}
          extraData={more}
          renderItem={({ item, index }) => <Row row={item} first={index === 0 || rows[index - 1]?.kind === "header"} more={more} onToggle={toggle} />}
        />
      )}
    </>
  );
}

function Row({ row, first, more, onToggle }: { row: MailboxRow; first: boolean; more: boolean; onToggle: () => void }) {
  const p = usePalette();
  const router = useRouter();
  if (row.kind === "header") {
    return (
      <Text accessibilityRole="header" style={[type.footnote, styles.header, { color: p.ink2 }]}>
        {row.label}
      </Text>
    );
  }
  if (row.kind === "more") {
    // plan 385 §1: the chevron in the icons' column, turned down while open; the words on the labels' line
    const label = t(more ? "mobile.mailboxes.less" : "mobile.mailboxes.more");
    return (
      <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ expanded: more }} onPress={onToggle} style={({ pressed }) => [styles.row, { paddingLeft: metrics.gutter, backgroundColor: showsPressed(pressed) ? p.fill : p.bg }]}>
        {!first && <View style={[styles.hair, { left: metrics.gutter + 40, backgroundColor: p.hair }]} />}
        <View style={styles.icon}>
          <FoldChevron open={more} />
        </View>
        <Text numberOfLines={1} style={[type.body, styles.label, { color: p.ink2 }]}>
          {label}
        </Text>
      </Pressable>
    );
  }
  const to = row.open;
  const open = to === null ? undefined : () => router.push((typeof to === "string" ? PAGES[to] : mailboxHref(to)) as Href);
  // Follow-ups' and To sort's numbers aren't unread mail
  const unread = !(row.open === "followups" || row.open === "toSort");
  const label = row.count ? `${row.label}, ${unread ? `${t("list.row.unread")} ` : ""}${formatNumber(row.count)}` : row.label;
  return (
    <Pressable {...ripple(p)} accessibilityRole={open ? "button" : "text"} accessibilityLabel={label} disabled={!open} onPress={open} style={({ pressed }) => [styles.row, { paddingLeft: metrics.gutter + row.depth * 20, backgroundColor: showsPressed(pressed) ? p.fill : p.bg }]}>
      {!first && <View style={[styles.hair, { left: metrics.gutter + 40 + row.depth * 20, backgroundColor: p.hair }]} />}
      <View style={styles.icon}>{row.icon ? <Icon name={row.icon} size={22} color={open ? p.accent : p.ink3} /> : <View style={[row.mark?.shape === "diamond" ? styles.diamond : styles.dot, { backgroundColor: markOf(p, row.mark?.color) }]} />}</View>
      <Text numberOfLines={1} style={[type.body, styles.label, { color: open ? p.ink : p.ink2 }]}>
        {row.label}
      </Text>
      {row.count > 0 && <Text style={[type.body, { color: p.ink2 }]}>{formatNumber(row.count)}</Text>}
      {open && <Icon name="next" size={14} color={p.ink3} />}
    </Pressable>
  );
}

const TURN = { duration: 90, easing: Easing.out(Easing.quad) } as const;

/** Show More's chevron turns down as the fold opens, over 90 ms; at once under Reduce Motion (plan 400, Astra's review, 20) */
function FoldChevron({ open }: { open: boolean }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  // where it was left, with no turn as the list first shows it
  const turned = useSharedValue(open ? 1 : 0);
  useEffect(() => {
    turned.value = reduced ? (open ? 1 : 0) : withTiming(open ? 1 : 0, TURN);
  }, [open, reduced, turned]);
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${turned.value * 90}deg` }] }));
  return (
    <Animated.View style={style}>
      <Icon name="next" size={16} color={p.accent} />
    </Animated.View>
  );
}

const PAGES: Record<Page, string> = { drafts: DRAFTS_ROUTE, followups: FOLLOWUPS_ROUTE, toSort: TO_SORT_ROUTE };

const styles = StyleSheet.create({
  content: { paddingBottom: 40 },
  header: { paddingHorizontal: metrics.gutter, paddingTop: 28, paddingBottom: 6, textTransform: "uppercase" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, paddingRight: metrics.gutter },
  hair: { position: "absolute", top: 0, right: 0, height: StyleSheet.hairlineWidth },
  icon: { width: 28, alignItems: "center" },
  dot: { width: 10, height: 10, borderRadius: 5 },
  diamond: { width: 9, height: 9, borderRadius: 1.5, transform: [{ rotate: "45deg" }] },
  label: { flex: 1 },
});
