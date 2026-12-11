import { COLOR_LABEL } from "@terno/client/color-labels";
import { CATEGORY_COLORS, type CategoryColor } from "@terno/core";
import { t } from "@terno/i18n";
import { Stack, useLocalSearchParams } from "expo-router";
import { useState, useSyncExternalStore } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useClient } from "../../client-context";
import { accountEdits } from "../../lib/account-edits";
import { useBoot } from "../../lib/boot";
import { markOf, usePalette } from "../../theme";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";
import { snack } from "../../ui/snack-store";

/**
 * Settings → an account → Color (plan 383 §3): the eight colors, each with its diamond (accounts are diamonds), the
 * account's checked. A choice shows at once and stays on the page; one that can't be saved is put back and said.
 */
export default function AccountColor() {
  const p = usePalette();
  const client = useClient();
  const boot = useBoot();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [edits] = useState(() => accountEdits((accountId, patch) => client.call("accounts.update", { id: accountId, ...patch })));
  useSyncExternalStore(edits.subscribe, edits.version);
  const account = boot?.accounts.find((a) => String(a.id) === id) ?? null;
  if (!account) return <Loading label={t("settings.color")} />;
  const shown = edits.shown(account);
  const pick = async (color: CategoryColor) => {
    const error = await edits.edit(account.id, { color });
    if (error) snack.error(t("mobile.account.saveFailed", { setting: t("settings.color"), error: error.message || t("mobile.settings.saveFailed") }));
  };
  return (
    <>
      <Stack.Screen options={{ title: t("settings.color") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        <Section>
          {CATEGORY_COLORS.map((c, i) => (
            <Row key={c} first={i === 0} lead={<View style={[styles.diamond, { backgroundColor: markOf(p, c) }]} />} label={t(COLOR_LABEL[c])} accessory={{ kind: "check", on: shown.color === c }} onPress={() => void pick(c)} />
          ))}
        </Section>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  diamond: { width: 10, height: 10, borderRadius: 1.5, transform: [{ rotate: "45deg" }] },
});
