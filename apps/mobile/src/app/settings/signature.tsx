import { editableAsText, plainSignatureHtml } from "@terno/client/signature-choice";
import type { Signature, SignatureFields } from "@terno/core";
import { t } from "@terno/i18n";
import { Stack, useLocalSearchParams } from "expo-router";
import { Alert, ScrollView, StyleSheet } from "react-native";
import { useWatched, useWriting } from "../../lib/use-writing";
import { FieldRow } from "../../ui/field-row";
import { Row, Section } from "../../ui/grouped";
import { useListEditor } from "../../ui/list-editor";
import { SaveStatusRows } from "../../ui/save-status";

type View = { name: string; text: string };

/**
 * Settings → Signatures → a signature (plan 382 §4): its name and its text, saved as you type (the desktop's editor
 * writes plain lines the same way: `plainSignatureHtml`); one with pictures or formatting the text can't hold is shown,
 * not edited (Neon's review, 1). Delete after the system's confirm, with an Undo that brings it back where it was used.
 */
export default function SignaturePage() {
  const lists = useWriting();
  const items = useWatched(lists.signatureCells.list);
  const status = useWatched(lists.signatureCells.status);
  const { id: param } = useLocalSearchParams<{ id?: string }>();
  const e = useListEditor<Signature, SignatureFields, View>({
    list: lists.signatures,
    items,
    param,
    prefix: "g_",
    empty: { name: "", text: "" },
    view: (s) => ({ name: s.name, text: s.text }),
    fields: (v) => ({ name: v.name, text: v.text, html: plainSignatureHtml(v.text) }),
  });
  const rich = e.stored !== null && !editableAsText(e.stored) && e.value.text === e.stored.text;
  const name = e.value.name || t("signatures.untitled");
  const remove = () =>
    Alert.alert(t("signatures.deleteNamed", { name }), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("signatures.delete"), style: "destructive", onPress: () => void e.remove(t("signatures.deleted", { name })) },
    ]);
  return (
    <>
      <Stack.Screen options={{ title: e.stored ? name : t("signatures.new") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
        <Section title={t("signatures.name")}>
          <FieldRow first value={e.value.name} placeholder={t("signatures.namePlaceholder")} onChangeText={(v) => e.change({ name: v })} returnKeyType="done" accessibilityLabel={t("signatures.name")} />
        </Section>
        <Section title={t("signatures.body")} note={rich ? t("mobile.signatures.rich") : items?.length === 0 && !e.stored ? t("signatures.firstDefault") : undefined}>
          {rich ? (
            <Row first label={e.value.text} />
          ) : (
            <FieldRow first multiline value={e.value.text} placeholder={t("signatures.bodyPlaceholder")} onChangeText={(v) => e.change({ text: v })} accessibilityLabel={t("signatures.body")} style={styles.body} />
          )}
        </Section>
        <Section>
          <SaveStatusRows status={status[e.id]} conflict={t("signatures.conflict")} retry={() => lists.signatures.retrySave(e.id)} keepMine={() => lists.signatures.keepMine(e.id)} loadTheirs={() => void e.loadTheirs()} />
        </Section>
        {e.stored && (
          <Section>
            <Row first label={t("signatures.delete")} tone="danger" onPress={remove} />
          </Section>
        )}
      </ScrollView>
    </>
  );
}


const styles = StyleSheet.create({ page: { paddingBottom: 40 }, body: { minHeight: 120, textAlignVertical: "top" } });
