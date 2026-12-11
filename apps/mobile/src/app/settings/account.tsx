import { accountStatus, accountTroubled, needsSignIn, serviceLabel } from "@terno/client/account-status";
import { signInMethod } from "@terno/core";
import { t } from "@terno/i18n";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, Linking, ScrollView, StyleSheet, View } from "react-native";
import { useClient } from "../../client-context";
import { useBoot } from "../../lib/boot";
import { useMailbox } from "../../lib/mailbox-context";
import { connectAccount, GOOGLE_PERMISSIONS, removeAccount } from "../../lib/sign-in";
import { markOf, usePalette } from "../../theme";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";
import { snack } from "../../ui/snack-store";

/**
 * Settings → Accounts → an account (plan 379 §6): its diamond, address, service and how it's doing; Sign In Again when
 * it needs it (the system's sheet, as Welcome); Remove Account after the system's confirm. One act at a time; an account
 * that goes while shown takes the page back with it, and the last one's removal brings Welcome (Neon 11).
 */
export default function AccountPage() {
  const p = usePalette();
  const router = useRouter();
  const client = useClient();
  const boot = useBoot();
  const { which } = useMailbox();
  const { id } = useLocalSearchParams<{ id: string }>();
  const account = boot?.accounts.find((a) => String(a.id) === id) ?? null;
  const [busy, setBusy] = useState<"signIn" | "remove" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // gone (removed here or elsewhere): back to the list, or out of Settings when it was the last
  const gone = boot !== null && account === null;
  const last = boot?.accounts.length === 0;
  useEffect(() => {
    if (!gone) return;
    if (last) router.dismissAll();
    else if (router.canGoBack()) router.back();
  }, [gone, last, router]);

  if (!boot || !account) return <Loading label={t("settings.tab.accounts")} />;
  const sample = which === "demo";
  const method = signInMethod(account.kind);

  const signIn = async () => {
    if (method === "password") return;
    setBusy("signIn");
    setProblem(null);
    const result = await connectAccount(client, method, account.id);
    setBusy(null);
    if (result.kind === "connected") snack.show(t("account.reconnected", { email: account.email }));
    else if (result.kind === "failed") setProblem(result.error.message);
  };

  const remove = async () => {
    setBusy("remove");
    const result = await removeAccount(client, account.id);
    if (result.kind === "failed") {
      setBusy(null);
      return snack.error(t("mobile.account.removeFailed", { email: account.email, error: result.error.message }));
    }
    // the system's alert, as it outlives this page and the last account's Welcome alike
    if (result.googleFailed)
      Alert.alert(t("account.removed"), t("account.removed.googleFailedHint"), [
        { text: t("mobile.ok"), style: "cancel" },
        { text: t("account.removed.googleOpen"), onPress: () => void Linking.openURL(GOOGLE_PERMISSIONS) },
      ]);
    else snack.show(t("account.removed"));
  };

  const confirmRemove = () =>
    Alert.alert(t("account.remove.title", { email: account.email }), t(account.kind === "gmail" ? "mobile.account.removeBodyGoogle" : "mobile.account.removeBody"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("account.remove.confirm"), style: "destructive", onPress: () => void remove() },
    ]);

  return (
    <>
      <Stack.Screen options={{ title: account.displayName || account.email }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        <Section>
          <Row
            first
            lead={<View style={[styles.diamond, { backgroundColor: markOf(p, account.color) }]} />}
            label={account.email}
            lines={[{ text: serviceLabel(account.kind) }, { text: problem ?? accountStatus(account, Date.now()), danger: problem !== null || accountTroubled(account) }]}
          />
        </Section>
        {sample ? (
          <Section note={t("mobile.account.sample")} />
        ) : (
          <>
            {needsSignIn(account) && method !== "password" && (
              <Section>
                <Row first label={t("account.signInAgain")} value={busy === "signIn" ? "…" : undefined} accessory={{ kind: "next" }} onPress={busy ? undefined : () => void signIn()} />
              </Section>
            )}
            <Section>
              <Row first label={t("account.remove")} tone="danger" value={busy === "remove" ? "…" : undefined} onPress={busy ? undefined : confirmRemove} />
            </Section>
          </>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  diamond: { width: 10, height: 10, borderRadius: 1.5, transform: [{ rotate: "45deg" }] },
});
