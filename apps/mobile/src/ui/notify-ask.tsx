import { t } from "@terno/i18n";
import { useSegments } from "expo-router";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { notifyRecord } from "../host/notify-record";
import { useBoot } from "../lib/boot";
import { composer } from "../lib/composer";
import { useMailbox } from "../lib/mailbox-context";
import { asksOf, asksOver, type Ask } from "../lib/notify-ask";
import { useNotifyTurnOn } from "../lib/notify-turn-on";
import { useShown } from "../lib/use-shown";
import { metrics, usePalette } from "../theme";
import { useMenuSheetClose } from "./action-sheet";
import { BUZZ_AT, GROWS, LockScreen, pictureSize } from "./lock-screen";
import { MarkedTitle } from "./marked-title";
import { menuSheet } from "./menu-store";
import { PrimaryButton } from "./primary-button";
import { OfferTextButton } from "./pro-offer";
import { type } from "./type";

/** the page is seen first, and whatever was over it (setup, a sign-in) has gone */
export const ASK_AFTER_MS = 900;

const menuOpen = () => menuSheet.current() !== null;
const composing = () => composer.current() !== null;
/** once a launch, whatever this component goes through (removing the last account brings setup back) */
export const thisLaunch = { asked: false };

/**
 * Plan 540 stage 1: asks to notify, once a launch at most and until it's answered, on the menu sheet over What matters or
 * the Inbox (`asksOver`). Turn On brings iOS's prompt and, with Pro, faster checks; Not Now or closing it is an answer
 * too. Setup's step (`NotifyStep`) asks first: this is for a phone that wasn't asked there. Yours only: the sample mail
 * never asks. It draws nothing where it stands.
 */
export function NotifyAsk() {
  const { which } = useMailbox();
  const boot = useBoot();
  const { permission, faster, turnOn } = useNotifyTurnOn();
  const record = useSyncExternalStore(notifyRecord.subscribe, notifyRecord.read);
  const front = useShown();
  const busy = useSyncExternalStore(composer.subscribe, composing);
  const menu = useSyncExternalStore(menuSheet.subscribe, menuSheet.busy);
  const segments: readonly string[] = useSegments();
  const over = asksOver(segments) ? segments[1]! : null;
  const asks = which === "mail" && boot ? asksOf({ record, permission, notifications: boot.settings.notifications, faster }) : null;

  // the sheet outlives a render: it presses what's true then (whether faster checks can run is often known only later)
  const press = useRef((ask: Ask) => turnOn(ask, faster));
  useEffect(() => {
    press.current = (ask) => turnOn(ask, faster);
  });

  // answered elsewhere, Settings changed, or something else has the screen (a notification opened its mail): the question
  // goes, and that's no answer
  const up = useRef<{ id: number; ask: Ask; over: string; pressed: boolean } | null>(null);
  useEffect(() => {
    const shown = up.current;
    // pressed, its answer is what changes: it stays until that's saved
    if (!shown || ((shown.pressed || asks === shown.ask) && over === shown.over && !busy)) return;
    menuSheet.close(shown.id);
    up.current = null;
  }, [asks, over, busy]);

  const ready = asks !== null && front && over !== null && !busy && !menu;
  useEffect(() => {
    if (!ready || thisLaunch.asked) return;
    const timer = setTimeout(() => {
      thisLaunch.asked = true;
      let on = false;
      const id = menuSheet.open(
        [],
        undefined,
        <AskSheet
          ask={asks}
          onTurnOn={async () => {
            on = true;
            if (up.current) up.current.pressed = true;
            await press.current(asks).finally(() => id !== null && menuSheet.close(id));
          }}
        />,
        { bare: true, onClosed: () => !on && notifyRecord.note(asks === "notify" ? { answered: true } : { fasterAnswered: true }) },
      );
      up.current = id === null ? null : { id, ask: asks, over: over!, pressed: false };
    }, ASK_AFTER_MS);
    return () => clearTimeout(timer);
  }, [ready, asks, over]);
  return null;
}

/** The question: a notification on a locked phone, what it's for, Turn On and Not Now */
export function AskSheet({ ask, onTurnOn }: { ask: Ask; onTurnOn: () => Promise<void> }) {
  const p = usePalette();
  const close = useMenuSheetClose();
  const picture = pictureSize("sheet", useWindowDimensions());
  const [busy, setBusy] = useState(false);
  return (
    <View style={styles.sheet}>
      {picture && <LockScreen size={picture} here={menuOpen} />}
      <View style={styles.words}>
        <MarkedTitle text={t("mobile.notify.title")} mark={t("mobile.notify.title.mark")} after={picture ? BUZZ_AT : 0} grows={GROWS.title} />
        <Text maxFontSizeMultiplier={GROWS.body} lineBreakStrategyIOS="push-out" style={[type.body, styles.center, styles.lede, { color: p.ink2 }]}>{t(ask === "notify" ? "mobile.notify.lede" : "mobile.notify.faster.lede")}</Text>
      </View>
      <PrimaryButton
        grows={GROWS.button}
        label={t(ask === "notify" ? "mobile.notify.turnOn" : "mobile.notify.faster.turnOn")}
        busy={busy}
        onPress={() => {
          setBusy(true);
          void onTurnOn();
        }}
      />
      <OfferTextButton grows={GROWS.button} label={t("install.offer.notNow")} disabled={busy} onPress={() => close(() => {})} />
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { paddingHorizontal: metrics.gutter, paddingTop: 8, gap: 4 },
  words: { gap: 8, paddingTop: 20, paddingBottom: 20 },
  center: { textAlign: "center" },
  lede: { paddingHorizontal: 12 },
});
