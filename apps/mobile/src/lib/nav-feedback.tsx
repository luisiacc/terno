import { useFocusEffect, useRoute } from "expo-router";
import { useCallback, useEffect, useRef, type ReactElement, type ReactNode } from "react";
import { BackHandler } from "react-native";
import { uiSounds } from "../host/ui-sounds";
import { isBack } from "./feedback";
import { haptic } from "./haptics";

/** the screens showing a conversation, for real (never a preview), by route key: leaving one by Back sounds */
const conversations = new Set<string>();

/** a `GO_BACK` is the person's only just after they asked for it: the next one within this long */
const BY_HAND_FOR = 600;
let byHand: ReturnType<typeof setTimeout> | null = null;

/**
 * Plan 437 §7: the person asked to go back (Android's Back key, or an in-app Back control, which call `router.back()`):
 * the `GO_BACK` that follows is theirs. Without it, `router.back()` is the app leaving on its own (after an act, a
 * choice, a purchase), which is never felt: that moment already was.
 */
export function backByHand(): void {
  if (byHand) clearTimeout(byHand);
  byHand = setTimeout(() => void (byHand = null), BY_HAND_FOR);
}

function takeByHand(): boolean {
  if (!byHand) return false;
  clearTimeout(byHand);
  byHand = null;
  return true;
}

interface Events {
  addListener(type: "focus" | "blur", listener: () => void): () => void;
  addListener(type: "removed", listener: (e: { data?: { action: { type: string; source?: unknown } } }) => void): () => void;
  isFocused(): boolean;
}

/**
 * Plan 437 §7: every stack's screens (each tab's and Settings'), as its `screenLayout`: the screen in front, left by
 * the person going back, is felt, and a conversation also heard. The router says a screen has gone (`removed`) once it
 * has unmounted, with the action that took it, so each screen listens through its own navigation and keeps the listener
 * to the end of the task (the router's own advice; a navigator's `screenListeners` never hear it: the route is no longer
 * in its state). While in front it hears Android's Back key first (a handler added after the router's runs before it).
 */
export function ScreenFeedback({ navigation, route, children }: { navigation: unknown; route: { key: string }; children: ReactNode }): ReactElement {
  const events = navigation as Events;
  const key = route.key;
  useEffect(() => {
    let focused = false;
    let backKey: { remove(): void } | null = null;
    const front = (on: boolean) => {
      focused = on;
      backKey?.remove();
      backKey = on ? BackHandler.addEventListener("hardwareBackPress", () => (backByHand(), false)) : null;
    };
    front(events.isFocused());
    const offs = [
      events.addListener("focus", () => front(true)),
      events.addListener("blur", () => front(false)),
      events.addListener("removed", (e) => screenLeft(key, e.data?.action, focused)),
    ];
    return () =>
      queueMicrotask(() => {
        offs.forEach((off) => off());
        backKey?.remove();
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
  if (!focused || !isBack(action, action?.type === "GO_BACK" && takeByHand())) return;
  haptic.back();
  if (conversation) uiSounds.back();
}

/**
 * Plan 437 §6: a conversation opened, felt and heard once, the first time it's in front for real (`shown`: loaded, never
 * a long press's preview, a link to one that isn't there, or one outside the space; not again on coming back to it from
 * a page pushed over it), whichever list or link opened it.
 */
export function useConversationFeedback(shown: boolean): void {
  const { key } = useRoute();
  const opened = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!shown || opened.current) return;
      opened.current = true;
      conversations.add(key);
      haptic.open();
      uiSounds.open();
    }, [shown, key]),
  );
  // unmounted without being removed (the mailbox switched): forgotten, after any `removed` this task brings
  useEffect(() => () => queueMicrotask(() => conversations.delete(key)), [key]);
}
