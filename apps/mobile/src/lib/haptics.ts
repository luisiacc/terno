import { notificationAsync, NotificationFeedbackType } from "expo-haptics";

/**
 * Plan 386: the onboarding's one haptic, a success notification when an account connects (and, with plan 386 §3, when Pro
 * is bought). A phone without a haptic engine, or with system haptics off, feels nothing; never a failure to show.
 */
export function successHaptic(): void {
  notificationAsync(NotificationFeedbackType.Success).catch(() => {});
}
