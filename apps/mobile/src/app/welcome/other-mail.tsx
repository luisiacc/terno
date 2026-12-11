import { Redirect } from "expo-router";
import { useBoot } from "../../lib/boot";
import { useMailbox } from "../../lib/mailbox-context";
import { ImapAccountForm } from "../../ui/imap-account-form";

/**
 * Plan 387 in the onboarding (plan 386 step 4's iCloud and other mail): the IMAP form; connected, the root lands on Mail
 * once the account is there, as the sign-ins do. Only where the phone has IMAP.
 */
export default function OtherMail() {
  const boot = useBoot();
  const { landOnMail } = useMailbox();
  if (boot?.host.capabilities.imap === false) return <Redirect href="/welcome/add-mail" />;
  return <ImapAccountForm again={null} onDone={landOnMail} />;
}
