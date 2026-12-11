import { Stack } from "expo-router";
import { useReduceMotion } from "../../../ui/reduce-motion";
import { ROOT_FIRST, TabStack } from "../../../ui/stack";

export const unstable_settings = ROOT_FIRST;

/** Mailboxes at the root; the Inbox goes over it as the tab first opens, without the push's motion (Apple Mail's way) */
export default function MailStack() {
  const reduced = useReduceMotion();
  return (
    <TabStack>
      <Stack.Screen name="list" options={({ route }) => ({ animation: reduced || (route.params as { instant?: string } | undefined)?.instant ? "none" : "default" })} />
    </TabStack>
  );
}
