import { createCodeEntry, type CodeEntryState, type CodeVia } from "@terno/client/code-entry";
import { codeKind } from "@terno/client/pro";
import { isValidEmail } from "@terno/core";
import { t } from "@terno/i18n";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";
import { useBoot } from "../../lib/boot";
import { codeHandoff } from "../../lib/code-handoff";
import { useDevicesCommands, useDevicesState, usePro } from "../../lib/pro";
import { usePalette } from "../../theme";
import { FieldRow } from "../../ui/field-row";
import { Row, Section } from "../../ui/grouped";
import { type } from "../../ui/type";

/** what the code confirms: signing in to Pro, Pro asking again, or a code before an act on Devices */
type Purpose = "signIn" | "again" | "stepUp";

const TITLE = { signIn: "mobile.pro.signIn", again: "pro.confirm.again.title", stepUp: "devices.stepUp.title" } as const;
const BODY = { signIn: "mobile.pro.signIn.body", again: "pro.confirm.again.body", stepUp: "devices.stepUp.body" } as const;

/**
 * Plan 380 §3: confirming it's you with a code mailed to the Terno account's address (the desktop's ProConfirm, on
 * `@terno/client/code-entry`). Send code, then the code: typed, filled by iOS from Mail, or found by Terno in that mailbox
 * when it's on this phone; a whole one goes at once. Signing in may use another address, whose code another device of
 * that account can show instead. Confirmed, the page goes back (and a Devices act that waited for it runs).
 */
export default function ProCode() {
  const params = useLocalSearchParams<{ for?: string; op?: string }>();
  const purpose: Purpose = params.for === "again" || params.for === "stepUp" ? params.for : "signIn";
  const p = usePalette();
  const router = useRouter();
  const boot = useBoot();
  const pro = usePro();
  // the devices as they're held: opening this page asks the server nothing (Astra's review, 11)
  const devices = useDevicesCommands();
  const { state: devicesState } = useDevicesState();
  const email = (purpose === "again" ? boot?.plan?.purchase?.account : purpose === "stepUp" ? devicesState?.account : boot?.owner?.email) || "";
  /** the act on Devices this code is for, if any: only this page's own runs (Astra's review, 1) */
  const op = params.op ?? null;

  const via = useMemo<CodeVia>(
    () =>
      purpose === "stepUp"
        ? { send: () => devices.sendStepUpCode(), verify: (code) => devices.verifyStepUpCode(code), watch: (c, w) => pro.watchCode(c, w) }
        : { send: (to) => pro.sendCode(to), verify: (code, to) => pro.verifyCode(code, to), device: (code) => pro.deviceCode(code), watch: (c, w) => pro.watchCode(c, w) },
    [purpose, pro, devices],
  );
  // each controller's own snapshot: a new one (another address, another connection) never shows the last one's (Astra's review, 10)
  const [held, setHeld] = useState<{ key: object; state: CodeEntryState } | null>(null);
  const { key, entry } = useMemo(() => {
    const key = {};
    return { key, entry: createCodeEntry(via, email, (state) => setHeld({ key, state })) };
  }, [via, email]);
  useEffect(() => () => entry.dispose(), [entry]);
  const s = held?.key === key ? held.state : entry.state();

  useEffect(() => {
    if (!s.done) return;
    router.back();
    if (op) codeHandoff.confirmed(op);
  }, [s.done]);
  // left without the code: what waited for it never runs
  useEffect(() => () => void (op && !entry.state().done && codeHandoff.cancel(op)), [entry, op]);

  const typing = s.address !== null;
  const typed = typing && isValidEmail(s.address!.trim());
  const busy = s.busy !== null;
  const hint = s.sentTo
    ? [s.sentOther ? t("pro.confirm.otherDevice.how", { email: s.sentTo }) : t("pro.confirm.sent", { email: s.sentTo }), s.watching ? t("pro.confirm.watching") : ""].filter(Boolean).join(" ")
    : typing
      ? t("pro.confirm.other.hint")
      : t("pro.confirm.to", { email });

  return (
    <>
      <Stack.Screen options={{ title: t(TITLE[purpose]) }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
        <Text style={[type.subhead, styles.lead, { color: p.ink2 }]}>{t(BODY[purpose])}</Text>
        {s.sentTo && s.sentOther && <Text style={[type.headline, styles.lead, { color: p.ink }]}>{t("pro.confirm.otherDevice")}</Text>}
        {s.sentTo ? (
          <Section note={hint}>
            <FieldRow
              first
              code
              autoFocus
              value={s.code}
              onChangeText={(text) => entry.type(text)}
              keyboardType="number-pad"
              textContentType="oneTimeCode"
              autoComplete="one-time-code"
              editable={s.busy !== "verify"}
              accessibilityLabel={t(s.sentOther ? "pro.confirm.anyCode" : "pro.confirm.code")}
              placeholder={s.sentOther ? "········" : "······"}
            />
          </Section>
        ) : typing ? (
          <Section note={hint}>
            <FieldRow
              first
              autoFocus
              value={s.address ?? ""}
              onChangeText={(text) => entry.other(text)}
              keyboardType="email-address"
              textContentType="emailAddress"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="send"
              onSubmitEditing={() => typed && void entry.send()}
              accessibilityLabel={t("pro.confirm.address")}
              placeholder={t("pro.confirm.address")}
            />
          </Section>
        ) : (
          <Section note={hint} />
        )}
        {s.error ? (
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[type.footnote, styles.lead, { color: p.danger }]}>
            {s.error}
          </Text>
        ) : null}
        <Section>
          {s.sentTo ? (
            <>
              <Row first tone="accent" label={s.busy === "verify" ? t("mobile.pro.confirming") : t("pro.confirm.submit")} onPress={codeKind(s.code, s.sentOther) && !busy ? () => void entry.submit() : undefined} />
              <Row first={false} tone="accent" label={t("pro.confirm.resend")} onPress={busy ? undefined : () => void entry.send()} />
            </>
          ) : (
            <>
              <Row first tone="accent" label={s.busy === "send" ? t("mobile.pro.sending") : t("pro.confirm.send")} onPress={busy || (typing && !typed) ? undefined : () => void entry.send()} />
              {purpose === "signIn" && <Row first={false} tone="accent" label={typing ? t("pro.confirm.useOwn", { email }) : t("pro.confirm.other")} onPress={busy ? undefined : () => entry.other(typing ? null : "")} />}
            </>
          )}
        </Section>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  lead: { marginHorizontal: 32, marginTop: 16 },
});
