import { onboardingSample } from "@terno/client/onboarding-sample";
import { t } from "@terno/i18n";
import { useId, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, { Easing, Keyframe } from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { usePalette } from "../theme";
import { BrandMark } from "./brand-mark";
import { useReduceMotion } from "./reduce-motion";
import { type } from "./type";

/** the notification lands once what it's on has opened */
const LANDS = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: -18 }, { scale: 0.94 }] },
  100: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }], easing: Easing.bezier(0.23, 1, 0.32, 1) },
})
  .duration(300)
  .delay(320);

/** on the pop-up, and on setup's page, which has the room */
const SIZES = {
  sheet: { scene: 196, width: 216, top: 24, radius: 38, island: 56, clockTop: 34, clock: 46, notice: 118 },
  page: { scene: 320, width: 264, top: 40, radius: 46, island: 72, clockTop: 56, clock: 62, notice: 176 },
};
const EDGE = 5;

/**
 * The question's words and buttons grow with the system's text, up to here: past it the title broke in three, the button in
 * two and the picture had no room (the owner). Both screens keep their picture and buttons in sight this way.
 */
export const GROWS = { title: 1.1, body: 1.5, button: 1.4 };

/** how much of the phone there's room for: large text on a small phone has the pop-up's on setup's page, and none on the pop-up */
export function pictureSize(on: keyof typeof SIZES, o: { height: number; fontScale: number }): keyof typeof SIZES | null {
  if (o.height >= 700 || o.fontScale < 1.3) return on;
  return on === "page" ? "sheet" : null;
}

/** Plan 540: the top of a locked phone with a notification from Terno, as iOS draws one: a picture, hidden from screen readers */
export function LockScreen({ size }: { size: keyof typeof SIZES }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [mail] = useState(() => onboardingSample().inbox[0]!);
  const s = SIZES[size];
  const glass = s.width - EDGE * 2;
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.scene, { height: s.scene }]}>
      <Svg style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id={`${id}s`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={p.brand} stopOpacity={0.2} />
            <Stop offset="1" stopColor={p.brand} stopOpacity={0.07} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id}s)`} />
      </Svg>
      <View style={[styles.phone, { top: s.top, width: s.width, height: s.scene + s.radius, borderRadius: s.radius, backgroundColor: p.card, boxShadow: `0 10px 30px ${p.brand}33` }]}>
        <Svg width={glass} height={s.scene}>
          <Defs>
            <LinearGradient id={`${id}w`} x1="0" y1="0" x2="0.5" y2="1">
              <Stop offset="0" stopColor={p.brand} />
              <Stop offset="1" stopColor={p.brand} stopOpacity={0.55} />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height={s.scene + s.radius} rx={s.radius - EDGE} fill={`url(#${id}w)`} />
          <Rect x={(glass - s.island) / 2} y={10} width={s.island} height={16} rx={8} fill="#000000" />
        </Svg>
        <Text allowFontScaling={false} style={[styles.clock, { top: s.clockTop, fontSize: s.clock }]}>9:41</Text>
      </View>
      <Animated.View entering={reduced ? undefined : LANDS} style={[styles.notice, { top: s.notice, backgroundColor: p.cardShadow ? p.card : p.pressed }]}>
        <BrandMark size={36} />
        <View style={styles.fill}>
          <View style={styles.line}>
            <Text allowFontScaling={false} numberOfLines={1} style={[type.subhead, styles.from, { color: p.ink }]}>{mail.fromName}</Text>
            <Text allowFontScaling={false} style={[type.footnote, { color: p.ink2 }]}>{t("mobile.notify.now")}</Text>
          </View>
          <Text allowFontScaling={false} numberOfLines={1} style={[type.subhead, { color: p.ink }]}>{mail.subject}</Text>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scene: { borderRadius: 24, overflow: "hidden", alignItems: "center" },
  phone: { position: "absolute", padding: EDGE, alignItems: "center" },
  clock: { position: "absolute", fontWeight: "600", letterSpacing: -1, color: "#ffffff" },
  notice: { position: "absolute", left: 16, right: 16, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 20, paddingVertical: 11, paddingHorizontal: 12, boxShadow: "0 6px 20px #0000002e" },
  line: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  from: { flex: 1, fontWeight: "600" },
});
