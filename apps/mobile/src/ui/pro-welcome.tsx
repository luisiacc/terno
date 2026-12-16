import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Animated, { Easing, Keyframe, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { successHaptic } from "../lib/haptics";
import { usePalette } from "../theme";
import { Icon } from "./icon";
import { useReduceMotion } from "./reduce-motion";

/** how long the check stays before the page goes: long enough to be seen and read, short of waiting */
export const WELCOME_HOLD_MS = 900;
/** the buttons give the check their place */
const BUTTONS_OUT = { duration: 150, easing: Easing.bezier(0.23, 1, 0.32, 1) };
/** the check settles from 0.8 with a little give, inside the phone's 300 ms (plan 460 §11's welcome, on the phone) */
export const CHECK_IN_MS = 280;
const CHECK_IN = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.8 }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: Easing.bezier(0.34, 1.56, 0.64, 1) },
}).duration(CHECK_IN_MS);

/**
 * Plan 477 §5: Pro confirmed has its moment. `welcome(then)` shows the check in the dock's place, felt as it settles (the
 * feedback's sound, fired with the first frames, stalled them: seen frame by frame on the simulator), and
 * runs `then` (the page's way on) once after the hold. A second `welcome` (the purchase's answer and the plan arriving)
 * does nothing. A page left meanwhile never runs `then`, and a `welcome` after it has gone does nothing: it's already where
 * it went.
 */
export function useProWelcome(): { welcomed: boolean; welcome: (then: () => void) => void } {
  const [welcomed, setWelcomed] = useState(false);
  const started = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const felt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      if (timer.current) clearTimeout(timer.current);
      if (felt.current) clearTimeout(felt.current);
    };
  }, []);
  const welcome = useCallback((then: () => void) => {
    // a purchase's answer can come after its page has gone: nothing is felt and nothing goes anywhere (Codex's code review, 1)
    if (started.current || gone.current) return;
    started.current = true;
    setWelcomed(true);
    felt.current = setTimeout(() => {
      felt.current = null;
      successHaptic();
    }, CHECK_IN_MS);
    timer.current = setTimeout(() => {
      timer.current = null;
      then();
    }, WELCOME_HOLD_MS);
  }, []);
  return { welcomed, welcome };
}

/**
 * The offer's dock, and once welcomed the check in its place: the buttons fade as they last were (the purchase's end
 * changes them, and the dock would change height under the check: Codex's critique, 4), take no touch and say nothing,
 * and the accent disc with its check settles in (at once under Reduce Motion). Decoration: the snack on the next screen says it.
 */
export function WelcomeDock({ welcomed, style, children }: { welcomed: boolean; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  const last = useRef(children);
  if (!welcomed) last.current = children;
  // the same buttons, faded where they are: the dock keeps their height (an exiting copy would stack under a new one)
  const shown = useSharedValue(1);
  useEffect(() => {
    if (welcomed) shown.value = reduced ? 0 : withTiming(0, BUTTONS_OUT);
  }, [welcomed, reduced, shown]);
  const fade = useAnimatedStyle(() => ({ opacity: shown.value }));
  return (
    <View>
      <Animated.View style={[style, fade]} pointerEvents={welcomed ? "none" : "auto"} accessibilityElementsHidden={welcomed} importantForAccessibility={welcomed ? "no-hide-descendants" : "auto"}>
        {welcomed ? last.current : children}
      </Animated.View>
      {welcomed ? (
        <View testID="pro-welcome" style={styles.over} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Animated.View entering={reduced ? undefined : CHECK_IN} style={[styles.disc, { backgroundColor: p.accent }]}>
            <Icon name="check" size={30} color={p.onAccent} />
          </Animated.View>
        </View>
      ) : null}
    </View>
  );
}

const DISC = 64;
const styles = StyleSheet.create({
  over: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center" },
  disc: { width: DISC, height: DISC, borderRadius: DISC / 2, alignItems: "center", justifyContent: "center" },
});
