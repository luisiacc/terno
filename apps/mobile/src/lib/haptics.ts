import { AndroidHaptics, impactAsync, ImpactFeedbackStyle, notificationAsync, NotificationFeedbackType, performAndroidHapticsAsync, selectionAsync } from "expo-haptics";
import { AppState, Platform } from "react-native";
import { feedbackNative, type HapticKind } from "../../modules/terno-feedback";
import { feedbackRecord } from "../host/feedback-record";

/**
 * The phone's haptic vocabulary (plan 399 §5), one name per kind of moment, so the whole app speaks one language: iOS's
 * own generators there, Android's own feedback constants on Android (no vibrator, no permission). One per thing the
 * person did, on the frame the picture shows it, never per frame and never the only sign: a phone without a haptic
 * engine, or with system haptics off, feels nothing, and that's never a failure to show. Nothing fires while the app is
 * in the background, and the same moment twice within a beat is felt once. Plan 437: nothing at all with Settings → Sounds
 * & Haptics' Haptics off. On iOS through the `terno-feedback` module's generators, made once and readied ahead
 * (`readyHaptic`); expo-haptics where it isn't built (plan 437 §11).
 */
type Feel = () => Promise<void>;

const ios = Platform.OS === "ios";
/** expo-haptics' way to each kind, where the module isn't built */
const EXPO: Record<HapticKind, Feel> = {
  soft: () => impactAsync(ImpactFeedbackStyle.Soft),
  light: () => impactAsync(ImpactFeedbackStyle.Light),
  medium: () => impactAsync(ImpactFeedbackStyle.Medium),
  rigid: () => impactAsync(ImpactFeedbackStyle.Rigid),
  heavy: () => impactAsync(ImpactFeedbackStyle.Heavy),
  selection: selectionAsync,
  success: () => notificationAsync(NotificationFeedbackType.Success),
  warning: () => notificationAsync(NotificationFeedbackType.Warning),
  error: () => notificationAsync(NotificationFeedbackType.Error),
};
const apple = (kind: HapticKind): Feel => {
  const native = feedbackNative;
  return native ? () => native.impact(kind) : EXPO[kind];
};
/** each moment's iOS kind, for `readyHaptic` too */
const kinds = new Map<string, HapticKind>();
const feel = (name: string, kind: HapticKind, android: AndroidHaptics): (() => void) => {
  kinds.set(name, kind);
  return once(name, ios ? apple(kind) : () => performAndroidHapticsAsync(android));
};

export const haptic = {
  /** a swipe crosses the line where letting go does its act (and again when it comes back) */
  armed: feel("armed", "light", AndroidHaptics.Gesture_Start),
  /** an act tapped that changes the mail: Archive, Done, Later, Move; an Undo that brought it back; a send held for Undo; the reel's rows gathering */
  act: feel("act", "light", AndroidHaptics.Gesture_End),
  /** Delete tapped, or a destructive act confirmed */
  destructive: feel("destructive", "medium", AndroidHaptics.Confirm),
  /** something shown settles into place: the What matters reel's last row landing (plan 400, Astra's review, 19) */
  landed: feel("landed", "medium", AndroidHaptics.Context_Click),
  /** a long press that opens what's held: a sender's page from the reader */
  held: feel("held", "light", AndroidHaptics.Long_Press),
  /** something copied to the clipboard: a sender's address (plan 436) */
  copied: feel("copied", "selection", AndroidHaptics.Context_Click),
  /** a custom choice changes: a picker's value, an account's color, a recipient taken from the suggestions */
  selection: feel("selection", "selection", AndroidHaptics.Segment_Tick),
  /** it worked, confirmed: an account connected, Pro bought or restored, a message sent at once */
  success: feel("success", "success", AndroidHaptics.Confirm),
  /** the person's request can't go as it is: a send with no recipient */
  warning: feel("warning", "warning", AndroidHaptics.Reject),
  /** an act the person asked for failed (the snack says why) */
  error: feel("error", "error", AndroidHaptics.Reject),
  // plan 437 §3; on Android, constants every version has (the phone runs from API 24: Astra's plan review, 8)
  /** a finger lands on an Inbox pill: the squish of a bubble */
  press: feel("press", "soft", AndroidHaptics.Virtual_Key),
  /** it lets go and does its thing (a pill chosen, a Mail menu row taken): the pop */
  pop: feel("pop", "light", AndroidHaptics.Keyboard_Tap),
  /** a conversation opened, from wherever */
  open: feel("open", "light", AndroidHaptics.Context_Click),
  /** the screen in front left by Back */
  back: feel("back", "soft", AndroidHaptics.Clock_Tick),
  /** a tab chosen in the tab bar: What matters, Mail, Ask (plan 437 §13) */
  tab: feel("tab", "light", AndroidHaptics.Virtual_Key),
};

/**
 * Plan 437 §11: the engine readied for a moment about to come, as Apple advises when an interaction begins (a finger on
 * an Inbox pill readies its pop; the stack starting to take the screen in front away readies the back), so it lands
 * without waiting for the engine to wake. iOS with the module only; an unused readying lapses by itself.
 */
export function readyHaptic(name: keyof typeof haptic): void {
  const kind = kinds.get(name);
  if (!feedbackNative || !kind || AppState.currentState !== "active" || !feedbackRecord.get().haptics) return;
  feedbackNative.prepare(kind).catch(() => {});
}

/**
 * Plan 437 §12: the iOS kind of a moment the module will feel at its own moment (going back, as the pop starts), if it
 * may be felt now: the module there, the app in front, Haptics on. Null otherwise (JS then feels it itself, if at all).
 */
export function nativeHaptic(name: keyof typeof haptic): HapticKind | null {
  const kind = kinds.get(name);
  if (!feedbackNative || !kind || AppState.currentState !== "active" || !feedbackRecord.get().haptics) return null;
  return kind;
}

/** a moment felt again sooner than this is the same moment (a double-fired callback, two lists hearing one act) */
const BEAT = 60;
const last = new Map<string, number>();

function once(name: string, run: Feel): () => void {
  return () => {
    if (AppState.currentState !== "active" || !feedbackRecord.get().haptics) return;
    const now = Date.now();
    if (now - (last.get(name) ?? -Infinity) < BEAT) return;
    last.set(name, now);
    run().catch(() => {});
  };
}

/** Plan 386: the onboarding's success (an account connected, Pro bought) */
export const successHaptic = haptic.success;
