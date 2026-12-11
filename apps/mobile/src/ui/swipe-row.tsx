import { useRef, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import ReanimatedSwipeable, { SwipeDirection, type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { metrics, usePalette } from "../theme";
import { Icon, type IconName } from "./icon";

/**
 * Plan 377 §1: a row that swipes, as iOS Mail's do: a full swipe either way commits that side's act, and the row leaves
 * with it (its snack has the Undo). Swipes are a shortcut: the same acts are in the row's menu and its screen reader
 * actions, so the actions here are hidden from VoiceOver. A row with no act on a side doesn't swipe that way. A recycled
 * row (a list's `id` changes under it) is a new swipeable, made before it's drawn, so a half-swiped row never shows on
 * another conversation and a late gesture's callback reaches only its own (Astra's review, 9).
 */
export interface SwipeAct {
  color: string;
  icon: IconName;
  label: string;
  run: () => void;
}

const SWIPE = 88;

export function SwipeRow({ id, leading, trailing, children }: { id: number | string; leading?: SwipeAct | null; trailing?: SwipeAct | null; children: ReactNode }) {
  const p = usePalette();
  const swipe = useRef<SwipeableMethods>(null);
  if (!leading && !trailing) return children;
  return (
    <ReanimatedSwipeable
      key={id}
      ref={swipe}
      friction={1.4}
      leftThreshold={SWIPE}
      rightThreshold={SWIPE}
      overshootFriction={6}
      renderLeftActions={leading ? () => <Action act={leading} side="left" /> : undefined}
      renderRightActions={trailing ? () => <Action act={trailing} side="right" /> : undefined}
      onSwipeableOpen={(direction) => {
        swipe.current?.close();
        if (direction === SwipeDirection.RIGHT) leading?.run();
        else trailing?.run();
      }}
    >
      {/* opaque under the finger: the actions show only where the row has moved off them */}
      <View style={{ backgroundColor: p.bg }}>{children}</View>
    </ReanimatedSwipeable>
  );
}

function Action({ act, side }: { act: SwipeAct; side: "left" | "right" }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.swipe, { backgroundColor: act.color, alignItems: side === "left" ? "flex-start" : "flex-end" }]}>
      <View style={styles.inner}>
        <Icon name={act.icon} size={22} color={metrics.onFill} />
        <Text style={styles.text}>{act.label}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  swipe: { width: SWIPE + 24, justifyContent: "center", paddingHorizontal: 22 },
  inner: { alignItems: "center", gap: 2 },
  text: { color: metrics.onFill, fontSize: 13, fontWeight: "600" },
});
