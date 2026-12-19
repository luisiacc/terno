import { attemptError, type AttemptError } from "@terno/client/account-status";
import type { Account } from "@terno/core";
import { t } from "@terno/i18n";
import { addRequest, adviceFor, edited, EMPTY_IMAP_FORM, serversShown, withEmail, withServer, type ImapAdvice, type ImapForm, type ServerField } from "@terno/mail/imap-form";
import { serversFor } from "@terno/mail/mail-servers";
import { useNavigation, useRouter } from "expo-router";
import { useState } from "react";
import { Linking, ScrollView, StyleSheet, Text, View } from "react-native";
import { useClient } from "../client-context";
import { successHaptic } from "../lib/haptics";
import { missing } from "../lib/imap-form";
import { connectAccount } from "../lib/sign-in";
import { usePalette } from "../theme";
import { FieldRow } from "./field-row";
import { useConnectChoice, useConnectFlow } from "./connect-choices";
import { Row, Section } from "./grouped";
import { snack } from "./snack-store";
import { type } from "./type";

/**
 * Plan 387: an IMAP account on the phone, in Settings' grouped rows. New (`again` null): the address fills the servers
 * from the list in the app (folded under one row when the provider is known, shown to check when guessed), with the
 * app password the provider asks for and where to make it, or the sign-in that suits the address better. Signing in
 * again (`again`): the password alone, through `accounts.reconnect`, so the account keeps its mail, drafts and queued
 * sends. The form is Settings' route's (`settings/add-account-imap`) and the onboarding's (`welcome/other-mail`, with
 * `onDone`); `ConnectChoices`' iCloud and other mail opens it.
 */
export function ImapAccountForm({ again, onDone }: { again: Account | null; onDone?: () => void | Promise<void> }) {
  const p = usePalette();
  const router = useRouter();
  const navigation = useNavigation();
  const client = useClient();
  const [form, setForm] = useState<ImapForm>(EMPTY_IMAP_FORM);
  // the choices' one busy state (Astra's review 1): Back to them while this runs shows it running, and starts nothing
  const { flow, state } = useConnectFlow();
  const busy = state.busy;
  const [problem, setProblem] = useState<AttemptError | null>(null);
  const email = again?.email ?? form.email;
  const { providers } = useConnectChoice();
  const advice = adviceFor(serversFor(email), again ? [] : providers);
  const edit = (next: ImapForm) => {
    setForm(next);
    setProblem(null);
  };
  /**
   * done: onboarding lands on Mail (the root does once the account is there, plan 386); Settings goes back to whoever
   * opened Add account, past the picker (Astra's review 3), or to the account for Sign In Again. The person may have left
   * meanwhile: only this page moves (Astra's plan 379 review).
   */
  const leave = async () => {
    if (onDone) return onDone();
    if (!navigation.isFocused()) return;
    const stack = navigation.getState();
    const picker = !again && stack?.routes[stack.index - 1]?.name === "add-account";
    router.dismiss(picker ? 2 : 1);
  };
  const added = (account: Account, line: "account.connected" | "account.connectedSyncing") => {
    successHaptic();
    snack.show(t(line, { email: account.email }));
    return leave();
  };

  const connect = async () => {
    if (busy) return;
    const lack = again ? (form.password ? null : "mobile.imap.needPassword") : missing(form);
    if (lack) return setProblem({ message: t(lack) });
    setProblem(null);
    await flow.hold("imap", async () => {
      try {
        if (again) {
          await client.call("accounts.reconnect", { id: again.id, password: form.password });
          // confirmed, as a first connection is (Astra's code review of plan 400, 12)
          successHaptic();
          snack.show(t("account.reconnected", { email: again.email }));
          await leave();
        } else await added(await client.call("accounts.addImap", addRequest(form)), "account.connectedSyncing");
      } catch (error) {
        setProblem(attemptError(error));
      }
    });
  };

  const signInInstead = async (method: "google" | "microsoft") => {
    setProblem(null);
    await flow.hold(method, async () => {
      const result = await connectAccount(client, method);
      if (result.kind === "connected") await added(result.account, "account.connected");
      else if (result.kind === "failed") setProblem(result.error);
    });
  };

  const server = (field: ServerField) => (text: string) => edit(withServer(form, field, text));
  const shown = !again && serversShown(form);
  const guessed = serversFor(form.email)?.known === false;

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
      <Section note={again ? t("mobile.imap.again", { email: again.email }) : undefined}>
        {!again && (
          <>
            <FieldRow first label={t("account.email")} value={form.email} onChangeText={(v) => edit(withEmail(form, v))} placeholder={t("account.email.placeholder")} autoFocus autoCapitalize="none" autoCorrect={false} keyboardType="email-address" textContentType="emailAddress" autoComplete="email" returnKeyType="next" />
            <FieldRow first={false} label={t("account.yourName")} value={form.name} onChangeText={(v) => edit({ ...form, name: v })} autoCapitalize="words" textContentType="name" returnKeyType="next" />
          </>
        )}
        <FieldRow first={again !== null} label={t("account.password")} value={form.password} onChangeText={(v) => edit({ ...form, password: v })} autoFocus={again !== null} secureTextEntry autoCapitalize="none" autoCorrect={false} textContentType="password" autoComplete="password" returnKeyType="go" onSubmitEditing={() => void connect()} />
      </Section>
      <Advice advice={advice} busy={busy} onSignIn={(m) => void signInInstead(m)} />
      {!again &&
        (shown ? (
          <Section title={t("mobile.imap.servers")} note={guessed && !edited(form) ? t("mobile.imap.serversCheck") : undefined}>
            <FieldRow first label={t("account.imapServer")} value={form.servers.imap.host} onChangeText={server("imapHost")} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
            <FieldRow first={false} label={t("account.imapPort")} value={form.servers.imap.port ? String(form.servers.imap.port) : ""} onChangeText={server("imapPort")} keyboardType="number-pad" maxLength={5} />
            <FieldRow first={false} label={t("account.smtpServer")} value={form.servers.smtp.host} onChangeText={server("smtpHost")} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
            <FieldRow first={false} label={t("account.smtpPort")} value={form.servers.smtp.port ? String(form.servers.smtp.port) : ""} onChangeText={server("smtpPort")} keyboardType="number-pad" maxLength={5} />
            <FieldRow first={false} label={t("mobile.imap.user")} value={form.user} onChangeText={server("user")} placeholder={t("mobile.imap.userSame")} autoCapitalize="none" autoCorrect={false} textContentType="username" />
          </Section>
        ) : (
          <Section>
            <Row first label={t("mobile.imap.servers")} value={t("mobile.imap.serversAuto")} accessory={{ kind: "next" }} onPress={() => setForm({ ...form, open: true })} />
          </Section>
        ))}
      <Section note={problem ? undefined : t("mobile.imap.private")}>
        <Row first label={again ? t("mobile.imap.signIn") : t("account.connectAccount")} tone="accent" value={busy === "imap" ? "…" : undefined} disabled={busy !== null} onPress={() => void connect()} />
      </Section>
      {problem && (
        <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.problem}>
          <Text style={[type.footnote, { color: p.danger }]}>{problem.message}</Text>
          {problem.detail ? <Text style={[type.footnote, { color: p.ink2 }]}>{problem.detail}</Text> : null}
        </View>
      )}
    </ScrollView>
  );
}

/** what suits the address: its provider's app password and where to make it, a sign-in instead, or Proton's Bridge */
function Advice({ advice, busy, onSignIn }: { advice: ImapAdvice; busy: string | null; onSignIn: (method: "google" | "microsoft") => void }) {
  if (!advice) return null;
  switch (advice.kind) {
  case "appPassword":
    return (
      <Section note={t("mobile.imap.appPassword", { provider: advice.provider })}>
        {/* the person's tap opens the provider's page: nothing is fetched before it */}
        <Row first label={t("mobile.imap.makeAppPassword")} tone="accent" accessory={{ kind: "next" }} onPress={() => void Linking.openURL(advice.url)} />
      </Section>
    );
  case "signIn":
    return (
      <Section note={t(advice.method === "google" ? "mobile.imap.signInGoogle" : "mobile.imap.signInMicrosoft", { domain: advice.domain })}>
        <Row first label={t(advice.method === "google" ? "account.continueGoogle" : "account.continueMicrosoft")} tone="accent" value={busy === advice.method ? "…" : undefined} disabled={busy !== null} onPress={() => onSignIn(advice.method)} />
      </Section>
    );
  case "bridge":
    return <Section note={t("mobile.imap.bridge")} />;
  }
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  // in the place of the Connect section's note, on its inset (grouped.tsx: 16 + 16)
  problem: { gap: 2, marginHorizontal: 32, marginTop: 6 },
});
