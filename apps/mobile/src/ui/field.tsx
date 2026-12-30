import { memo, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Platform, StyleSheet, useWindowDimensions, View, type ViewStyle } from "react-native";
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";
import { useBoot } from "../lib/boot";
import { FALLOFF, FLAT_BAR_FADE, warms, warmthOf, type Lit } from "../light-falloff";
import { fieldOf, metrics, OnField, usePalette, type FieldLight } from "../theme";
import { GLASS } from "./glass";
import { useReduceMotion, useSolidGrounds } from "./reduce-motion";

/**
 * Plan 530: whether the pages glow ("Fun mode", Settings → Appearance, off by default). Not while the system is asked
 * for solid grounds or more contrast: the page is then the plain one, and the choice is kept.
 */
export function useFunMode(): boolean {
  const on = useBoot()?.settings.phoneFunMode ?? false;
  const solid = useSolidGrounds();
  return on && !solid;
}

/**
 * A page on the field in Fun mode (Mail's lists, Ask, People, the newsletters): its own words and rows, in the palette
 * that lets the light through (`usePalette`), over a still field. No warm light: that one means late, and only What
 * matters says so. Off, the page as it is. `glow`: Ask's has the AI's violet in it.
 */
export function FieldPage({ glow, children }: { glow: "blue" | "ask"; children: ReactNode }) {
  const fun = useFunMode();
  const field = fieldOf(usePalette());
  return (
    <OnField.Provider value={fun}>
      <View style={styles.page}>
        {children}
        {fun && <Ground lights={field[glow]} />}
      </View>
    </OnField.Provider>
  );
}

/** the warm light coming or going: within the app's motion cap. Reduce Motion is asked live, not Reanimated's at launch */
const WARM = { duration: 100, reduceMotion: ReduceMotion.Never };

/**
 * What matters' field: still, soft light in Terno's blue, and a warm one over it as strong as what's late (`warmthOf`), so
 * the page cools as you clear it. Only that light's opacity ever moves, once per change you see: never for a first answer
 * (`late` null before it), another `space`, or a change out of sight (`moves` false). Decorative: the lead says it all.
 * It goes after the page's list and is drawn behind it (`BEHIND`).
 */
export const LightField = memo(function LightField({ late, space, moves }: { late: number | null; space: string; moves: boolean }) {
  const reduced = useReduceMotion();
  const warmth = warmthOf(late ?? 0);
  const shown = useSharedValue(warmth);
  const last = useRef<Lit | null>(null);
  useEffect(() => {
    const now = { late, space };
    const eased = moves && !reduced && warms(last.current, now);
    last.current = now;
    shown.value = eased ? withTiming(warmth, WARM) : warmth;
  }, [shown, warmth, late, space, moves, reduced]);
  const warm = useAnimatedStyle(() => ({ opacity: shown.value }));
  const field = fieldOf(usePalette());
  return (
    <Ground lights={field.blue}>
      {(size) => (
        <Animated.View style={[StyleSheet.absoluteFill, warm]}>
          <Lights lights={field.warm} {...size} />
        </Animated.View>
      )}
    </Ground>
  );
});

interface Size {
  width: number;
  height: number;
}

/** The field itself, behind the page before it: its ground, its still lights (none: `children` draws them), and what `children` draws over them */
export function Ground({ lights, children }: { lights?: readonly FieldLight[]; children?: (size: Size) => ReactNode }) {
  const field = fieldOf(usePalette());
  // the page's own size, the window's until it's known
  const win = useWindowDimensions();
  const [size, setSize] = useState({ width: win.width, height: win.height });
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={({ nativeEvent: { layout } }) => setSize((was) => (was.width === layout.width && was.height === layout.height ? was : { width: layout.width, height: layout.height }))}
      style={[StyleSheet.absoluteFill, BEHIND, { backgroundColor: field.base }]}
    >
      {lights && <Lights lights={lights} {...size} />}
      {children?.(size)}
      {/* a flat bar ends in the ground's own color: the light comes in under it, with no line where it starts */}
      {!GLASS && (
        <Svg width={size.width} height={FLAT_BAR_FADE} style={styles.top}>
          <Defs>
            <LinearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
              <Stop offset={0} stopColor={field.base} stopOpacity={1} />
              <Stop offset={1} stopColor={field.base} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Rect width={size.width} height={FLAT_BAR_FADE} fill="url(#fade)" />
        </Svg>
      )}
    </View>
  );
}

/**
 * Behind the views before it. iOS: by depth, as `zIndex` would make it the page's first view, where the tab bar and the
 * header look for the scroll view (a tap on the tab scrolls it to the top, the bar's edge follows it).
 */
const BEHIND: ViewStyle = Platform.OS === "ios" ? { transform: [{ matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -1, 1] }] } : { zIndex: -1 };

/** `lights` as one still picture, no taller than they reach (Android keeps its pixels in memory) */
export function Lights({ lights, width, height: page }: { lights: readonly FieldLight[]; width: number; height: number }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const long = Math.max(width, page);
  const height = Math.min(page, Math.ceil(Math.max(...lights.map((l) => l.y * page + l.r * long))));
  return (
    <Svg width={width} height={height} style={styles.top}>
      <Defs>
        {lights.map((l, i) => (
          <RadialGradient key={i} id={`${id}${i}`} cx={l.x * width} cy={l.y * page} r={l.r * long} gradientUnits="userSpaceOnUse">
            {FALLOFF.map(([at, k]) => (
              <Stop key={at} offset={at} stopColor={l.color} stopOpacity={l.strength * k} />
            ))}
          </RadialGradient>
        ))}
      </Defs>
      {lights.map((_, i) => (
        <Rect key={i} width={width} height={height} fill={`url(#${id}${i})`} />
      ))}
    </Svg>
  );
}

/**
 * One row's part of the glass panel a run of rows makes: rounded where the run starts and ends, one sheet between. Its rim
 * is drawn over it, taking no room, so a row that becomes the first or the last never changes size.
 */
export function PanelCell({ first, last, children }: { first: boolean; last: boolean; children: ReactNode }) {
  const field = fieldOf(usePalette());
  const corners = [first && styles.first, last && styles.last];
  return (
    <View style={[styles.cell, corners, { backgroundColor: field.panel }]}>
      {children}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.rim, first && styles.rimFirst, last && styles.rimLast, corners, { borderColor: field.edge }]} />
    </View>
  );
}

const RADIUS = 24;
const EDGE = StyleSheet.hairlineWidth;
const styles = StyleSheet.create({
  page: { flex: 1 },
  top: { position: "absolute", top: 0, left: 0 },
  cell: { marginHorizontal: metrics.gutter, borderCurve: "continuous", overflow: "hidden" },
  first: { borderTopLeftRadius: RADIUS, borderTopRightRadius: RADIUS },
  last: { borderBottomLeftRadius: RADIUS, borderBottomRightRadius: RADIUS },
  rim: { borderLeftWidth: EDGE, borderRightWidth: EDGE, borderCurve: "continuous" },
  rimFirst: { borderTopWidth: EDGE },
  rimLast: { borderBottomWidth: EDGE },
});
