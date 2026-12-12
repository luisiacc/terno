import { AndroidHaptics, impactAsync, ImpactFeedbackStyle, notificationAsync, NotificationFeedbackType, performAndroidHapticsAsync, selectionAsync } from "expo-haptics";
import { AppState, Platform } from "react-native";

/**
 * The phone's haptic vocabulary (plan 399 §5), one name per kind of moment, so the whole app speaks one language: iOS's
 * own generators there, Android's own feedback constants on Android (no vibrator, no permission). One per thing the
 * person did, on the frame the picture shows it, never per frame and never the only sign: a phone without a haptic
 * engine, or with system haptics off, feels nothing, and that's never a failure to show. Nothing fires while the app is
 * in the background, and the same moment twice within a beat is felt once.
 */
type Feel = () => Promise<void>;

const ios = Platform.OS === "ios";
const feel = (apple: Feel, android: AndroidHaptics): Feel => (ios ? apple : () => performAndroidHapticsAsync(android));
const light = () => impactAsync(ImpactFeedbackStyle.Light);

export const haptic = {
  /** a swipe crosses the line where letting go does its act (and again when it comes back) */
  armed: once("armed", feel(light, AndroidHaptics.Gesture_Start)),
  /** an act tapped that changes the mail: Archive, Done, Later, Move; an Undo that brought it back; a send held for Undo; the reel's rows gathering */
  act: once("act", feel(light, AndroidHaptics.Gesture_End)),
  /** Delete tapped, or a destructive act confirmed */
  destructive: once("destructive", feel(() => impactAsync(ImpactFeedbackStyle.Medium), AndroidHaptics.Confirm)),
  /** something shown settles into place: the What matters reel's last row landing (plan 400, Astra's review, 19) */
  landed: once("landed", feel(() => impactAsync(ImpactFeedbackStyle.Medium), AndroidHaptics.Context_Click)),
  /** a long press that opens what's held: a sender's page from the reader */
  held: once("held", feel(light, AndroidHaptics.Long_Press)),
  /** a custom choice changes: a picker's value, an account's color, a recipient taken from the suggestions */
  selection: once("selection", feel(selectionAsync, AndroidHaptics.Segment_Tick)),
  /** it worked, confirmed: an account connected, Pro bought or restored, a message sent at once */
  success: once("success", feel(() => notificationAsync(NotificationFeedbackType.Success), AndroidHaptics.Confirm)),
  /** the person's request can't go as it is: a send with no recipient */
  warning: once("warning", feel(() => notificationAsync(NotificationFeedbackType.Warning), AndroidHaptics.Reject)),
  /** an act the person asked for failed (the snack says why) */
  error: once("error", feel(() => notificationAsync(NotificationFeedbackType.Error), AndroidHaptics.Reject)),
};

/** a moment felt again sooner than this is the same moment (a double-fired callback, two lists hearing one act) */
const BEAT = 60;
const last = new Map<string, number>();

function once(name: string, run: Feel): () => void {
  return () => {
    if (AppState.currentState !== "active") return;
    const now = Date.now();
    if (now - (last.get(name) ?? -Infinity) < BEAT) return;
    last.set(name, now);
    run().catch(() => {});
  };
}

/** Plan 386: the onboarding's success (an account connected, Pro bought) */
export const successHaptic = haptic.success;
