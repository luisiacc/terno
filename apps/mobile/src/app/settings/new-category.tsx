import { t } from "@terno/i18n";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { useClient } from "../../client-context";
import { FieldRow } from "../../ui/field-row";
import { Row, Section } from "../../ui/grouped";
import { snack } from "../../ui/snack-store";

/**
 * Settings → Categories → New Category (plan 382 §2, Neon's review, 11): a page with its name field, never a prompt.
 * Create makes it with the next color, said, and opens its page; a refusal stays here with why under the name. Opened
 * from a conversation's Category ▸ (`thread`), the conversation goes in it, said with its Undo, and Settings closes.
 */
export default function NewCategory() {
  const router = useRouter();
  const client = useClient();
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const thread = Number(useLocalSearchParams<{ thread?: string }>().thread) || null;
  const create = async () => {
    const value = name.trim();
    if (!value) return setProblem(t("mobile.categories.nameEmpty"));
    setBusy(true);
    try {
      const c = await client.call("categories.create", { name: value });
      if (thread === null) {
        snack.show(t("settings.categories.created", { name: c.name }));
        return router.replace({ pathname: "/settings/category", params: { id: String(c.id) } });
      }
      // back to the conversation: out of Settings, whose first page is under this one
      router.dismissAll();
      router.back();
      await fileThread(c, thread);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  };
  const fileThread = async (c: { id: number; name: string }, id: number) => {
    try {
      const { batchId } = await client.call("categories.addThreads", { categoryId: c.id, threadIds: [id], source: "picker" });
      snack.show(t("category.filed.added", { count: 1, category: c.name }), batchId === null ? null : () => client.call("categorize.undo", { batchId }));
    } catch (error) {
      snack.error(t("category.addFailed", { error: error instanceof Error ? error.message : String(error) }));
    }
  };
  return (
    <>
      <Stack.Screen options={{ title: t("settings.categories.new") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
        <Section title={t("mobile.categories.name")}>
          <FieldRow first autoFocus value={name} maxLength={60} onChangeText={(v) => (setName(v), setProblem(null))} onSubmitEditing={() => void create()} returnKeyType="done" accessibilityLabel={t("mobile.categories.name")} />
          {problem && <Row first={false} label={problem} tone="danger" />}
        </Section>
        <Section>
          <Row first label={t("settings.categories.create")} tone="accent" value={busy ? "…" : undefined} onPress={busy || !name.trim() ? undefined : () => void create()} />
        </Section>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({ page: { paddingBottom: 40 } });
