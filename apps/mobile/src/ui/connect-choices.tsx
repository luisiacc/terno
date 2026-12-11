import type { Account } from "@terno/core";
import { t } from "@terno/i18n";
import { useEffect, useSyncExternalStore } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import app from "../../app.json";
import { useClient } from "../client-context";
import { useBoot } from "../lib/boot";
import { successHaptic } from "../lib/haptics";
import { useSwitchMailbox } from "../lib/mailbox-context";
import { connectChoice, connectFlowOf, otherMailTitle, type ConnectChoice, type ConnectFlow } from "../lib/onboarding";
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
 * covers them all, kept with the mailbox's client. Connected: the success haptic, the snack, then the caller's
 * `onConnected` (Welcome lands on Mail, Settings goes back), even when the page has gone meanwhile; busy until it settles.
 */
export function ConnectChoices({ onConnected, sample = false, onOther }: { onConnected: (account: Account) => void | Promise<void>; sample?: boolean; onOther?: () => void }) {
  const p = usePalette();
  const switchMailbox = useSwitchMailbox({ dismiss: false });
  // the client's flow, not this page's: a page opened again while a sign-in runs shows it running (Astra's code review, 1)
  const { flow, state } = useConnectFlow();
  // an outcome goes to the page showing the choices now, or the last one that did
  useEffect(() => {
    flow.handle({
      openSample: () => switchMailbox("demo"),
      connected(account) {
        successHaptic();
        snack.show(t("account.connected", { email: account.email }));
        return onConnected(account);
      },
    });
  });
  const choice = useConnectChoice();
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
          <Text style={[styles.otherLabel, { color: p.ink }]}>{t(otherMailTitle(Platform.OS))}</Text>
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

/** the ways in this build and host have (`connectChoice`) */
export function useConnectChoice(): ConnectChoice {
  const boot = useBoot();
  return connectChoice({ os: Platform.OS, oauth: app.expo.extra?.oauth, imap: boot?.host.capabilities.imap === true });
}

/** the mailbox client's one connect flow and its state, shared by the choices and the IMAP form */
export function useConnectFlow(): { flow: ConnectFlow; state: ConnectFlow["state"] } {
  const client = useClient();
  const flow = connectFlowOf(client, connectAccount);
  return { flow, state: useSyncExternalStore(flow.subscribe, () => flow.state) };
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
