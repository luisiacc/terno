import { useIsFocused } from "expo-router";
import { Platform } from "react-native";
import { ROOT_FIRST, TabStack } from "../../../ui/stack";

export const unstable_settings = ROOT_FIRST;

/** The Mail tab's stack: the Inbox at its root (plan 419 §1), what the Mail menu opens pushed over it */
export default function MailStack() {
  // iOS takes the pop animation from the departing page. Back from Ask can pop it during the tab switch.
  const focused = useIsFocused();
  return <TabStack animate={Platform.OS !== "ios" || focused} />;
}
