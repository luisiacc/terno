import { useFocusEffect, useRoute } from "expo-router";
import { useCallback, useEffect, useRef, type ReactElement, type ReactNode } from "react";
import { BackHandler } from "react-native";
import { feedbackNative } from "../../modules/terno-feedback";
import { UI_VOLUME, uiSounds } from "../host/ui-sounds";
import { isBack } from "./feedback";
import { haptic, nativeHaptic } from "./haptics";

/** the screens showing a conversation, for real (never a preview), by route key: leaving one by Back sounds */
const conversations = new Set<string>();

/** what the module took on of a going back: its haptic, its sound */
interface Took {
  haptic: boolean;
  sound: boolean;
}
/**
 * Plan 437 §12: the screens whose going back the module was asked for as the pop started, by route key: what it took on
 * (felt and heard then, or as a swipe is let go), or null when it left it all for when the screen has gone (`none`)
 */
const startedBack = new Map<string, Promise<Took | null>>();

/** a `GO_BACK` is the person's only just after they asked for it: the next one within this long */
const BY_HAND_FOR = 600;
/** the screen the person asked to leave, while it counts */
let byHand: { key: string; timer: ReturnType<typeof setTimeout> } | null = null;

/**
 * Plan 437 §7: the person asked to leave screen `key` (Android's Back key, or an in-app Back control, which call
 * `router.back()`): the `GO_BACK` that takes that screen is theirs. Without it, `router.back()` is the app leaving on its
 * own (after an act, a choice, a purchase), which is never felt: that moment already was. Another screen's going, even
 * just after, isn't (Codex's review of §11, 9).
 */
export function backByHand(key: string): void {
  if (byHand) clearTimeout(byHand.timer);
  byHand = { key, timer: setTimeout(() => void (byHand = null), BY_HAND_FOR) };
}

/** `backByHand` for the screen calling it */
export function useBackByHand(): () => void {
  const { key } = useRoute();
  return useCallback(() => backByHand(key), [key]);
}

function takeByHand(key: string): boolean {
  if (byHand?.key !== key) return false;
  clearTimeout(byHand.timer);
  byHand = null;
  return true;
}

interface Events {
  addListener(type: "focus" | "blur", listener: () => void): () => void;
  addListener(type: "removed", listener: (e: { data?: { action: { type: string; source?: unknown } } }) => void): () => void;
  addListener(type: "transitionStart", listener: (e: { data?: { closing?: boolean } }) => void): () => void;
  addListener(type: "gestureCancel", listener: () => void): () => void;
  isFocused(): boolean;
}

/**
 * Plan 437 §7: every stack's screens (each tab's and Settings'), as its `screenLayout`: the screen in front, left by
 * the person going back, is felt, and a conversation also heard. The router says a screen has gone (`removed`) once it
 * has unmounted, with the action that took it, so each screen listens through its own navigation and keeps the listener
 * to the end of the task (the router's own advice; a navigator's `screenListeners` never hear it: the route is no longer
 * in its state). While in front it hears Android's Back key first (a handler added after the router's runs before it).
 * The stack starting to take it away while it's still the focused one (the native back button's tap, the edge swipe's
 * start, a tab switch; a push or a JS back has already moved the focus) asks the module to feel and hear the back as
 * the pop starts (`backStarting`, plan 437 §12).
 */
export function ScreenFeedback({ navigation, route, children }: { navigation: unknown; route: { key: string }; children: ReactNode }): ReactElement {
  const events = navigation as Events;
  const key = route.key;
  useEffect(() => {
    uiSounds.warm();
    let focused = false;
    let backKey: { remove(): void } | null = null;
    const front = (on: boolean) => {
      focused = on;
      backKey?.remove();
      backKey = on ? BackHandler.addEventListener("hardwareBackPress", () => (backByHand(key), false)) : null;
    };
    front(events.isFocused());
    const offs = [
      events.addListener("focus", () => front(true)),
      events.addListener("blur", () => front(false)),
      events.addListener("removed", (e) => screenLeft(key, e.data?.action, focused)),
      events.addListener("transitionStart", (e) => e.data?.closing && events.isFocused() && backStarting(key)),
      // a swipe let go and sprung back: the module felt nothing, and the screen's next going is its own
      events.addListener("gestureCancel", () => startedBack.delete(key)),
    ];
    return () =>
      queueMicrotask(() => {
        offs.forEach((off) => off());
        backKey?.remove();
        startedBack.delete(key);
      });
  }, [events, key]);
  return children as ReactElement;
}

/** `ScreenFeedback` as a navigator's `screenLayout` */
export const feltLayout = ({ navigation, route, children }: { navigation: unknown; route: { key: string }; children: ReactNode }) => (
  <ScreenFeedback navigation={navigation} route={route}>
    {children}
  </ScreenFeedback>
);

/**
 * A screen gone, by `action`: felt if it was in front and the person went back (several gone at once, only the one in
 * front counts), heard if it was a conversation. Nothing for the app leaving on its own (`isBack`).
 */
export function screenLeft(key: string, action: { type: string; source?: unknown } | undefined, focused: boolean): void {
  const conversation = conversations.delete(key);
  const started = startedBack.get(key);
  startedBack.delete(key);
  if (!focused || !isBack(action, key, action?.type === "GO_BACK" && takeByHand(key))) return;
  // what the module didn't take on, if it may be now: a conversation that loaded during the swipe sounds (Codex's code
  // review of §12, 5); the module's answer is long in (the pop's animation is between), but waited for all the same
  const felt = (took: Took | null) => {
    if (!took?.haptic) haptic.back();
    if (conversation && !took?.sound) uiSounds.back();
  };
  if (started) void started.then(felt);
  else felt(null);
}

/**
 * Plan 437 §12: the stack has started taking the focused screen `key` away natively (the back button, an edge swipe, a
 * tab tapped again; a tab switch too, which the module tells apart). On iOS the module looks at UIKit's own transition:
 * a pop under way is felt (and a conversation heard) now, a swipe as it's let go and goes on, never one that springs
 * back; otherwise (`none`) it's left for when the screen has gone, as without the module. Whether it counts at all is
 * still `isBack`'s: the native pop the router then hears names this screen, so it does.
 */
function backStarting(key: string): void {
  const native = feedbackNative;
  if (!native) return;
  const feel = nativeHaptic("back");
  const sound = conversations.has(key) ? uiSounds.nativeBack() : null;
  if (!feel && !sound) return;
  const took = { haptic: !!feel, sound: !!sound };
  let asked: Promise<Took | null>;
  try {
    asked = native.back(sound, UI_VOLUME, feel).then(
      (how) => (how === "none" ? null : took),
      () => null,
    );
  } catch {
    return;
  }
  startedBack.set(key, asked);
}

/** an opening felt later than this after the screen came in is no longer with the tap: none (Codex's review of §11, 10) */
export const OPEN_LATE = 450;

/**
 * Plan 437 §6: a conversation opened, felt and heard once, the first time it's in front for real (`shown`: loaded, never
 * a long press's preview, a link to one that isn't there, or one outside the space; not again on coming back to it from
 * a page pushed over it), whichever list or link opened it. §11: with the push, or not at all: a conversation that took
 * longer than `OPEN_LATE` to load after the screen came in opens quietly (its Back still sounds).
 */
export function useConversationFeedback(shown: boolean): void {
  const { key } = useRoute();
  const opened = useRef(false);
  const cameIn = useRef<number | null>(null);
  useFocusEffect(
    useCallback(() => {
      cameIn.current ??= Date.now();
      if (!shown || opened.current) return;
      opened.current = true;
      conversations.add(key);
      if (Date.now() - cameIn.current > OPEN_LATE) return;
      haptic.open();
      uiSounds.open();
    }, [shown, key]),
  );
  // unmounted without being removed (the mailbox switched): forgotten, after any `removed` this task brings
  useEffect(() => () => queueMicrotask(() => conversations.delete(key)), [key]);
}
