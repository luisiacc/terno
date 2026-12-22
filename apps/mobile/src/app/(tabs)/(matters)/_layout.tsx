import { ROOT_FIRST, TabStack } from "../../../ui/stack";

export const unstable_settings = ROOT_FIRST;

/** What matters' stack: its root draws its own field, which warms with what's late (plan 530) */
export default function MattersStack() {
  return <TabStack ownRoot />;
}
