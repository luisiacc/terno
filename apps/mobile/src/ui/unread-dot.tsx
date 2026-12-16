import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from "react-native-reanimated";
import { takeReadAct } from "./read-acts";
import { reducedNow } from "./reduce-motion";

/** plan 460's strong ease-out: what arrives or answers lands in the first frames */
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
/** read: it shrinks to this as it fades; unread: it grows from this */
const GONE = 0.4;
const COMING = 0.6;
export const DOT_OUT_MS = 150;
export const DOT_IN_MS = 160;
/** a swipe's act lands as it's let go, the row still out to the side: the dot waits for the row to come home (about four
 * frames, seen frame by frame on the simulator), or its answer plays where nobody sees it; 120 + 160 stays under 300 ms */
export const DOT_WAIT_MS = 120;

/**
 * Plan 477 §6: a row's unread dot. On a live row, a read or unread act just made on it (a swipe, the row's menu:
 * `read-acts`) is answered by the dot shrinking away or growing back, once the swiped row is home. Any other change (read
 * by opening it, another device) sets it at once, and a recycled row is another conversation, a new dot set at once
 * (`key`), so a scroll never animates one. At rest it's a plain view: only the dot answering an act is animated (a
 * recycled row pays for nothing more: Codex's code review, 10). Still rows (onboarding's and Settings' pictures) draw it as
 * it is. Reduce Motion: at once.
 */
export function UnreadDot({ id, unread, live, style }: { id: number; unread: boolean; live: boolean; style: StyleProp<ViewStyle> }) {
  if (!live) return unread ? <View style={style} /> : null;
  return <LiveDot key={id} id={id} unread={unread} style={style} />;
}

function LiveDot({ id, unread, style }: { id: number; unread: boolean; style: StyleProp<ViewStyle> }) {
  // the act this dot is answering (the flag it went to, and which time: a second act plays again)
  const [moving, setMoving] = useState<{ unread: boolean; n: number } | null>(null);
  const was = useRef(unread);
  // before the screen shows the new flag, so the dot never blinks to its end before playing towards it
  useLayoutEffect(() => {
    if (was.current === unread) return;
    was.current = unread;
    const answers = takeReadAct(id, unread) && !reducedNow();
    setMoving((m) => (answers ? { unread, n: (m?.n ?? 0) + 1 } : null));
  }, [id, unread]);
  if (moving?.unread === unread) return <MovingDot key={moving.n} unread={unread} style={style} />;
  return unread ? <View style={style} /> : null;
}

/** the dot on its way to `unread`, from where it was */
function MovingDot({ unread, style }: { unread: boolean; style: StyleProp<ViewStyle> }) {
  const shown = useSharedValue(unread ? 0 : 1);
  useEffect(() => {
    shown.value = withDelay(DOT_WAIT_MS, withTiming(unread ? 1 : 0, { duration: unread ? DOT_IN_MS : DOT_OUT_MS, easing: EASE_OUT }));
  }, [unread, shown]);
  const from = unread ? COMING : GONE;
  const look = useAnimatedStyle(() => ({ opacity: shown.value, transform: [{ scale: from + (1 - from) * shown.value }] }));
  return <Animated.View testID="unread-dot" pointerEvents="none" style={[style, look]} />;
}
