import type { AttemptError } from "@terno/client/account-status";
import { t } from "@terno/i18n";
import { Redirect, Stack, useNavigation, useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useClient } from "../../client-context";
import { useMailbox } from "../../lib/mailbox-context";
import { connectAccount, type ConnectMethod } from "../../lib/sign-in";
import { usePalette } from "../../theme";
import { ProviderButton } from "../../ui/provider-button";
import { snack } from "../../ui/snack-store";
import { type } from "../../ui/type";

const METHODS: readonly ConnectMethod[] = ["google", "microsoft"];

/**
 * Settings → Accounts → Add account (plan 379 §6): Welcome's two buttons, on Settings' ground. Connected, back to the
 * list with the snack; closing the sheet says nothing; anything else is said under the buttons.
 */
export default function AddAccount() {
  const p = usePalette();
  const router = useRouter();
  const navigation = useNavigation();
  const client = useClient();
  const { which } = useMailbox();
  const [busy, setBusy] = useState<ConnectMethod | null>(null);
  const [error, setError] = useState<AttemptError | null>(null);
  const connect = async (method: ConnectMethod) => {
    setBusy(method);
    setError(null);
    const result = await connectAccount(client, method);
    setBusy(null);
    if (result.kind === "connected") {
      snack.show(t("account.connected", { email: result.account.email }));
      // the person may have left while the account was being set up: only this page goes back (Astra's plan 379 review)
      if (navigation.isFocused() && router.canGoBack()) router.back();
    } else if (result.kind === "failed") setError(result.error);
  };
  // the sample mail connects nothing: a link here goes to its Settings (Astra's plan 379 review)
  if (which === "demo") return <Redirect href="/settings" />;
  return (
    <>
      <Stack.Screen options={{ title: t("mobile.account.add") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        {METHODS.map((m) => (
          <ProviderButton key={m} method={m} busy={busy === m} disabled={busy !== null} onPress={() => void connect(m)} />
        ))}
        {error && (
          <View accessibilityRole="alert" style={styles.error}>
            <Text style={[type.footnote, styles.center, { color: p.danger }]}>{error.message}</Text>
            {error.detail ? <Text style={[type.footnote, styles.center, { color: p.ink2 }]}>{error.detail}</Text> : null}
          </View>
        )}
        <Text style={[type.footnote, styles.center, { color: p.ink2 }]}>{t("mobile.welcome.private")}</Text>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 40, gap: 12 },
  error: { gap: 2, paddingHorizontal: 12 },
  center: { textAlign: "center" },
});
