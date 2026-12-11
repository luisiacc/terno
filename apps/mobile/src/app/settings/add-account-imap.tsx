import { t } from "@terno/i18n";
import { Redirect, Stack, useLocalSearchParams } from "expo-router";
import { Platform } from "react-native";
import { useBoot } from "../../lib/boot";
import { useMailbox } from "../../lib/mailbox-context";
import { otherMailTitle } from "../../lib/onboarding";
import { ImapAccountForm } from "../../ui/imap-account-form";
import { Loading } from "../../ui/kit";

/**
 * Settings → Add Account → iCloud and other mail (plan 387), and an IMAP account's Sign In Again (`account`: its id).
 * Only where the phone has IMAP (`capabilities.imap`); the sample mail connects nothing.
 */
export default function AddAccountImap() {
  const boot = useBoot();
  const { which } = useMailbox();
  const { account } = useLocalSearchParams<{ account?: string }>();
  const again = account === undefined ? null : (boot?.accounts.find((a) => String(a.id) === account) ?? null);
  const gone = account !== undefined && boot !== null && again === null;
  if (which === "demo" || boot?.host.capabilities.imap === false || gone) return <Redirect href="/settings" />;
  // signing in again: the account first, never the new account's form meanwhile
  if (account !== undefined && !again) return <Loading label={t("account.signInAgain")} />;
  return (
    <>
      <Stack.Screen options={{ title: again ? t("account.signInAgain") : t(otherMailTitle(Platform.OS)) }} />
      <ImapAccountForm key={account ?? "new"} again={again} />
    </>
  );
}
