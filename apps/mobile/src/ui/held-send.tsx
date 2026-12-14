import { t } from "@terno/i18n";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedProps, useSharedValue, withTiming } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { useClient } from "../client-context";
import { useBoot } from "../lib/boot";
import { composer } from "../lib/composer";
import { heldSend, undoHeldSend, type HeldSend } from "../lib/held-send";
import { failureText, noticeQueue, watchScheduledFailures, watchSendOps, type Notice } from "../lib/scheduled-failures";
import { sendLaterRecord } from "../host/send-later-record";
import { usePalette } from "../theme";
import { snack } from "./snack-store";
import { ripple } from "./kit";
import { rise, sink, useOverlayFoot, useStackLift } from "./overlay";
import { useReduceMotion } from "./reduce-motion";

const AnimatedPath = Animated.createAnimatedComponent(Path);

/**
 * Plan 397 §4 (design 10): a message held for its Undo window, as a pill over the tab bar: who it went to and Undo, its
 * border draining over the window (owner: countdown = pill border). Undo takes it back and reopens its draft. Said once
 * to VoiceOver, with how long there is. With reduced motion the border stays whole. It stands on the overlays' stack, over
 * a snack shown meanwhile by that snack's measured height, so Undo stays in reach for the whole window (review, 13; plan
 * 400, Astra's UI review 17); its place stays while it goes, so its way out plays.
 */
export function HeldSendPill() {
  const held = useSyncExternalStore(heldSend.subscribe, heldSend.current);
  const client = useClient();
  const boot = useBoot();
  const accounts = boot?.accounts;
  // the accounts as they are when Open draft is pressed: a new list never restarts the watchers (Codex review 9)
  const accountsNow = useRef(accounts);
  useEffect(() => {
    accountsNow.current = accounts;
  }, [accounts]);
  // one that couldn't go is back in Drafts: said, with Open draft (Astra's step 4 review, 8); a reply that came first
  // stopped it, which isn't a failure; a queued send that then failed, may not have gone, or waits for a sign-in (plan
  // 449, Codex 9). One at a time, in front, each until it was seen (Codex review 3, 8)
  useEffect(() => {
    const say = noticeQueue(presentNotice);
    const offFailures = watchScheduledFailures(client, (f) => {
      heldSend.done(f.draftId);
      const { text, error } = failureText(f);
      const run = async () => {
        const draft = (await client.call("drafts.list", {})).find((d) => d.id === f.draftId);
        if (draft) await composer.open(client, { kind: "draft", draft }, accountsNow.current ?? []);
      };
      return say({ text, error, action: { label: t("sendLater.openDraft"), run } });
    });
    const offOps = watchSendOps(client, (text, error) => say({ text, error }), sendLaterRecord.opsSaid);
    return () => {
      offFailures();
      offOps();
    };
  }, [client]);
  const foot = useOverlayFoot();
  const lift = useStackLift("held");
  const reduced = useReduceMotion();
  return (
    <Animated.View pointerEvents="box-none" style={[styles.place, { bottom: foot }, lift]}>
      {held && (
        <Animated.View key={held.draftId} entering={reduced ? undefined : rise} exiting={reduced ? undefined : sink}>
          <Pill held={held} />
        </Animated.View>
      )}
    </Animated.View>
  );
}

function Pill({ held }: { held: HeldSend }) {
  const p = usePalette();
  const client = useClient();
  const boot = useBoot();
  const reduced = useReduceMotion();
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const drawn = useSharedValue(100);

  // the deadline and its announcement are the send's: once, whatever the motion setting does meanwhile
  useEffect(() => {
    const left = Math.max(0, held.goesAt - Date.now());
    const timer = setTimeout(() => heldSend.done(held.draftId), left);
    AccessibilityInfo.announceForAccessibility(t("compose.held.status", { count: Math.max(1, Math.round(left / 1000)) }));
    return () => clearTimeout(timer);
  }, [held.draftId, held.goesAt]);
  // the border drains from what's left now; Reduce Motion turned on mid-way shows it whole, and off again resumes (plan 399, Astra's code review, 7)
  useEffect(() => {
    cancelAnimation(drawn);
    if (reduced) {
      drawn.value = 100;
      return;
    }
    const left = Math.max(0, held.goesAt - Date.now());
    drawn.value = (left / held.windowMs) * 100;
    drawn.value = withTiming(0, { duration: left, easing: Easing.linear });
  }, [reduced, held.goesAt, held.windowMs, drawn]);

  // the svg package has no pathLength: the dash is measured on the pill's own edge
  const edge = size ? perimeter(size.w, size.h) : 0;
  const ring = useAnimatedProps(() => ({ strokeDasharray: [(drawn.value / 100) * edge, edge] }));

  const undo = async () => {
    if (busy) return;
    setBusy(true);
    // the draft comes back in the composer only if the user hasn't started on something else meanwhile (Astra's step 4 review, 12)
    const before = composer.generation();
    try {
      const result = await undoHeldSend(client, held.draftId, (draft) => {
        if (composer.generation() !== before) return false;
        void composer.open(client, { kind: "draft", draft }, boot?.accounts ?? []);
        return true;
      });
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
    <View onLayout={onLayout} accessibilityLabel={t("compose.held.label")} style={[styles.pill, { backgroundColor: p.cell, shadowColor: "#000" }]}>
      <Text numberOfLines={1} style={[styles.text, { color: p.ink }]}>
        {before}
        <Text style={styles.name}>{held.to}</Text>
        {after}
      </Text>
      <Pressable {...ripple(p)} accessibilityRole="button" accessibilityLabel={t("compose.undoSend")} accessibilityState={{ busy }} hitSlop={6} onPress={undo} style={[styles.undo, { backgroundColor: p.fill }]}>
        <Text style={[styles.undoText, { color: p.accent }]}>{t("common.undo")}</Text>
      </Pressable>
      {size && (
        <Svg pointerEvents="none" style={StyleSheet.absoluteFill} width={size.w} height={size.h}>
          <Path d={stadium(size.w, size.h)} fill="none" stroke={p.hair} strokeWidth={1} />
          <AnimatedPath d={stadium(size.w, size.h)} fill="none" stroke={p.accent} strokeWidth={2} strokeLinecap="round" animatedProps={ring} />
        </Svg>
      )}
    </View>
  );
}

/**
 * A notice on the snack (a send's; plan 448: a reminder Ask set, with its Undo): in front only, the app active and no
 * composer over the snack (Codex's code review of plan 448, 9), after whatever snack is up (never over an Undo), and seen
 * only if its time ran out or it was acted on with it in front the whole while (Codex review 8)
 */
export async function presentNotice(n: Notice): Promise<"seen" | "replaced"> {
  const inFront = () => AppState.currentState === "active" && !composer.current();
  while (!inFront())
    await new Promise<void>((resolve) => {
      const check = () => {
        if (!inFront()) return;
        app.remove();
        offComposer();
        resolve();
      };
      const app = AppState.addEventListener("change", check);
      const offComposer = composer.subscribe(check);
    });
  for (let up = snack.current(); up; up = snack.current()) await snack.gone(up.id);
  let left = false;
  const sub = AppState.addEventListener("change", (state) => void (state !== "active" && (left = true)));
  const offComposer = composer.subscribe(() => void (composer.current() && (left = true)));
  const id = n.undo ? snack.show(n.text, n.undo) : n.action ? (n.error ? snack.errorWith(n.text, n.action.label, n.action.run) : snack.showWith(n.text, n.action.label, n.action.run)) : n.error ? snack.error(n.text) : snack.show(n.text);
  const how = await snack.gone(id);
  sub.remove();
  offComposer();
  return how === "dismissed" && !left ? "seen" : "replaced";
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
