import { ROOT_FIRST, TabStack } from "../../../ui/stack";

export const unstable_settings = ROOT_FIRST;

/** The Mail tab's stack: the Inbox at its root (plan 412 §1), what the Mail menu opens pushed over it */
export default function MailStack() {
  return <TabStack />;
}
