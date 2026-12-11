import { t } from "@terno/i18n";
import { Stack, useLocalSearchParams } from "expo-router";
import { useState, useSyncExternalStore } from "react";
import { Platform, ScrollView, StyleSheet } from "react-native";
import { useClient } from "../../client-context";
import { accountEdits } from "../../lib/account-edits";
import { useBoot, useChangeSettings } from "../../lib/boot";
import { thisDevice, windowRows } from "../../lib/settings";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";
import { snack } from "../../ui/snack-store";

/**
 * Download mail from (plan 383 §3–4): how far back Terno downloads, for all accounts (from Storage; this device's alone,
 * plan 348) or for one (`account`), whose first choice is the general one. A longer window fetches the older mail in the
 * background (the engine's `widenWindow`); a shorter one keeps what's here (Free up space removes it).
 */
export default function SyncWindow() {
  const client = useClient();
  const boot = useBoot();
  const changeSettings = useChangeSettings();
  const { account: accountId } = useLocalSearchParams<{ account?: string }>();
  const [edits] = useState(() => accountEdits((id, patch) => client.call("accounts.update", { id, ...patch })));
  useSyncExternalStore(edits.subscribe, edits.version);
  const title = t("account.window.label");
  const account = accountId === undefined ? null : (boot?.accounts.find((a) => String(a.id) === accountId) ?? null);
  if (!boot || (accountId !== undefined && !account)) return <Loading label={title} />;
  const general = boot.settings.syncWindowDays;
  const current = account ? edits.shown(account).syncWindowDays : general;
  const choose = async (days: number | null) => {
    if (account) {
      const error = await edits.edit(account.id, { syncWindowDays: days });
      if (error) snack.error(t("mobile.account.saveFailed", { setting: title, error: error.message || t("mobile.settings.saveFailed") }));
    } else if (days !== null && !(await changeSettings({ syncWindowDays: days }))) snack.error(t("mobile.settings.saveFailed"));
  };
  return (
    <>
      <Stack.Screen options={{ title }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        <Section note={account ? t("mobile.window.accountNote") : t("mobile.storage.windowNote", { device: thisDevice(Platform.OS) })}>
          {windowRows(general, current, account !== null).map((r, i) => (
            <Row key={r.days ?? "general"} first={i === 0} label={r.label} lines={r.line ? [{ text: r.line }] : []} accessory={{ kind: "check", on: r.on }} onPress={() => void choose(r.days)} />
          ))}
        </Section>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({ page: { paddingBottom: 40 } });
