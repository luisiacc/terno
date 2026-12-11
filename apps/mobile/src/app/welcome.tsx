import type { AttemptError } from "@terno/client/account-status";
import { t } from "@terno/i18n";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useClient } from "../client-context";
import { useMailbox, useSwitchMailbox } from "../lib/mailbox-context";
import { connectAccount, type ConnectMethod } from "../lib/sign-in";
import { metrics, usePalette } from "../theme";
import { ProviderButton } from "../ui/provider-button";
import { snack } from "../ui/snack-store";
import { type } from "../ui/type";
import { ripple, showsPressed } from "../ui/kit";

const METHODS: readonly ConnectMethod[] = ["google", "microsoft"];

/**
 * Plan 379 §2 (design 12): your mailbox has no account yet. Continue with Google or Microsoft opens the system's sign-in
 * sheet; connected, the tabs open on Mail (the root's guard swaps this screen for them as the account arrives). Closing
 * the sheet says nothing; anything else that stopped it is said under the buttons. Look around opens the sample mail.
 */
export default function Welcome() {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const client = useClient();
  const { landOnMail } = useMailbox();
  const switchMailbox = useSwitchMailbox();
  const [busy, setBusy] = useState<ConnectMethod | "sample" | null>(null);
  const [error, setError] = useState<AttemptError | null>(null);

  const connect = async (method: ConnectMethod) => {
    setBusy(method);
    setError(null);
    const result = await connectAccount(client, method);
    setBusy(null);
    if (result.kind === "connected") {
      landOnMail();
      snack.show(t("account.connected", { email: result.account.email }));
    } else if (result.kind === "failed") setError(result.error);
  };

  const lookAround = async () => {
    setBusy("sample");
    if (!(await switchMailbox("demo"))) setBusy(null);
  };

  return (
    <View style={[styles.page, { backgroundColor: p.bg, paddingTop: insets.top, paddingBottom: insets.bottom + 16 }]}>
      <View style={styles.top}>
        <View style={[styles.mark, { backgroundColor: p.brand, borderColor: p.hair }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {/* i18n-ignore: the icon's letter, the same in every language */}
          <Text style={styles.letter}>t</Text>
        </View>
        <Text accessibilityRole="header" style={[type.largeTitle, styles.center, { color: p.ink }]}>Terno</Text>
        <Text lineBreakStrategyIOS="push-out" style={[type.body, styles.center, styles.lede, { color: p.ink2 }]}>{t("mobile.welcome.lede")}</Text>
      </View>
      <View style={styles.buttons}>
        {METHODS.map((m) => (
          <ProviderButton key={m} method={m} busy={busy === m} disabled={busy !== null} onPress={() => void connect(m)} />
        ))}
        {error && (
          <View accessibilityRole="alert" style={styles.error}>
            <Text style={[type.footnote, styles.center, { color: p.danger }]}>{error.message}</Text>
            {error.detail ? <Text style={[type.footnote, styles.center, { color: p.ink2 }]}>{error.detail}</Text> : null}
          </View>
        )}
        <Pressable {...ripple(p)} accessibilityRole="button" disabled={busy !== null} onPress={() => void lookAround()} hitSlop={4} style={({ pressed }) => [styles.sample, showsPressed(pressed) && styles.pressed]}>
          <Text style={[type.subhead, { color: p.accent }, busy !== null && busy !== "sample" && styles.dim]}>{t("mobile.welcome.lookAround")}</Text>
        </Pressable>
        <Text style={[type.footnote, styles.center, { color: p.ink2 }]}>{t("mobile.welcome.private")}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: 20 },
  top: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10 },
  mark: { width: 84, height: 84, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center", marginBottom: 16 },
  letter: { color: metrics.onFill, fontSize: 46, lineHeight: 52, fontFamily: "Georgia" },
  center: { textAlign: "center" },
  lede: { marginHorizontal: 24 },
  buttons: { gap: 12 },
  error: { gap: 2, paddingHorizontal: 12 },
  sample: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.6 },
  dim: { opacity: 0.5 },
});
