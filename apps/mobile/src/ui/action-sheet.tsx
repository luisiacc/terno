import { t } from "@terno/i18n";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { metrics, usePalette } from "../theme";
import { Icon } from "./icon";
import { choicesOf, menuSheet, type MenuEntry } from "./menu-store";
import { ripple, showsPressed } from "./kit";
import { useReduceMotion } from "./reduce-motion";
import { type } from "./type";

/**
 * The menu sheet (`menuSheet`), one at the root: from the bottom, the entries in their order; an entry with choices opens
 * them in place (Later's, Move's), built as they open. More than fits scrolls, under its heading and above Cancel (a long
 * list of folders: Astra's step 2 review, 14). A tap outside, Back, or Cancel closes it. It comes as iOS's sheets do
 * (plan 399 §7): the dim fades in while the panel rises from below its own height, and both go back the same way on
 * closing, the last menu drawn until it's gone; Reduce Motion: it's there and gone at once.
 */
export function MenuSheetHost() {
  const shown = useSyncExternalStore(menuSheet.subscribe, menuSheet.current);
  // the last one stays drawn while it leaves
  const last = useRef(shown);
  if (shown) last.current = shown;
  const drawn = shown ?? last.current;
  // a new menu is a new sheet: its submenu state starts closed
  return <ActionSheet key={drawn?.id ?? 0} entries={drawn?.entries ?? []} title={drawn?.title} open={shown !== null} onClose={() => shown && menuSheet.close(shown.id)} />;
}

/** the iOS sheet's curve: a quick start that settles long */
const SHEET = Easing.bezier(0.32, 0.72, 0, 1);
const RISE = { duration: 300, easing: SHEET } as const;
const FALL = { duration: 220, easing: SHEET } as const;

function ActionSheet({ entries, title, open, onClose }: { entries: MenuEntry[]; title?: string | undefined; open: boolean; onClose: () => void }) {
  const p = usePalette();
  const { bottom } = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const reduced = useReduceMotion();
  const [inside, setInside] = useState<{ entry: MenuEntry; choices: MenuEntry[] } | null>(null);
  // on screen while open, and while it leaves
  const [mounted, setMounted] = useState(open);
  const k = useSharedValue(0);
  useEffect(() => {
    if (open) setMounted(true);
    else if (reduced) {
      k.value = 0;
      setMounted(false);
    } else
      k.value = withTiming(0, FALL, (finished) => {
        if (finished) scheduleOnRN(setMounted, false);
      });
  }, [open, reduced, k]);
  // it rises once the modal is up, so no frame of it is spent behind the presentation
  const shownUp = () => {
    k.value = reduced ? 1 : withTiming(1, RISE);
  };
  const dim = useAnimatedStyle(() => ({ opacity: k.value }));
  const rise = useAnimatedStyle(() => ({ transform: [{ translateY: `${(1 - k.value) * 100}%` }] }));
  // closing, it keeps what it shows (the submenu chosen from) and takes no more taps, so nothing else can be done on its
  // way out (Astra's code review of plan 399, 5); a new menu is a new sheet, with its submenu closed
  const close = () => {
    if (open) onClose();
  };
  const shown = inside?.choices ?? entries;
  return (
    <Modal visible={mounted} transparent animationType="none" onShow={shownUp} onRequestClose={inside ? () => setInside(null) : close} statusBarTranslucent navigationBarTranslucent>
      <View pointerEvents={open ? "auto" : "none"} accessibilityElementsHidden={!open} importantForAccessibility={open ? "auto" : "no-hide-descendants"} style={styles.fill}>
        <Animated.View style={[styles.scrim, { backgroundColor: p.scrim }, dim]}>
          <Pressable accessibilityLabel={t("common.close")} style={styles.fill} onPress={close} />
        </Animated.View>
        <Animated.View style={[styles.sheet, { backgroundColor: p.cell, paddingBottom: bottom + 8 }, rise]}>
          {(inside || title) && <Text style={[styles.heading, { color: p.ink2 }]}>{inside?.entry.label ?? title}</Text>}
          {inside?.entry.note ? <Text style={[styles.note, { color: p.ink2 }]}>{inside.entry.note}</Text> : null}
          <ScrollView style={{ maxHeight: height * 0.6 }} bounces={false}>
          {shown.map((e) => (
            <Pressable
              {...ripple(p)}
              key={e.key}
              accessibilityRole="button"
              accessibilityLabel={e.subtitle ? `${e.label}, ${e.subtitle}` : e.label}
              accessibilityState={e.checked !== undefined ? { selected: e.checked } : undefined}
              style={({ pressed }) => [styles.entry, showsPressed(pressed) && { backgroundColor: p.fill }]}
              onPress={() => {
                if (!open) return;
                const choices = choicesOf(e);
                if (choices) return setInside({ entry: e, choices });
                close();
                e.onPress?.();
              }}
            >
              {e.icon && <Icon name={e.icon} size={22} color={e.destructive ? p.danger : p.ink2} />}
              <View style={styles.words}>
                <Text style={[styles.label, { color: e.destructive ? p.danger : p.ink }]}>{e.label}</Text>
                {e.subtitle ? <Text style={[styles.subtitle, { color: p.ink2 }]}>{e.subtitle}</Text> : null}
              </View>
              {e.checked && <Icon name="check" size={18} color={p.accent} />}
            </Pressable>
          ))}
          </ScrollView>
          <Pressable {...ripple(p)} accessibilityRole="button" style={({ pressed }) => [styles.entry, showsPressed(pressed) && { backgroundColor: p.fill }]} onPress={inside ? () => setInside(null) : close}>
            <Text style={[styles.label, { color: p.ink2 }]}>{t(inside ? "menu.back" : "common.cancel")}</Text>
          </Pressable>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { ...StyleSheet.absoluteFill },
  fill: { flex: 1 },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingTop: 12 },
  heading: { ...type.subhead, fontWeight: "500", paddingHorizontal: metrics.gutter, paddingVertical: 8 },
  note: { ...type.footnote, paddingHorizontal: metrics.gutter, marginTop: -6, paddingBottom: 8 },
  entry: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 56, paddingHorizontal: metrics.gutter },
  words: { flex: 1, paddingVertical: 8 },
  label: type.body,
  subtitle: type.subhead,
});
