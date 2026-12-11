import { t } from "@terno/i18n";
import { useCallback, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { metrics, usePalette } from "../theme";
import { Icon, type IconName } from "./icon";
import { ripple } from "./kit";

/**
 * Plan 377 §1: a row that swipes, as iOS Mail's do. A short swipe opens its buttons and the row stays open: leading the
 * one act, trailing More (the row's menu) and the act, each tapped or not (Astra's step 2 review, 6: a swipe meant to
 * reach More deleted the conversation). A long one, past half the row, does that side's act at once: the row leaves with
 * it, its snack has the Undo. A tap on the open row closes it. Swipes are a shortcut: the same acts are in the row's menu
 * and its screen reader actions, so the buttons are hidden from VoiceOver. A row with no act on a side doesn't swipe
 * that way. A recycled row (a list's `id` changes under it) is a new row, made before it's drawn, so a half-swiped row
 * never shows on another conversation and a late gesture's callback reaches only its own (Astra's review, 9).
 */
export interface SwipeAct {
  color: string;
  icon: IconName;
  label: string;
  run: () => void;
}

/** a button's width */
const BUTTON = 76;
/** past this share of the row, letting go does the act */
const FULL = 0.5;
/** a toss: the speed the release adds to where the row is */
const TOSS = 0.08;
const SPRING = { damping: 40, stiffness: 400, mass: 0.6, overshootClamping: true } as const;

export function SwipeRow(props: { id: number | string; leading?: SwipeAct | null; trailing?: SwipeAct | null; more?: (() => void) | null; children: ReactNode }) {
  if (!props.leading && !props.trailing) return props.children;
  return <Swiped key={props.id} {...props} />;
}

function Swiped({ leading, trailing, more, children }: { leading?: SwipeAct | null; trailing?: SwipeAct | null; more?: (() => void) | null; children: ReactNode }) {
  const p = usePalette();
  const reduced = useReducedMotion();
  const x = useSharedValue(0);
  const start = useSharedValue(0);
  const width = useSharedValue(0);
  const [open, setOpen] = useState(false);
  const left = leading ? BUTTON : 0;
  const right = trailing ? BUTTON * (more ? 2 : 1) : 0;

  const commit = useCallback((side: 1 | -1) => (side === 1 ? leading : trailing)?.run(), [leading, trailing]);
  const pan = usePanGesture({
    activeOffsetX: [-14, 14],
    failOffsetY: [-10, 10],
    onActivate: () => {
      "worklet";
      start.value = x.value;
    },
    onUpdate: (e) => {
      "worklet";
      const next = start.value + e.translationX;
      x.value = next > 0 ? (left ? next : 0) : right ? next : 0;
    },
    onDeactivate: (e) => {
      "worklet";
      const at = x.value + e.velocityX * TOSS;
      const full = Math.max(width.value * FULL, (left || right) + 40);
      let to = 0;
      if (left && x.value > 0 && at >= full) scheduleOnRN(commit, 1);
      else if (right && x.value < 0 && -at >= full) scheduleOnRN(commit, -1);
      else if (left && x.value > 0 && at > left / 2) to = left;
      else if (right && x.value < 0 && -at > right / 2) to = -right;
      x.value = reduced ? to : withSpring(to, SPRING);
      scheduleOnRN(setOpen, to !== 0);
    },
  });

  const close = () => {
    x.value = reduced ? 0 : withSpring(0, SPRING);
    setOpen(false);
  };
  const tap = (run: () => void) => () => {
    close();
    run();
  };

  const moved = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  return (
    <View onLayout={(e: LayoutChangeEvent) => (width.value = e.nativeEvent.layout.width)} style={styles.clip}>
      {leading && <Side x={x} side={1} min={left} color={leading.color}><Button act={leading} onPress={tap(leading.run)} grow /></Side>}
      {trailing && (
        <Side x={x} side={-1} min={right} color={trailing.color}>
          {more && <Button act={{ color: p.more, icon: "more", label: t("threadMenu.more"), run: more }} onPress={tap(more)} />}
          <Button act={trailing} onPress={tap(trailing.run)} grow />
        </Side>
      )}
      <GestureDetector gesture={pan}>
        {/* opaque under the finger: the buttons show only where the row has moved off them */}
        <Animated.View style={[moved, { backgroundColor: p.bg }]}>
          {children}
          {open && <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={close} />}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

/** One side's buttons, behind the row: as wide as the row has moved, never narrower than its buttons */
function Side({ x, side, min, color, children }: { x: SharedValue<number>; side: 1 | -1; min: number; color: string; children: ReactNode }) {
  const style = useAnimatedStyle(() => ({ width: Math.max(min, side * x.value), opacity: side * x.value > 0 ? 1 : 0 }));
  return (
    <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.side, side === 1 ? styles.left : styles.right, { backgroundColor: color }, style]}>
      {children}
    </Animated.View>
  );
}

/** Android's ripple on a filled action: white's state layer, as the words */
const ON_FILL_PRESSED = "#ffffff3d";

function Button({ act, onPress, grow = false }: { act: SwipeAct; onPress: () => void; grow?: boolean }) {
  return (
    <Pressable {...ripple({ hair: ON_FILL_PRESSED })} onPress={onPress} style={[styles.button, { backgroundColor: act.color }, grow && styles.grow]}>
      <Icon name={act.icon} size={22} color={metrics.onFill} />
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.text}>
        {act.label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: "hidden" },
  side: { position: "absolute", top: 0, bottom: 0, flexDirection: "row" },
  left: { left: 0 },
  right: { right: 0 },
  button: { width: BUTTON, alignItems: "center", justifyContent: "center", gap: 2, paddingHorizontal: 4 },
  grow: { flexGrow: 1 },
  text: { color: metrics.onFill, fontSize: 13, fontWeight: "600" },
});
