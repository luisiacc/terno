import { categoryNoteOffered, categoryNoteRead } from "@terno/client/ai-offer";
import { reorderedBy } from "@terno/client/categories";
import { COLOR_LABEL } from "@terno/client/color-labels";
import { CATEGORY_COLORS, CATEGORY_AI_NOTE_MAX, categoryColor, type CategoryColor } from "@terno/core";
import { formatNumber, t } from "@terno/i18n";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useClient } from "../../client-context";
import { useBoot, useCounts } from "../../lib/boot";
import { useRpc } from "../../lib/use-rpc";
import { markOf, usePalette } from "../../theme";
import { CommitField } from "../../ui/commit-field";
import { Row, Section } from "../../ui/grouped";
import { Icon } from "../../ui/icon";
import { Loading, ripple } from "../../ui/kit";
import { snack } from "../../ui/snack-store";
import { statsLine } from "../../lib/category-stats";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Settings → Categories → a category (plan 382 §2): its name and color, Show in Inbox (with an Undo), Add automatically,
 * what the AI is told goes here, its place in the order, and Delete after the system's confirm. A name or note is saved
 * when you're done with it (Done, or leaving the field); one that can't be saved stays as typed, with why under it
 * (Neon's review, 11). A category deleted elsewhere takes the page back.
 */
export default function CategoryPage() {
  const router = useRouter();
  const client = useClient();
  const boot = useBoot();
  const counts = useCounts();
  const { id } = useLocalSearchParams<{ id: string }>();
  const category = boot?.categories.find((c) => String(c.id) === id) ?? null;
  const stats = useRpc("categorize.stats", {}, ["categories", "counts"]).data;

  const gone = boot !== null && category === null;
  useEffect(() => {
    if (gone && router.canGoBack()) router.back();
  }, [gone, router]);
  if (!boot || !category) return <Loading label={t("settings.tab.categories")} />;

  const s = boot.settings;
  const update = (patch: { name?: string; color?: CategoryColor; autoApply?: boolean; showInInbox?: boolean; aiNote?: string | null }) => client.call("categories.update", { id: category.id, ...patch });
  const quietly = (patch: Parameters<typeof update>[0]) => void update(patch).catch((e: unknown) => snack.error(t("mobile.categories.saveFailed", { error: errorText(e) })));

  const setShown = async (show: boolean) => {
    try {
      await update({ showInInbox: show });
    } catch (error) {
      return snack.error(t("category.inboxFailed", { error: errorText(error) }));
    }
    snack.show(t(show ? "category.shownInInbox" : "category.hiddenFromInbox", { category: category.name }), () => update({ showInInbox: !show }));
  };
  const index = boot.categories.findIndex((c) => c.id === category.id);
  const move = (by: -1 | 1) => {
    const ids = reorderedBy(boot.categories, category.id, by);
    if (ids) void client.call("categories.reorder", { ids }).catch((e: unknown) => snack.error(t("mobile.categories.saveFailed", { error: errorText(e) })));
  };
  const remove = () =>
    Alert.alert(t("settings.categories.delete.title", { name: category.name }), t("settings.categories.delete.description"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("settings.categories.delete.confirm"),
        style: "destructive",
        onPress: () =>
          void client.call("categories.delete", { id: category.id }).then(
            () => snack.show(t("settings.categories.deleted", { name: category.name })),
            (e: unknown) => snack.error(t("mobile.categories.saveFailed", { error: errorText(e) })),
          ),
      },
    ]);
  const offer = { devAi: boot.devAi ?? null, settings: s, accounts: boot.accounts };
  const noteOffered = categoryNoteOffered(offer);
  const noteOff = !noteOffered ? null : categoryNoteRead(offer) ? null : s.autoCategorize === "off" ? t("category.aiNote.off.smart") : t("category.aiNote.off.askAi");
  const line = statsLine(stats?.find((x) => x.categoryId === category.id), counts?.categorySuggestions[category.id] ?? 0);

  return (
    <>
      <Stack.Screen options={{ title: category.name }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
        <Section title={t("mobile.categories.name")} note={line?.text}>
          <CommitField key={`name-${category.id}`} first initial={category.name} maxLength={60} label={t("mobile.categories.name")} empty={t("mobile.categories.nameEmpty")} save={(name) => update({ name })} />
        </Section>
        <Section title={t("mobile.categories.color")}>
          <ColorChoice value={categoryColor(category.color)} onChange={(color) => quietly({ color })} />
        </Section>
        <Section note={t("settings.categories.showInInbox.hint")}>
          <Row first label={t("settings.categories.showInInbox")} accessory={{ kind: "switch", on: category.showInInbox, onChange: (on) => void setShown(on) }} />
        </Section>
        <Section note={s.autoCategorize === "auto" ? t("settings.categories.footer.auto") : t("settings.categories.autoAdd.off")}>
          <Row first label={t("settings.categories.autoAdd")} accessory={{ kind: "switch", on: category.autoApply, disabled: s.autoCategorize !== "auto", onChange: (autoApply) => quietly({ autoApply }) }} />
        </Section>
        {noteOffered && (
          <Section title={t("category.aiNote.title", { name: category.name })} note={noteOff ?? t("category.aiNote.hint")}>
            <CommitField
              key={`note-${category.id}`}
              first
              multiline
              initial={category.aiNote ?? ""}
              maxLength={CATEGORY_AI_NOTE_MAX}
              label={t("category.aiNote.label")}
              placeholder={t("category.aiNote.placeholder")}
              save={(note) => update({ aiNote: note || null })}
              said={(note) => t(note ? "category.aiNote.saved" : "category.aiNote.removed", { category: category.name })}
            />
          </Section>
        )}
        <Section title={t("settings.categories.order")} note={t("mobile.categories.order.hint", { position: formatNumber(index + 1), total: formatNumber(boot.categories.length) })}>
          <Row first label={t("settings.categories.moveUp")} hint={t("settings.categories.moveUpNamed", { name: category.name })} onPress={index > 0 ? () => move(-1) : undefined} />
          <Row first={false} label={t("settings.categories.moveDown")} hint={t("settings.categories.moveDownNamed", { name: category.name })} onPress={index < boot.categories.length - 1 ? () => move(1) : undefined} />
        </Section>
        <Section note={t("settings.categories.delete.hint")}>
          <Row first label={t("settings.categories.delete")} tone="danger" onPress={remove} />
        </Section>
      </ScrollView>
    </>
  );
}

/** The palette's colors as a radio group, each named for the screen reader, 44 pt to press (Neon's review, 11) */
function ColorChoice({ value, onChange }: { value: CategoryColor; onChange: (c: CategoryColor) => void }) {
  const p = usePalette();
  return (
    <View accessibilityRole="radiogroup" style={styles.colors}>
      {CATEGORY_COLORS.map((c) => (
        <Pressable {...ripple(p, "icon")} key={c} accessibilityRole="radio" accessibilityLabel={t(COLOR_LABEL[c])} accessibilityState={{ checked: c === value }} onPress={() => c !== value && onChange(c)} style={styles.swatch} hitSlop={2}>
          <View style={[styles.circle, { backgroundColor: markOf(p, c) }]}>{c === value && <Icon name="check" size={14} color={p.cell} />}</View>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  colors: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", paddingHorizontal: 12, paddingVertical: 8 },
  swatch: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  circle: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
});
