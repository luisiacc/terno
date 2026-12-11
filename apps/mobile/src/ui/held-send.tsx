import { t } from "@terno/i18n";
import { useEffect, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import Animated, { Easing, useAnimatedProps, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { useClient } from "../client-context";
import { useBoot } from "../lib/boot";
import { composer } from "../lib/composer";
import { heldSend, undoHeldSend, type HeldSend } from "../lib/held-send";
import { metrics, usePalette } from "../theme";
import { snack } from "./snack-store";

const AnimatedPath = Animated.createAnimatedComponent(Path);

/**
 * Plan 377 §4 (design 10): a message held for its Undo window, as a pill over the tab bar: who it went to and Undo, its
 * border draining over the window (owner: countdown = pill border). Undo takes it back and reopens its draft. Said once
 * to VoiceOver, with how long there is. With reduced motion the border stays whole.
 */
export function HeldSendPill() {
  const held = useSyncExternalStore(heldSend.subscribe, heldSend.current);
  if (!held) return null;
  return <Pill key={held.draftId} held={held} />;
}

function Pill({ held }: { held: HeldSend }) {
  const p = usePalette();
  const client = useClient();
  const boot = useBoot();
  const { bottom } = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const left = Math.max(0, held.goesAt - Date.now());
  const drawn = useSharedValue(reduced ? 100 : (left / held.windowMs) * 100);

  useEffect(() => {
    const timer = setTimeout(() => heldSend.done(held.draftId), left);
    if (!reduced) drawn.value = withTiming(0, { duration: left, easing: Easing.linear });
    AccessibilityInfo.announceForAccessibility(t("compose.held.status", { count: Math.max(1, Math.round(left / 1000)) }));
    return () => clearTimeout(timer);
  }, [held.draftId]);

  // the svg package has no pathLength: the dash is measured on the pill's own edge
  const edge = size ? perimeter(size.w, size.h) : 0;
  const ring = useAnimatedProps(() => ({ strokeDasharray: [(drawn.value / 100) * edge, edge] }));

  const undo = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await undoHeldSend(client, held.draftId, (draft) => composer.open(client, { kind: "draft", draft }, boot?.accounts ?? []));
      heldSend.done(held.draftId);
      if (result === "tooLate") snack.show(t("compose.undoSendTooLate"));
      else if (result === "kept") snack.show(t("compose.undoSendKept"));
    } catch (error) {
      setBusy(false);
      snack.error(t("snack.undoFailed", { error: error instanceof Error ? error.message : String(error) }));
    }
  };

  // the name in bold, wherever the language puts it
  const words = held.others ? t("mobile.held.sentToMore", { name: "\u0001", count: held.others }) : t("mobile.held.sentTo", { name: "\u0001" });
  const [before, after] = words.split("\u0001");
  const onLayout = (e: LayoutChangeEvent) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height });
  return (
    <View pointerEvents="box-none" style={[styles.place, { bottom: bottom + metrics.tabBar + 12 }]}>
      <View onLayout={onLayout} accessibilityLabel={t("compose.held.label")} style={[styles.pill, { backgroundColor: p.cell, shadowColor: "#000" }]}>
        <Text numberOfLines={1} style={[styles.text, { color: p.ink }]}>
          {before}
          <Text style={styles.name}>{held.to}</Text>
          {after}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t("compose.undoSend")} accessibilityState={{ busy }} hitSlop={6} onPress={undo} style={[styles.undo, { backgroundColor: p.fill }]}>
          <Text style={[styles.undoText, { color: p.accent }]}>{t("common.undo")}</Text>
        </Pressable>
        {size && (
          <Svg pointerEvents="none" style={StyleSheet.absoluteFill} width={size.w} height={size.h}>
            <Path d={stadium(size.w, size.h)} fill="none" stroke={p.hair} strokeWidth={1} />
            <AnimatedPath d={stadium(size.w, size.h)} fill="none" stroke={p.accent} strokeWidth={2} strokeLinecap="round" animatedProps={ring} />
          </Svg>
        )}
      </View>
    </View>
  );
}

/** the pill's edge from the top's middle, clockwise (where the drain starts and ends) */
export function stadium(w: number, h: number): string {
  const r = (h - 2) / 2;
  return `M ${w / 2} 1 H ${w - 1 - r} A ${r} ${r} 0 0 1 ${w - 1 - r} ${h - 1} H ${1 + r} A ${r} ${r} 0 0 1 ${1 + r} 1 Z`;
}

/** that edge's length: two straights and a circle */
export function perimeter(w: number, h: number): number {
  const r = (h - 2) / 2;
  return 2 * (w - 2 - 2 * r) + 2 * Math.PI * r;
}

const styles = StyleSheet.create({
  place: { position: "absolute", left: 16, right: 16, alignItems: "center" },
  pill: { flexDirection: "row", alignItems: "center", gap: 14, height: 48, maxWidth: 360, paddingLeft: 20, paddingRight: 7, borderRadius: 24, shadowOpacity: 0.12, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  text: { flexShrink: 1, fontSize: 15, fontWeight: "500" },
  name: { fontWeight: "600" },
  undo: { height: 34, paddingHorizontal: 14, borderRadius: 17, justifyContent: "center" },
  undoText: { fontSize: 15, fontWeight: "600" },
});
