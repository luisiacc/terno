import { SPACE_NAME_MAX } from "@terno/core";
import { formatNumber, t } from "@terno/i18n";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect } from "react";
import { Alert, ScrollView, StyleSheet } from "react-native";
import { useBoot } from "../../lib/boot";
import { useEditSpaces } from "../../lib/spaces-edit";
import { CommitField } from "../../ui/commit-field";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";
import { snack } from "../../ui/snack-store";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Settings → Spaces → a space (plan 382 §6): its name, which accounts are in it, its place in the order, and Delete,
 * with an Undo that puts it back where it was. Each change is one edit by id (another device's meanwhile stays); a space
 * deleted elsewhere takes the page back.
 */
export default function SpacePage() {
  const router = useRouter();
  const boot = useBoot();
  const edit = useEditSpaces();
  const { id } = useLocalSearchParams<{ id: string }>();
  const spaces = boot?.settings.spaces ?? [];
  const index = spaces.findIndex((s) => s.id === id);
  const space = spaces[index] ?? null;
  const gone = boot !== null && space === null;
  useEffect(() => {
    if (gone && router.canGoBack()) router.back();
  }, [gone, router]);
  if (!boot || !space) return <Loading label={t("settings.spaces.title")} />;
  const quietly = (run: Promise<unknown>) => void run.catch((e: unknown) => snack.error(errorText(e)));
  const move = (to: number) => quietly(edit({ kind: "move", id: space.id, to }));
  const remove = () =>
    Alert.alert(t("settings.spaces.delete", { name: space.name }), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("settings.spaces.deleteButton"),
        style: "destructive",
        onPress: () =>
          void edit({ kind: "delete", id: space.id }).then(
            (r) => r.space && snack.show(t("settings.spaces.deleted", { name: r.space.name }), () => edit({ kind: "restore", space: r.space!, index: r.index })),
            (e: unknown) => snack.error(errorText(e)),
          ),
      },
    ]);
  return (
    <>
      <Stack.Screen options={{ title: space.name }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
        <Section title={t("settings.spaces.name")}>
          <CommitField key={space.id} first initial={space.name} maxLength={SPACE_NAME_MAX} label={t("settings.spaces.name")} empty={t("space.errors.nameEmpty")} save={(name) => edit({ kind: "rename", id: space.id, name })} />
        </Section>
        <Section title={t("settings.spaces.accounts", { name: space.name })}>
          {boot.accounts.map((a, i) => {
            const on = space.accounts.includes(a.id);
            return <Row key={a.id} first={i === 0} label={a.email} accessory={{ kind: "check", on, many: true }} onPress={() => quietly(edit({ kind: "account", id: space.id, accountId: a.id, on: !on }))} />;
          })}
        </Section>
        <Section title={t("settings.categories.order")} note={t("mobile.spaces.order", { position: formatNumber(index + 1), total: formatNumber(spaces.length) })}>
          <Row first label={t("settings.categories.moveUp")} hint={t("settings.spaces.moveUp", { name: space.name })} onPress={index > 0 ? () => move(index - 1) : undefined} />
          <Row first={false} label={t("settings.categories.moveDown")} hint={t("settings.spaces.moveDown", { name: space.name })} onPress={index < spaces.length - 1 ? () => move(index + 1) : undefined} />
        </Section>
        <Section>
          <Row first label={t("settings.spaces.delete", { name: space.name })} tone="danger" onPress={remove} />
        </Section>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({ page: { paddingBottom: 40 } });
