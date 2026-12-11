import { SPACE_NAME_MAX } from "@terno/core";
import { t } from "@terno/i18n";
import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { useBoot } from "../../lib/boot";
import { useEditSpaces } from "../../lib/spaces-edit";
import { FieldRow } from "../../ui/field-row";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";

/**
 * Settings → Spaces → New Space (plan 382 §6, Neon's review, 11): a page with its name and the accounts to put in it,
 * never a prompt. A refusal (a name taken, too many) stays here with why under the name.
 */
export default function NewSpace() {
  const router = useRouter();
  const boot = useBoot();
  const edit = useEditSpaces();
  const [name, setName] = useState("");
  const [accounts, setAccounts] = useState<number[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!boot) return <Loading label={t("settings.spaces.new")} />;
  const create = async () => {
    if (!name.trim()) return setProblem(t("space.errors.nameEmpty"));
    setBusy(true);
    try {
      await edit({ kind: "create", name: name.trim(), accounts });
      if (router.canGoBack()) router.back();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  };
  return (
    <>
      <Stack.Screen options={{ title: t("settings.spaces.new") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
        <Section title={t("settings.spaces.name")}>
          <FieldRow first autoFocus value={name} maxLength={SPACE_NAME_MAX} placeholder={t("settings.spaces.namePlaceholder")} onChangeText={(v) => (setName(v), setProblem(null))} returnKeyType="done" accessibilityLabel={t("settings.spaces.name")} />
          {problem && <Row first={false} label={problem} tone="danger" />}
        </Section>
        <Section title={t("mobile.spaces.accounts")}>
          {boot.accounts.map((a, i) => {
            const on = accounts.includes(a.id);
            return <Row key={a.id} first={i === 0} label={a.email} accessory={{ kind: "check", on, many: true }} onPress={() => setAccounts((list) => (on ? list.filter((x) => x !== a.id) : [...list, a.id]))} />;
          })}
        </Section>
        <Section>
          <Row first label={t("settings.spaces.create")} tone="accent" value={busy ? "…" : undefined} onPress={busy || !name.trim() ? undefined : () => void create()} />
        </Section>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({ page: { paddingBottom: 40 } });
