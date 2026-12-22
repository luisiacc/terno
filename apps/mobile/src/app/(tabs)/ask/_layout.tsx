import { ROOT_FIRST, TabStack } from "../../../ui/stack";

export const unstable_settings = ROOT_FIRST;

/** Ask's stack, its light with the AI's violet in it in Fun mode (plan 530) */
export default function AskStack() {
  return <TabStack glow="ask" />;
}
