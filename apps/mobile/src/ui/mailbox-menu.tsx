import { formatNumber, t } from "@terno/i18n";
import { useEffect, useState } from "react";
import { I18nManager, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { closeOnce } from "../lib/close-once";
import { haptic } from "../lib/haptics";
import type { MenuRow, MenuSection } from "../lib/mailboxes";
import { markOf, metrics, OffField, usePalette } from "../theme";
import { Icon } from "./icon";
import { useOwnModal } from "./menu-store";
import { useReduceMotion } from "./reduce-motion";
import { type } from "./type";

const OPEN = { duration: 100, easing: Easing.bezier(0.23, 1, 0.32, 1) } as const;
const CLOSE = { duration: 80, easing: Easing.out(Easing.quad) } as const;
const WIDTH = 330;

/**
 * Plan 419 §3: the Mail menu, a card under the Inbox's title at the bar's start (plan 429; it hung from a Mailboxes ⌄
 * button at the end): the accounts and Spaces, the mailboxes,
 * the provider's labels, the categories, Folders, one to a line. A hairline between every two rows. A press pops (plan
 * 437 §5: the Inbox pills' crisp `pop`, felt where the selection tick wasn't; nothing as the finger lands, which may be
 * a scroll) and closes it, then does what the row says, once it has gone (never a push under a closing modal).
 * It opens from its corner (opacity and a 0.96 scale over 100 ms; opacity alone under Reduce Motion) and fades away; a
 * tap outside, Android's Back or VoiceOver's escape closes it. Plain over a page in Fun mode (plan 530).
 */
export function MailboxMenu(props: MenuProps) {
  return (
    <OffField>
      <Menu {...props} />
    </OffField>
  );
}

interface MenuProps {
  open: boolean;
  top: number;
  sections: readonly MenuSection[];
  onClose: () => void;
  onRow: (row: MenuRow) => void;
}

function Menu({ open, top, sections, onClose, onRow }: MenuProps) {
  const p = usePalette();
  const reduced = useReduceMotion();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const shown = useSharedValue(0);
  const [once] = useState(() => closeOnce<MenuRow>());
  useEffect(() => {
    if (open) {
      once.opened();
      shown.value = withTiming(1, OPEN);
      return;
    }
    // shut from outside (the screen left, a tab changed): what was chosen in it never happens later
    once.shut();
    cancelAnimation(shown);
    shown.value = 0;
  }, [open, shown, once]);
  useEffect(() => () => once.shut(), [once]);
  const finish = (opening: number) => {
    const done = once.end(opening);
    if (!done) return;
    onClose();
    if (done.row) onRow(done.row);
  };
  const close = (row: MenuRow | null) => {
    const opening = once.begin(row);
    if (opening === null) return;
    shown.value = withTiming(0, CLOSE, (done) => {
      if (done) scheduleOnRN(finish, opening);
    });
  };
  useOwnModal(open);
  const card = useAnimatedStyle(() => ({ opacity: shown.value, transform: reduced ? [] : [{ scale: 0.96 + 0.04 * shown.value }] }));
  const room = height - top - insets.bottom - metrics.tabBar - 16;
  return (
    <Modal visible={open} transparent animationType="none" onRequestClose={() => close(null)} statusBarTranslucent>
      <Pressable style={StyleSheet.absoluteFill} accessibilityLabel={t("common.close")} accessibilityRole="button" onPress={() => close(null)} />
      <Animated.View
        accessibilityViewIsModal
        onAccessibilityEscape={() => close(null)}
        style={[styles.card, card, { top, width: Math.min(WIDTH, width - 24), maxHeight: room, backgroundColor: p.cell, shadowColor: "#000" }, { transformOrigin: I18nManager.isRTL ? "top right" : "top left" }]}
      >
        <ScrollView accessibilityRole="menu" contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          {sections.map((s, i) => (
            <View key={s.key}>
              {i > 0 && <View style={[styles.sectionHair, { backgroundColor: p.hair }]} />}
              {s.title && (
                <Text accessibilityRole="header" style={[type.footnote, styles.title, { color: p.ink2 }]}>
                  {s.title}
                </Text>
              )}
              <Rows section={s} onPress={(row) => {
                if (once.closing()) return;
                haptic.pop();
                close(row);
              }} />
            </View>
          ))}
        </ScrollView>
      </Animated.View>
    </Modal>
  );
}

/** a section's rows, one to a line, a hairline between every two (the owner asked for them) */
function Rows({ section, onPress }: { section: MenuSection; onPress: (row: MenuRow) => void }) {
  const p = usePalette();
  return section.rows.map((row, i) => (
    <View key={row.key} style={styles.line}>
      {i > 0 && <View style={[styles.hair, { backgroundColor: p.hair }]} />}
      <Item row={row} onPress={() => onPress(row)} />
    </View>
  ));
}

function Item({ row, onPress }: { row: MenuRow; onPress: () => void }) {
  const p = usePalette();
  const chosen = row.kind === "scope" && row.chosen;
  const count = row.kind === "folders" ? 0 : row.count;
  const unread = row.kind === "box" ? row.unread : true;
  const said = [row.label, count > 0 ? `${unread ? `${t("list.row.unread")} ` : ""}${formatNumber(count)}` : null].filter(Boolean).join(", ");
  return (
    <Pressable
      accessibilityRole="menuitem"
      accessibilityLabel={said}
      accessibilityState={row.kind === "scope" ? { selected: chosen } : {}}
      onPress={onPress}
      style={({ pressed }) => [styles.cell, { backgroundColor: chosen ? p.pill : pressed ? p.fill : "transparent" }]}
    >
      <View style={styles.icon}>
        {row.kind === "folders" ? (
          <Icon name="folder" size={18} color={p.accent} />
        ) : row.icon ? (
          <Icon name={row.icon} size={18} color={chosen ? p.accent : p.ink2} />
        ) : (
          <View style={[row.kind === "scope" ? styles.diamond : styles.dot, { backgroundColor: markOf(p, row.mark ?? undefined) }]} />
        )}
      </View>
      <Text numberOfLines={1} style={[type.body, styles.label, { color: chosen ? p.accent : p.ink }, chosen && styles.chosen]}>
        {row.label}
      </Text>
      {chosen && <Icon name="check" size={14} color={p.accent} />}
      {count > 0 && <Text style={[type.subhead, { color: chosen ? p.accent : p.ink2 }]}>{formatNumber(count)}</Text>}
      {row.kind === "folders" && <Icon name="next" size={13} color={p.ink3} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { position: "absolute", start: 12, borderRadius: 18, shadowOpacity: 0.16, shadowRadius: 24, shadowOffset: { width: 0, height: 8 }, elevation: 12, overflow: "visible" },
  content: { paddingVertical: 6 },
  title: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4, fontWeight: "600" },
  line: { flexDirection: "row", paddingHorizontal: 6 },
  cell: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44, paddingHorizontal: 10, borderRadius: 10 },
  // the line's hairline starts at the label (past the icon's column), as the lists' do
  hair: { position: "absolute", top: 0, left: 44, right: 16, height: StyleSheet.hairlineWidth },
  sectionHair: { marginTop: 6, marginHorizontal: 16, height: StyleSheet.hairlineWidth },
  icon: { width: 20, alignItems: "center" },
  label: { flex: 1 },
  chosen: { fontWeight: "600" },
  dot: { width: 9, height: 9, borderRadius: 4.5 },
  diamond: { width: 9, height: 9, borderRadius: 1.5, transform: [{ rotate: "45deg" }] },
});
