import type { Account } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import app from "../../app.json";
import { useClient } from "../client-context";
import { useBoot } from "../lib/boot";
import { successHaptic } from "../lib/haptics";
import { useSwitchMailbox } from "../lib/mailbox-context";
import { CONNECT_IDLE, connectChoice, connectFlow, type ConnectState } from "../lib/onboarding";
import { connectAccount } from "../lib/sign-in";
import { usePalette } from "../theme";
import { Icon } from "./icon";
import { ripple, showsPressed } from "./kit";
import { ProviderButton } from "./provider-button";
import { snack } from "./snack-store";
import { type } from "./type";

/**
 * Plan 386: the ways to add your mail, on Welcome's Add your mail and Settings' Add account alike. The providers this build
 * can sign in with (`connectChoice`: its clients, on its system), iCloud and other mail once the host reads IMAP (plan 387,
 * with `onOther`), what stopped a sign-in in words under them, and on Welcome, Look around with sample mail. One busy state
 * covers them all. Connected: the success haptic, the snack, then the caller's `onConnected` (Welcome lands on Mail,
 * Settings goes back), even when the page has gone meanwhile.
 */
export function ConnectChoices({ onConnected, sample = false, onOther }: { onConnected: (account: Account) => void; sample?: boolean; onOther?: () => void }) {
  const p = usePalette();
  const client = useClient();
  const boot = useBoot();
  const switchMailbox = useSwitchMailbox({ dismiss: false });
  const [state, setState] = useState<ConnectState>(CONNECT_IDLE);
  // the flow lives as long as the page; what it calls is this render's
  const latest = useRef({ client, onConnected, switchMailbox });
  useEffect(() => {
    latest.current = { client, onConnected, switchMailbox };
  });
  const [flow] = useState(() =>
    connectFlow({
      connect: (method) => connectAccount(latest.current.client, method),
      openSample: () => latest.current.switchMailbox("demo"),
      connected(account) {
        successHaptic();
        snack.show(t("account.connected", { email: account.email }));
        latest.current.onConnected(account);
      },
      show: setState,
    }),
  );
  const choice = connectChoice({ os: Platform.OS, oauth: app.expo.extra?.oauth, imap: boot?.host.capabilities.imap === true });
  const busy = state.busy !== null;
  const other = choice.other && onOther;
  return (
    <View style={styles.choices}>
      {choice.providers.map((m) => (
        <ProviderButton key={m} method={m} busy={state.busy === m} disabled={busy} onPress={() => void flow.connect(m)} />
      ))}
      {other ? (
        <Pressable
          {...ripple(p)}
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={onOther}
          style={({ pressed }) => [styles.other, { backgroundColor: showsPressed(pressed) ? p.fill : p.cell, borderColor: p.hair }, busy && styles.dim]}
        >
          <Icon name="accounts" size={18} color={p.ink2} />
          <Text style={[styles.otherLabel, { color: p.ink }]}>{t(Platform.OS === "android" ? "mobile.connect.otherAndroid" : "mobile.connect.other")}</Text>
        </Pressable>
      ) : null}
      {!choice.providers.length && !other ? <Text style={[type.footnote, styles.center, { color: p.ink2 }]}>{t("mobile.connect.none")}</Text> : null}
      {state.error && (
        <View accessibilityRole="alert" style={styles.error}>
          <Text style={[type.footnote, styles.center, { color: p.danger }]}>{state.error.message}</Text>
          {state.error.detail ? <Text style={[type.footnote, styles.center, { color: p.ink2 }]}>{state.error.detail}</Text> : null}
        </View>
      )}
      {sample ? (
        <Pressable {...ripple(p)} accessibilityRole="button" accessibilityState={{ disabled: busy, busy: state.busy === "sample" }} disabled={busy} onPress={() => void flow.openSample()} hitSlop={4} style={({ pressed }) => [styles.sample, showsPressed(pressed) && styles.pressed]}>
          <Text style={[type.subhead, { color: p.accent }, busy && state.busy !== "sample" && styles.dim]}>{t("mobile.welcome.lookAround")}</Text>
        </Pressable>
      ) : null}
      <Text style={[type.footnote, styles.center, { color: p.ink2 }]}>{t("mobile.welcome.private")}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  choices: { gap: 12 },
  other: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, minHeight: 52, borderRadius: 26, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 20 },
  otherLabel: { fontSize: 17, fontWeight: "600", letterSpacing: -0.43 },
  error: { gap: 2, paddingHorizontal: 12 },
  center: { textAlign: "center" },
  sample: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.6 },
  dim: { opacity: 0.5 },
});
