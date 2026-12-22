import { t } from "@terno/i18n";
import { useCallback, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { cancelAnimation, Easing, interpolate, useAnimatedStyle, useSharedValue, withSpring, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { haptic } from "../lib/haptics";
import { metrics, usePalette } from "../theme";
import { Icon, type IconName } from "./icon";
import { ripple, showsPressed } from "./kit";
import { reducedNow, useReduceMotion } from "./reduce-motion";
import { armedAt, backEdge, panOffsets, released } from "./swipe-math";
import { swipeOpen } from "./swipe-open";

/**
 * Plan 397 §1, reworked in plan 399: a row that swipes, as iOS Mail's do. A short swipe opens its buttons and the row
 * stays open: leading the one act, trailing More (the row's menu) and the act, each tapped or not (Astra's step 2
 * review, 6: a swipe meant to reach More deleted the conversation). A long one, past half the row by the finger itself
 * (never by a flick's speed: `swipe-math`), arms that side's act: its button takes the whole side, its glyph swells and
 * the phone ticks, and letting go does it; coming back disarms it the same way. An act that takes the row out of its list
 * slides it off first (the list closes the gap: list-motion). One row is open at a time, and a scroll closes it
 * (`swipe-open`). A tap on the open row closes it. Swipes are a shortcut: the same acts are in the row's menu and its
 * screen reader actions, so the buttons are hidden from VoiceOver. A row with no act on a side doesn't swipe that way. A
 * recycled row (a list's `id` changes under it) is a new row, made before it's drawn, so a half-swiped row never shows
 * on another conversation and a late gesture's callback reaches only its own (Astra's review, 9).
 */
export interface SwipeAct {
  color: string;
  icon: IconName;
  label: string;
  run: () => void;
  /** it takes the row out of the list it's in (Archive from the Inbox, Done in What matters): the row slides off first */
  leaves?: boolean;
  /** Delete: a firmer tap when the button is pressed */
  destructive?: boolean;
}

/** a button's room: its rounded face and half the gap on each side */
export const BUTTON = 76;
/** the gap between buttons, and round them */
export const GAP = 6;
/** settling open or shut after a finger: no overshoot past the buttons, the release's speed carried on */
const SETTLE = { duration: 260, dampingRatio: 1, overshootClamping: true } as const;
/** a leaving row's way off: quick, decelerating (iOS's strong ease-out) */
const OFF = { duration: 180, easing: Easing.bezier(0.23, 1, 0.32, 1) } as const;
/** the act's button taking the side or giving it back, and its glyph's swell */
const TAKE = { duration: 140, easing: Easing.bezier(0.23, 1, 0.32, 1) } as const;

export function SwipeRow(props: { id: number | string; leading?: SwipeAct | null; trailing?: SwipeAct | null; more?: (() => void) | null; inset?: number; glass?: boolean; children: ReactNode }) {
  if (!props.leading && !props.trailing) return props.children;
  return <Swiped key={props.id} {...props} />;
}

function Swiped({ leading, trailing, more, inset = 0, glass = false, children }: { leading?: SwipeAct | null; trailing?: SwipeAct | null; more?: (() => void) | null; inset?: number; glass?: boolean; children: ReactNode }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  // see-through, on What matters' panel or on the field itself (plan 530)
  const clear = glass || !!p.field;
  const Buttons = clear ? CutSide : Side;
  const x = useSharedValue(0);
  const start = useSharedValue(0);
  const width = useSharedValue(0);
  /** the side whose act letting go would do: 1 leading, -1 trailing, 0 neither */
  const armed = useSharedValue<1 | -1 | 0>(0);
  const [open, setOpen] = useState(false);
  /** an act accepted and sliding the row off: nothing takes the row back now */
  const leaving = useSharedValue(false);
  const [gone, setGone] = useState(false);
  const left = leading ? BUTTON + GAP : 0;
  const right = trailing ? BUTTON * (more ? 2 : 1) + GAP : 0;
  // plain values for the gesture's worklets (the acts' functions stay on this side)
  const leadLeaves = !!leading?.leaves;
  const trailLeaves = !!trailing?.leaves;

  /** shut from outside: another row opened, the list scrolled */
  const shut = useCallback(() => {
    if (leaving.value) return;
    x.value = reducedNow() ? 0 : withSpring(0, SETTLE);
    armed.value = 0;
    setOpen(false);
  }, [x, armed, leaving]);
  useEffect(() => () => swipeOpen.closed(shut), [shut]);
  const began = useCallback(() => swipeOpen.opened(shut), [shut]);
  const rested = useCallback(
    (isOpen: boolean) => {
      setOpen(isOpen);
      if (!isOpen) swipeOpen.closed(shut);
    },
    [shut],
  );
  const commit = useCallback(
    (side: 1 | -1) => {
      swipeOpen.closed(shut);
      (side === 1 ? leading : trailing)?.run();
    },
    [leading, trailing, shut],
  );
  /**
   * An accepted act that takes the row: it runs when the slide would end, by the clock, not the animation's callback, so a
   * scroll, another row or the list recycling this one can't cancel what the person already felt (Astra's code review of
   * plan 399, 1). The timer outlives the row on purpose.
   */
  const offThen = useCallback(
    (side: 1 | -1) => {
      setGone(true);
      setOpen(false);
      setTimeout(() => commit(side), OFF.duration);
    },
    [commit],
  );

  // plain keys: the worklets plugin refuses a spread in a gesture's config
  const offsets = panOffsets({ left, right });
  const pan = usePanGesture({
    enabled: !gone,
    activeOffsetX: offsets.activeOffsetX,
    failOffsetX: offsets.failOffsetX,
    failOffsetY: [-10, 10],
    // Back's edge, from the screen's (`inset`: how far in the row starts, a card's margin: plan 454)
    hitSlop: { left: backEdge(inset) },
    onActivate: () => {
      "worklet";
      if (leaving.value) return;
      // grabbing a row still settling takes it where it is
      cancelAnimation(x);
      start.value = x.value;
      armed.value = 0;
      scheduleOnRN(began);
    },
    onUpdate: (e) => {
      "worklet";
      if (leaving.value) return;
      const next = start.value + e.translationX;
      x.value = next > 0 ? (left ? next : 0) : right ? next : 0;
      // the line: felt once each way, on the frame it's crossed (never per frame)
      const now = armedAt(x.value, { left, right, width: width.value }, armed.value);
      if (now !== armed.value) {
        armed.value = now;
        scheduleOnRN(haptic.armed);
      }
    },
    onDeactivate: (e) => {
      "worklet";
      if (leaving.value) return;
      const end = released(x.value, e.velocityX, { left, right, width: width.value }, armed.value, e.canceled, start.value);
      if (end.act !== 0) {
        const side = end.act;
        if ((side === 1 ? leadLeaves : trailLeaves) && !reduced) {
          // off the edge, then the act (and the list's glide): the row never snaps back before it goes
          leaving.value = true;
          x.value = withTiming(side * width.value, OFF);
          scheduleOnRN(offThen, side);
          return;
        }
        armed.value = 0;
        x.value = reduced ? 0 : withSpring(0, { ...SETTLE, velocity: e.velocityX });
        scheduleOnRN(commit, side);
        scheduleOnRN(setOpen, false);
        return;
      }
      armed.value = 0;
      x.value = reduced ? end.to : withSpring(end.to, { ...SETTLE, velocity: e.velocityX });
      scheduleOnRN(rested, end.to !== 0);
    },
  });

  /** a tapped button: an act that takes the row sends it off the way it was opened, then runs (`commit`) */
  const tap = (side: 1 | -1) => () => {
    const act = side === 1 ? leading : trailing;
    if (act?.destructive) haptic.destructive();
    else haptic.act();
    if ((side === 1 ? leadLeaves : trailLeaves) && !reduced) {
      armed.value = side;
      leaving.value = true;
      x.value = withTiming(side * width.value, OFF);
      offThen(side);
      return;
    }
    shut();
    commit(side);
  };
  const tapMore = () => {
    shut();
    swipeOpen.closed(shut);
    more?.();
  };

  const moved = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  return (
    <View onLayout={(e: LayoutChangeEvent) => (width.value = e.nativeEvent.layout.width)} style={styles.clip}>
      {leading && (
        <Buttons x={x} side={1} min={left}>
          <Button act={leading} x={x} armed={armed} side={1} reduced={reduced} onPress={tap(1)} />
        </Buttons>
      )}
      {trailing && (
        <Buttons x={x} side={-1} min={right}>
          {more && <MoreButton x={x} armed={armed} color={p.swipe.more} reduced={reduced} onPress={tapMore} />}
          <Button act={trailing} x={x} armed={armed} side={-1} reduced={reduced} onPress={tap(-1)} />
        </Buttons>
      )}
      <GestureDetector gesture={pan}>
        {/* opaque under the finger: the buttons show only where the row has moved off them (on glass they're cut there: `CutSide`) */}
        <Animated.View style={[moved, !clear && { backgroundColor: p.bg }]}>
          {children}
          {open && <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={shut} />}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

interface SideProps {
  x: SharedValue<number>;
  side: 1 | -1;
  min: number;
  children: ReactNode;
}

/** One side's buttons, behind the row: as wide as the row has moved, never narrower than its buttons. */
function Side({ x, side, min, children }: SideProps) {
  const style = useAnimatedStyle(() => ({ width: Math.max(min, side * x.value), opacity: side * x.value > 0 ? 1 : 0 }));
  return (
    <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.side, side === 1 ? styles.left : styles.right, style]}>
      {children}
    </Animated.View>
  );
}

/** Plan 530: a side under a see-through row: only what the row has uncovered is drawn, so it never shows through its words. */
function CutSide(props: SideProps) {
  const { x, side } = props;
  const uncovered = useAnimatedStyle(() => ({ width: Math.max(0, side * x.value) }));
  return (
    <Animated.View style={[styles.cut, side === 1 ? styles.left : styles.right, uncovered]}>
      <Side {...props} />
    </Animated.View>
  );
}

/** Android's ripple on a filled action: white's state layer, as the words */
const ON_FILL_PRESSED = "#ffffff3d";

/**
 * The act's button: a rounded face that fills what the row uncovers, its glyph and word held beside the row's edge (as
 * iOS Mail's ride along), growing in from 0.6 as its own width is uncovered, so the glyph is never cut by the edge. Armed,
 * the glyph swells a little: the picture's half of the tick.
 */
function Button({ act, x, armed, side, reduced, onPress }: { act: SwipeAct; x: SharedValue<number>; armed: SharedValue<1 | -1 | 0>; side: 1 | -1; reduced: boolean; onPress: () => void }) {
  const reveal = useAnimatedStyle(() => {
    const u = interpolate(side * x.value, [0, BUTTON], [0, 1], "clamp");
    // Reduce Motion: the swell and the reveal's growth go; the reveal's fade stays (it follows the finger)
    if (reduced) return { opacity: u, transform: [{ scale: 1 }] };
    return { opacity: u, transform: [{ scale: 0.6 + 0.4 * u }, { scale: withTiming(armed.value === side ? 1.12 : 1, TAKE) }] };
  });
  return (
    <Pressable {...ripple({ hair: ON_FILL_PRESSED })} onPress={onPress} style={styles.slot}>
      {({ pressed }) => <SwipeFace color={act.color} icon={act.icon} label={act.label} toward={side === 1 ? "right" : "left"} pressed={pressed} words={reveal} />}
    </Pressable>
  );
}

/**
 * A swipe's button as drawn: its rounded face in the act's fill, its glyph and word (`words`: the live row's reveal),
 * held toward the row's edge. The live row and Settings → Swipes' picture (plan 455) draw this one.
 */
export function SwipeFace({ color, icon, label, toward, pressed = false, words }: { color: string; icon: IconName; label: string; toward?: "right" | "left"; pressed?: boolean; words?: ComponentProps<typeof Animated.View>["style"] }) {
  return (
    <View style={[styles.face, toward === "right" ? styles.towardRight : toward === "left" ? styles.towardLeft : null, { backgroundColor: color }, showsPressed(pressed) && styles.pressed]}>
      <Animated.View style={[styles.words, words]}>
        <Icon name={icon} size={21} color={metrics.onFill} />
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.text}>
          {label}
        </Text>
      </Animated.View>
    </View>
  );
}

/**
 * A row resting open on one side (`side`: 1 leading, -1 trailing), still: the act's button, with More beside a trailing
 * one, in the room the row leaves, as a short swipe leaves it. A picture (plan 455's Settings → Swipes); no act: the row
 * as it rests.
 */
export function SwipeOpenStill({ side, act, more, children }: { side: 1 | -1; act: Pick<SwipeAct, "color" | "icon" | "label"> | null; more: string | null; children: ReactNode }) {
  const room = act ? (side === 1 ? BUTTON + GAP : BUTTON * (more ? 2 : 1) + GAP) : 0;
  return (
    <View style={styles.clip}>
      {act && (
        <View style={[styles.side, side === 1 ? styles.left : styles.right, { width: room }]}>
          {side === -1 && more && (
            // More's own room, as the live row's, so the act's slot never squeezes it (Codex's code review, 4)
            <View style={[styles.moreRoom, styles.moreStill]}>
              <View style={styles.moreSlot}>
                <SwipeFace color={more} icon="more" label={t("threadMenu.more")} />
              </View>
            </View>
          )}
          <View style={styles.slot}>
            <SwipeFace {...act} toward={side === 1 ? "right" : "left"} />
          </View>
        </View>
      )}
      <View style={{ transform: [{ translateX: side * room }] }}>{children}</View>
    </View>
  );
}

/** More, beside the trailing act: it gives its room to the act while the act is armed, and takes it back */
function MoreButton({ x, armed, color, reduced, onPress }: { x: SharedValue<number>; armed: SharedValue<1 | -1 | 0>; color: string; reduced: boolean; onPress: () => void }) {
  const room = useAnimatedStyle(() => {
    const away = armed.value === -1;
    if (reduced) return { width: away ? 0 : BUTTON, opacity: away ? 0 : 1 };
    return { width: withTiming(away ? 0 : BUTTON, TAKE), opacity: withTiming(away ? 0 : 1, TAKE) };
  });
  const reveal = useAnimatedStyle(() => {
    const u = interpolate(-x.value, [BUTTON, BUTTON * 2], [0, 1], "clamp");
    return { opacity: u, transform: [{ scale: reduced ? 1 : 0.6 + 0.4 * u }] };
  });
  return (
    <Animated.View style={[styles.moreRoom, room]}>
      <Pressable {...ripple({ hair: ON_FILL_PRESSED })} onPress={onPress} style={styles.moreSlot}>
        {({ pressed }) => <SwipeFace color={color} icon="more" label={t("threadMenu.more")} pressed={pressed} words={reveal} />}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  cut: { position: "absolute", top: 0, bottom: 0, overflow: "hidden" },
  clip: { overflow: "hidden" },
  side: { position: "absolute", top: 0, bottom: 0, flexDirection: "row", paddingVertical: GAP, paddingHorizontal: GAP / 2 },
  left: { left: 0 },
  right: { right: 0 },
  // the act's room grows with the swipe; More's stays a button wide
  slot: { flexGrow: 1, minWidth: BUTTON, paddingHorizontal: GAP / 2 },
  moreRoom: { overflow: "hidden" },
  moreStill: { width: BUTTON },
  moreSlot: { width: BUTTON, flex: 1, paddingHorizontal: GAP / 2 },
  face: { flex: 1, borderRadius: 14, borderCurve: "continuous", overflow: "hidden", justifyContent: "center", alignItems: "center" },
  // the glyph beside the row's edge: the leading side's edge is on its right, the trailing's on its left
  towardRight: { alignItems: "flex-end" },
  towardLeft: { alignItems: "flex-start" },
  words: { width: BUTTON - GAP, alignItems: "center", justifyContent: "center", gap: 3, paddingHorizontal: 4 },
  pressed: { opacity: 0.82 },
  text: { color: metrics.onFill, fontSize: 12, fontWeight: "600", letterSpacing: -0.06 },
});
