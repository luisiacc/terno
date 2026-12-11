import { editableAsText, plainSignatureHtml } from "@terno/client/signature-choice";
import type { Snippet, SnippetFields } from "@terno/core";
import { t } from "@terno/i18n";
import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Alert, ScrollView, StyleSheet } from "react-native";
import { useWatched, useWriting } from "../../lib/use-writing";
import { FieldRow } from "../../ui/field-row";
import { Row, Section } from "../../ui/grouped";
import { useListEditor } from "../../ui/list-editor";
import { SaveStatusRows } from "../../ui/save-status";

type View = Omit<SnippetFields, "bodyHtml">;
const FILLS = [
  { key: "subject", label: "compose.subject" },
  { key: "to", label: "compose.to" },
  { key: "cc", label: "compose.cc" },
  { key: "bcc", label: "compose.bcc" },
] as const;

/**
 * Settings → Snippets → a snippet (plan 382 §5): its name and text (its variables filled in when it goes into a draft),
 * and, folded until wanted, what else it fills in where the draft's own is empty: subject, To, Cc, Bcc. Saved as you type;
 * one with formatting the text can't hold shows its text without editing it. Delete after the system's confirm, with Undo.
 */
export default function SnippetPage() {
  const lists = useWriting();
  const items = useWatched(lists.snippetCells.list);
  const status = useWatched(lists.snippetCells.status);
  const { id: param } = useLocalSearchParams<{ id?: string }>();
  const e = useListEditor<Snippet, SnippetFields, View>({
    list: lists.snippets,
    items,
    param,
    prefix: "s_",
    empty: { name: "", bodyText: "", subject: "", to: "", cc: "", bcc: "" },
    view: (s) => ({ name: s.name, bodyText: s.bodyText, subject: s.subject, to: s.to, cc: s.cc, bcc: s.bcc }),
    fields: (v) => ({ ...v, bodyHtml: plainSignatureHtml(v.bodyText) }),
  });
  const [fills, setFills] = useState(() => FILLS.some((f) => e.value[f.key]));
  const rich = e.stored !== null && !editableAsText({ html: e.stored.bodyHtml }) && e.value.bodyText === e.stored.bodyText;
  const name = e.value.name || t("snippets.untitled");
  const remove = () =>
    Alert.alert(t("snippets.deleteNamed", { name }), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("snippets.delete"), style: "destructive", onPress: () => void e.remove(t("snippets.deleted", { name })) },
    ]);
  return (
    <>
      <Stack.Screen options={{ title: e.stored ? name : t("snippets.new") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
        <Section title={t("snippets.name")}>
          <FieldRow first value={e.value.name} placeholder={t("snippets.namePlaceholder")} onChangeText={(v) => e.change({ name: v })} returnKeyType="done" accessibilityLabel={t("snippets.name")} />
        </Section>
        <Section title={t("snippets.body")} note={rich ? t("mobile.snippets.rich") : t("snippets.variables.help")}>
          {rich ? (
            <Row first label={e.value.bodyText} />
          ) : (
            <FieldRow first multiline value={e.value.bodyText} placeholder={t("snippets.bodyPlaceholder")} onChangeText={(v) => e.change({ bodyText: v })} accessibilityLabel={t("snippets.body")} style={styles.body} />
          )}
        </Section>
        <Section title={t("snippets.alsoFills")} note={fills ? t("snippets.alsoFills.hint") : undefined}>
          {fills ? (
            FILLS.map((f, i) => (
              <FieldRow key={f.key} first={i === 0} value={e.value[f.key]} placeholder={t(f.label)} autoCapitalize={f.key === "subject" ? "sentences" : "none"} keyboardType={f.key === "subject" ? "default" : "email-address"} onChangeText={(v) => e.change({ [f.key]: v })} accessibilityLabel={t(f.label)} />
            ))
          ) : (
            <Row first label={t("mobile.snippets.showFills")} tone="accent" onPress={() => setFills(true)} />
          )}
        </Section>
        <Section>
          <SaveStatusRows status={status[e.id]} conflict={t("snippets.conflict")} retry={() => lists.snippets.retrySave(e.id)} keepMine={() => lists.snippets.keepMine(e.id)} loadTheirs={() => void e.loadTheirs()} />
        </Section>
        {e.stored && (
          <Section>
            <Row first label={t("snippets.delete")} tone="danger" onPress={remove} />
          </Section>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({ page: { paddingBottom: 40 }, body: { minHeight: 120, textAlignVertical: "top" } });
