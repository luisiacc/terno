import { t } from "@terno/i18n";
import { createContext, use, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Modal, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View, type LayoutChangeEvent } from "react-native";
import { FlatList, GestureDetector, GestureHandlerRootView, usePanGesture } from "react-native-gesture-handler";
import Animated, { cancelAnimation, Easing, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { metrics, usePalette } from "../theme";
import { Icon } from "./icon";
import { choicesOf, menuSheet, type MenuEntry } from "./menu-store";
import { ripple, showsPressed } from "./kit";
import { useReduceMotion } from "./reduce-motion";
import { closes, dragged } from "./sheet-drag";
import { type } from "./type";

/**
 * The menu sheet (`menuSheet`), one at the root: from the bottom, the entries in their order; an entry with choices opens
 * them in place (Later's, Move's), built as they open, and Back (the row, or Android's Back) returns to the menu it came
 * from. More than fits scrolls, under its heading and above Cancel, as a virtualized list (a Move with hundreds of
 * folders: Astra's step 2 review, 14; plan 400, Astra's UI review 11). A tap outside, Back, Cancel, or a drag down closes
 * it. It comes as iOS's sheets do (plan 399 §7): the dim fades in while the panel rises from below its own height, and
 * both go back the same way on closing, the last menu drawn until it's gone; Reduce Motion: it's there and gone at once.
 * A menu with a head (plan 422: a person's card) draws it above its entries, scrolling with them.
 */
export function MenuSheetHost() {
  const shown = useSyncExternalStore(menuSheet.subscribe, menuSheet.current);
  // the last one stays drawn while it leaves, and is let go once it's gone: what its entries hold (a message) isn't kept
  // until the next menu (Astra's review of plan 422, 6)
  const last = useRef(shown);
  const [, letGo] = useState(0);
  if (shown) last.current = shown;
  const drawn = shown ?? last.current;
  const gone = () => {
    if (shown || !last.current) return;
    last.current = null;
    letGo((n) => n + 1);
  };
  const closed = () => {
    if (!shown) return;
    menuSheet.close(shown.id);
    shown.onClosed?.();
  };
  // a new menu is a new sheet: its submenu state starts closed
  return <ActionSheet key={drawn?.id ?? 0} entries={drawn?.entries ?? []} title={drawn?.title} head={drawn?.head} bare={drawn?.bare} open={shown !== null} onClose={closed} onGone={gone} />;
}

/** plan 422: a head's way to do what's pressed in it: the sheet closes, and it happens once the sheet has gone (`after`) */
const SheetClose = createContext<((then: () => void) => void) | null>(null);

/** in a menu's head: close the sheet, then do `then`; outside a sheet, `then` alone */
export function useMenuSheetClose(): (then: () => void) => void {
  return use(SheetClose) ?? ((then) => then());
}

/** the iOS sheet's curve: a quick start that settles long */
const SHEET = Easing.bezier(0.32, 0.72, 0, 1);
const RISE = { duration: 300, easing: SHEET } as const;
const FALL = { duration: 220, easing: SHEET } as const;
/** let go short of closing, it settles back without a bounce */
const BACK = { duration: 300, dampingRatio: 1, overshootClamping: true } as const;
/** an entry's least height, for how many to draw at first */
const ROW = 56;
/** the panel's own: its top padding and grabber, and Cancel */
const CHROME = 6 + 5 + 7 + ROW;
/** the list, its offset read on the UI thread (the drag asks it every frame) */
const List = Animated.createAnimatedComponent(FlatList<MenuEntry>);

function ActionSheet({ entries, title, head, bare = false, open, onClose, onGone }: { entries: MenuEntry[]; title?: string | undefined; head?: ReactNode; bare?: boolean | undefined; open: boolean; onClose: () => void; onGone: () => void }) {
  const p = usePalette();
  const { top, bottom } = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const reduced = useReduceMotion();
  // the submenus opened, the deepest last: Back returns to the one before (plan 400, Astra's UI review 11)
  const [path, setPath] = useState<{ entry: MenuEntry; choices: MenuEntry[] }[]>([]);
  const inside = path.at(-1) ?? null;
  // on screen while open, and while it leaves
  const [mounted, setMounted] = useState(open);
  // plan 422 (Codex's critique, 3): what opens a screen or the composer waits until the sheet has gone: iOS presents one
  // modal at a time, and a push under the closing sheet is never seen. iOS says when its modal is gone (`onDismiss`);
  // Android's is gone once it's no longer drawn.
  const pending = useRef<(() => void) | null>(null);
  const runPending = () => {
    const then = pending.current;
    pending.current = null;
    then?.();
    onGone();
  };
  useEffect(() => {
    if (!mounted && Platform.OS !== "ios") runPending();
  }, [mounted]);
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

  // the drag down (plan 400, Astra's UI review 11): `y` is the panel's way below its rest, on top of its rise; held from
  // the list it waits for the list's top (`scrolled`), counting from where the finger was then (`from`)
  const y = useSharedValue(0);
  const from = useSharedValue(0);
  const inList = useSharedValue(false);
  const scrolled = useSharedValue(0);
  const panel = useSharedValue(0);
  const list = useSharedValue({ top: 0, bottom: 0 });
  // pulled down from its list, the panel owns the finger until it's back at rest: the list doesn't scroll meanwhile, so
  // reversing takes the panel back up first, never a snap (Astra's code review of plan 400, 9)
  const [held, setHeld] = useState(false);
  const holding = useSharedValue(false);
  const hold = (on: boolean) => {
    "worklet";
    if (holding.value === on) return;
    holding.value = on;
    scheduleOnRN(setHeld, on);
  };
  const onScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      scrolled.value = e.contentOffset.y;
    },
  });
  // closing, it keeps what it shows (the submenu chosen from) and takes no more taps, so nothing else can be done on its
  // way out (Astra's code review of plan 399, 5); a new menu is a new sheet, with its submenu closed
  const close = () => {
    if (open) onClose();
  };
  const back = () => {
    scrolled.value = 0;
    setPath((was) => was.slice(0, -1));
  };
  const pan = usePanGesture({
    enabled: open,
    activeOffsetY: [-8, 8],
    failOffsetX: [-24, 24],
    onActivate: (e) => {
      "worklet";
      // grabbing it while it settles takes it where it is
      cancelAnimation(y);
      const at = e.y - e.translationY;
      inList.value = at >= list.value.top && at <= list.value.bottom;
      from.value = e.translationY - y.value;
    },
    onUpdate: (e) => {
      "worklet";
      // the list is scrolling, the panel at rest: the list's
      if (inList.value && !holding.value && scrolled.value > 0) {
        from.value = e.translationY;
        return;
      }
      const next = dragged(e.translationY - from.value, inList.value);
      if (inList.value) hold(next > 0);
      y.value = next;
    },
    onDeactivate: (e) => {
      "worklet";
      hold(false);
      if (!e.canceled && closes(y.value, e.velocityY, panel.value)) {
        scheduleOnRN(close);
        return;
      }
      y.value = reduced ? 0 : withSpring(0, { ...BACK, velocity: e.velocityY });
    },
  });

  const dim = useAnimatedStyle(() => ({ opacity: k.value * (panel.value > 0 ? 1 - Math.min(1, Math.max(0, y.value) / panel.value) : 1) }));
  const rise = useAnimatedStyle(() => ({ transform: [{ translateY: `${(1 - k.value) * 100}%` }, { translateY: y.value }] }));
  const shown = inside?.choices ?? entries;
  const row = ({ item: e }: { item: MenuEntry }) => (
    <Pressable
      {...ripple(p)}
      accessibilityRole="button"
      accessibilityLabel={e.subtitle ? `${e.label}, ${e.subtitle}` : e.label}
      accessibilityState={e.checked !== undefined ? { selected: e.checked } : undefined}
      style={({ pressed }) => [styles.entry, showsPressed(pressed) && { backgroundColor: p.fill }]}
      onPress={() => {
        if (!open) return;
        const choices = choicesOf(e);
        if (choices) {
          scrolled.value = 0;
          return setPath((was) => [...was, { entry: e, choices }]);
        }
        close();
        if (e.after) pending.current = e.onPress ?? null;
        else e.onPress?.();
      }}
    >
      {e.icon && <Icon name={e.icon} size={22} color={e.destructive ? p.danger : p.ink2} />}
      <View style={styles.words}>
        <Text style={[styles.label, { color: e.destructive ? p.danger : p.ink }]}>{e.label}</Text>
        {e.subtitle ? <Text style={[styles.subtitle, { color: p.ink2 }]}>{e.subtitle}</Text> : null}
      </View>
      {e.checked && <Icon name="check" size={18} color={p.accent} />}
    </Pressable>
  );
  // a head takes room of its own: the whole panel then stays under the status bar with room to spare, the list (the
  // head with the entries) shrinking inside it so Cancel is always there (Codex's critique, 11); the entries alone keep theirs
  const listMax = head ? Math.min(height * 0.85, height - top - 24) - (bare ? CHROME - ROW : CHROME) - bottom - 8 : height * 0.6;
  // what a press in the head does: only while open, the sheet closing first, it once the sheet has gone
  const closeThen = (then: () => void) => {
    if (!open) return;
    close();
    pending.current = then;
  };
  return (
    <Modal visible={mounted} transparent animationType="none" onShow={shownUp} onDismiss={Platform.OS === "ios" ? runPending : undefined} onRequestClose={inside ? back : close} statusBarTranslucent navigationBarTranslucent>
      {/* a modal is a window of its own: its gestures need their own root */}
      <GestureHandlerRootView pointerEvents={open ? "auto" : "none"} accessibilityElementsHidden={!open} importantForAccessibility={open ? "auto" : "no-hide-descendants"} style={styles.fill}>
        <Animated.View style={[styles.scrim, { backgroundColor: p.scrim }, dim]}>
          <Pressable accessibilityLabel={t("common.close")} style={styles.fill} onPress={close} />
        </Animated.View>
        <GestureDetector gesture={pan}>
          <Animated.View onLayout={(e: LayoutChangeEvent) => (panel.value = e.nativeEvent.layout.height)} style={[styles.sheet, { backgroundColor: p.cell, paddingBottom: bottom + 8 }, rise]}>
            <View style={[styles.grabber, { backgroundColor: p.ink3 }]} />
            {(inside || title) && <Text style={[styles.heading, { color: p.ink2 }]}>{inside?.entry.label ?? title}</Text>}
            {inside?.entry.note ? <Text style={[styles.note, { color: p.ink2 }]}>{inside.entry.note}</Text> : null}
            {/* each submenu its own list, from its top; a few hundred entries draw only what's in sight */}
            <List
              key={path.length}
              data={shown}
              keyExtractor={(e) => e.key}
              renderItem={row}
              ListHeaderComponent={head && !inside ? <SheetClose value={closeThen}>{head}</SheetClose> : undefined}
              initialNumToRender={Math.ceil(listMax / ROW) + 1}
              maxToRenderPerBatch={12}
              windowSize={5}
              style={{ maxHeight: listMax }}
              bounces={false}
              overScrollMode="never"
              scrollEventThrottle={16}
              scrollEnabled={!held}
              onScroll={onScroll}
              onLayout={(e: LayoutChangeEvent) => (list.value = { top: e.nativeEvent.layout.y, bottom: e.nativeEvent.layout.y + e.nativeEvent.layout.height })}
              simultaneousWith={pan}
            />
            {!bare && (
              <Pressable {...ripple(p)} accessibilityRole="button" style={({ pressed }) => [styles.entry, showsPressed(pressed) && { backgroundColor: p.fill }]} onPress={inside ? back : close}>
                <Text style={[styles.label, { color: p.ink2 }]}>{t(inside ? "menu.back" : "common.cancel")}</Text>
              </Pressable>
            )}
          </Animated.View>
        </GestureDetector>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { ...StyleSheet.absoluteFill },
  fill: { flex: 1 },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingTop: 6 },
  // iOS's grabber: what says it can be pulled down
  grabber: { alignSelf: "center", width: 36, height: 5, borderRadius: 2.5, marginBottom: 7 },
  heading: { ...type.subhead, fontWeight: "500", paddingHorizontal: metrics.gutter, paddingVertical: 8 },
  note: { ...type.footnote, paddingHorizontal: metrics.gutter, marginTop: -6, paddingBottom: 8 },
  entry: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 56, paddingHorizontal: metrics.gutter },
  words: { flex: 1, paddingVertical: 8 },
  label: type.body,
  subtitle: type.subhead,
});
