import { Redirect, type Href } from "expo-router";
import { useBoot } from "../../lib/boot";
import { useMailbox } from "../../lib/mailbox-context";
import { ImapAccountForm } from "../../ui/imap-account-form";
import { useOnboardingFlow } from "../../ui/onboarding-flow";

/**
 * Plan 387 in the onboarding (plan 386 step 4's iCloud and other mail): the IMAP form; connected, the root lands on Mail
 * once the account is there, as the sign-ins do (in Show Setup Again's preview, the preview closes). Only where the phone
 * has IMAP.
 */
export default function OtherMail() {
  const boot = useBoot();
  const { landOnMail, which } = useMailbox();
  const flow = useOnboardingFlow();
  // the preview over the sample mail connects nothing (Astra's code review of plan 400, 1)
  if (boot?.host.capabilities.imap === false || (flow.way.preview && which === "demo")) return <Redirect href={flow.way.route("add-mail") as Href} />;
  return <ImapAccountForm again={null} onDone={flow.close ?? landOnMail} />;
}
