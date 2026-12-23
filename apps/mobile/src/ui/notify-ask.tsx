import { onboardingSample } from "@terno/client/onboarding-sample";
import { t } from "@terno/i18n";
import { useSegments } from "expo-router";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, { Easing, Keyframe } from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { notifyRecord } from "../host/notify-record";
import { useBoot, useChangeSettings } from "../lib/boot";
import { composer } from "../lib/composer";
import { useMailbox } from "../lib/mailbox-context";
import { asksOf, asksOver, fasterOffered, type Ask } from "../lib/notify-ask";
import { useNotifyPermission } from "../lib/notify-permission";
import { useDevicesState } from "../lib/pro";
import { useShown } from "../lib/use-shown";
import { metrics, usePalette } from "../theme";
import { useMenuSheetClose } from "./action-sheet";
import { BrandMark } from "./brand-mark";
import { menuSheet } from "./menu-store";
import { PrimaryButton } from "./primary-button";
import { OfferTextButton } from "./pro-offer";
import { useReduceMotion } from "./reduce-motion";
import { snack } from "./snack-store";
import { type } from "./type";

/** the page is seen first, and whatever was over it (setup, a sign-in) has gone */
export const ASK_AFTER_MS = 900;

const composing = () => composer.current() !== null;
const menuOpen = () => menuSheet.current() !== null;

/**
 * Plan 540 stage 1: asks to notify, once a launch at most and until it's answered, on the menu sheet over What matters or
 * the Inbox (`asksOver`). Turn On brings iOS's prompt and, with Pro, faster checks; Not Now or closing it is an answer
 * too. Yours only: the sample mail never asks. It draws nothing where it stands.
 */
export function NotifyAsk() {
  const { which } = useMailbox();
  const boot = useBoot();
  const save = useChangeSettings();
  const { state } = useDevicesState();
  const { permission, request } = useNotifyPermission();
  const record = useSyncExternalStore(notifyRecord.subscribe, notifyRecord.read);
  const front = useShown();
  const busy = useSyncExternalStore(composer.subscribe, composing);
  const menu = useSyncExternalStore(menuSheet.subscribe, menuOpen);
  const over = asksOver(useSegments());
  const faster = !!boot && fasterOffered({ push: state?.pushEligible === true, on: boot.settings.phoneMailPush, accounts: boot.accounts });
  const asks = which === "mail" && boot ? asksOf({ record, permission, notifications: boot.settings.notifications, faster }) : null;

  const change = async (patch: Parameters<typeof save>[0]) => {
    if (!(await save(patch))) snack.error(t("mobile.settings.saveFailed"));
  };
  const turnOn = async (ask: Ask) => {
    if (ask === "faster") {
      notifyRecord.note({ fasterAnswered: true });
      return change({ phoneMailPush: true });
    }
    const answer = await request();
    // no answer (the module failed): asked again another launch
    if (answer === null || answer === "notDetermined") return;
    const allowed = answer === "granted" || answer === "provisional";
    notifyRecord.note({ answered: true, ...(allowed && faster && { fasterAnswered: true }) });
    if (allowed) await change({ notifications: true, ...(faster && { phoneMailPush: true }) });
  };
  // the sheet outlives a render: it presses what's true then (whether faster checks can run is often known only later)
  const press = useRef(turnOn);
  useEffect(() => {
    press.current = turnOn;
  });

  const asked = useRef(false);
  const ready = asks !== null && front && over && !busy && !menu;
  useEffect(() => {
    if (!ready || asked.current) return;
    const timer = setTimeout(() => {
      asked.current = true;
      let on = false;
      const id = menuSheet.open(
        [],
        undefined,
        <AskSheet
          ask={asks}
          onTurnOn={async () => {
            on = true;
            await press.current(asks).finally(() => id !== null && menuSheet.close(id));
          }}
        />,
        { bare: true, onClosed: () => !on && notifyRecord.note(asks === "notify" ? { answered: true } : { fasterAnswered: true }) },
      );
    }, ASK_AFTER_MS);
    return () => clearTimeout(timer);
  }, [ready, asks]);
  return null;
}

/** the system's text size, from which the words stand alone */
const PICTURE_UNDER = 1.5;

/** The question: a notification on a locked phone, what it's for, Turn On and Not Now */
export function AskSheet({ ask, onTurnOn }: { ask: Ask; onTurnOn: () => Promise<void> }) {
  const p = usePalette();
  const close = useMenuSheetClose();
  const { fontScale } = useWindowDimensions();
  const [busy, setBusy] = useState(false);
  return (
    <View style={styles.sheet}>
      {/* the largest text takes the picture's room, so the buttons stay in sight */}
      {fontScale < PICTURE_UNDER && <LockScreen />}
      <View style={styles.words}>
        <Text accessibilityRole="header" maxFontSizeMultiplier={1.8} lineBreakStrategyIOS="push-out" style={[type.title, styles.center, { color: p.ink }]}>{t("mobile.notify.title")}</Text>
        <Text lineBreakStrategyIOS="push-out" style={[type.body, styles.center, { color: p.ink2 }]}>{t(ask === "notify" ? "mobile.notify.lede" : "mobile.notify.faster.lede")}</Text>
      </View>
      <PrimaryButton
        label={t("mobile.notify.turnOn")}
        busy={busy}
        onPress={() => {
          setBusy(true);
          void onTurnOn();
        }}
      />
      <OfferTextButton label={t("install.offer.notNow")} disabled={busy} onPress={() => close(() => {})} />
    </View>
  );
}

/** the notification lands once the sheet is up */
const LANDS = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: -18 }, { scale: 0.94 }] },
  100: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }], easing: Easing.bezier(0.23, 1, 0.32, 1) },
})
  .duration(300)
  .delay(320);

const SCENE = 196;
const PHONE = { width: 216, top: 24, radius: 38, edge: 5 };

/** The top of a locked phone with a notification from Terno, as iOS draws one: a picture, hidden from screen readers */
function LockScreen() {
  const p = usePalette();
  const reduced = useReduceMotion();
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [mail] = useState(() => onboardingSample().inbox[0]!);
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.scene}>
      <Svg style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id={`${id}s`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={p.brand} stopOpacity={0.2} />
            <Stop offset="1" stopColor={p.brand} stopOpacity={0.07} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id}s)`} />
      </Svg>
      <View style={[styles.phone, { backgroundColor: p.card, boxShadow: `0 10px 30px ${p.brand}33` }]}>
        <Svg width={PHONE.width - PHONE.edge * 2} height={SCENE}>
          <Defs>
            <LinearGradient id={`${id}w`} x1="0" y1="0" x2="0.5" y2="1">
              <Stop offset="0" stopColor={p.brand} />
              <Stop offset="1" stopColor={p.brand} stopOpacity={0.55} />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height={SCENE + PHONE.radius} rx={PHONE.radius - PHONE.edge} fill={`url(#${id}w)`} />
          <Rect x={(PHONE.width - PHONE.edge * 2 - 56) / 2} y={10} width={56} height={16} rx={8} fill="#000000" />
        </Svg>
        <Text allowFontScaling={false} style={styles.clock}>9:41</Text>
      </View>
      <Animated.View entering={reduced ? undefined : LANDS} style={[styles.notice, { backgroundColor: p.cardShadow ? p.card : p.pressed }]}>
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
  sheet: { paddingHorizontal: metrics.gutter, paddingTop: 8, gap: 4 },
  fill: { flex: 1 },
  words: { gap: 8, paddingHorizontal: 12, paddingTop: 20, paddingBottom: 20 },
  center: { textAlign: "center" },
  scene: { height: SCENE, borderRadius: 24, overflow: "hidden", alignItems: "center" },
  phone: { position: "absolute", top: PHONE.top, width: PHONE.width, height: SCENE + PHONE.radius, borderRadius: PHONE.radius, padding: PHONE.edge, alignItems: "center" },
  clock: { position: "absolute", top: 34, fontSize: 46, fontWeight: "600", letterSpacing: -1, color: "#ffffff" },
  notice: { position: "absolute", top: 118, left: 16, right: 16, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 20, paddingVertical: 11, paddingHorizontal: 12, boxShadow: "0 6px 20px #0000002e" },
  line: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  from: { flex: 1, fontWeight: "600" },
});
