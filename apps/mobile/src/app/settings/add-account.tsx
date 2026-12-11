import { t } from "@terno/i18n";
import { Redirect, Stack, useNavigation, useRouter, type Href } from "expo-router";
import { ScrollView, StyleSheet, Text } from "react-native";
import { useMailbox } from "../../lib/mailbox-context";
import { usePalette } from "../../theme";
import { ConnectChoices } from "../../ui/connect-choices";
import { type } from "../../ui/type";

/**
 * Settings → Add account (plan 379 §6, plan 386): the onboarding's choices (`ConnectChoices`) on Settings' ground, under
 * "Choose where your email is." Connected, back to whoever opened it (Settings or Accounts) with the snack; closing the
 * sheet says nothing; anything else is said under the buttons.
 */
export default function AddAccount() {
  const p = usePalette();
  const router = useRouter();
  const navigation = useNavigation();
  const { which } = useMailbox();
  // the person may have left while the account was being set up: only this page goes back (Astra's plan 379 review)
  const back = () => {
    if (navigation.isFocused() && router.canGoBack()) router.back();
  };
  // the sample mail connects nothing: a link here goes to its Settings (Astra's plan 379 review)
  if (which === "demo") return <Redirect href="/settings" />;
  return (
    <>
      <Stack.Screen options={{ title: t("mobile.account.add") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        <Text style={[type.body, styles.lede, { color: p.ink2 }]}>{t("mobile.connect.lede")}</Text>
        <ConnectChoices onConnected={back} onOther={() => router.push("/settings/add-account-imap" as Href)} />
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 40, gap: 20 },
  lede: { textAlign: "center" },
});
