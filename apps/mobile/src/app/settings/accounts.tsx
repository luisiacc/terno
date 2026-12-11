import { accountStatus, accountTroubled, serviceLabel } from "@terno/client/account-status";
import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { ScrollView, StyleSheet, View } from "react-native";
import { useBoot } from "../../lib/boot";
import { markOf, usePalette } from "../../theme";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";

/**
 * Settings → Accounts (plan 377 §6): each account in its order, its diamond in its color, its address and service, and
 * how it's doing in the desktop's words (`accountStatus`). Adding, signing in again and removing come with Stage 3.
 */
export default function Accounts() {
  const p = usePalette();
  const boot = useBoot();
  return (
    <>
      <Stack.Screen options={{ title: t("settings.tab.accounts") }} />
      {!boot ? (
        <Loading label={t("settings.tab.accounts")} />
      ) : (
        <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
          <Section>
            {boot.accounts.map((a, i) => (
              <Row
                key={a.id}
                first={i === 0}
                lead={<View style={[styles.diamond, { backgroundColor: markOf(p, a.color) }]} />}
                label={a.displayName || a.email}
                lines={[{ text: `${a.email} · ${serviceLabel(a.kind)}` }, { text: accountStatus(a, Date.now()), danger: accountTroubled(a) }]}
              />
            ))}
          </Section>
        </ScrollView>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  diamond: { width: 10, height: 10, borderRadius: 1.5, transform: [{ rotate: "45deg" }] },
});
