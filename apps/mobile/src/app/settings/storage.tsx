import { ageLabel, amountText, mailShares, removableIn, selectedAmount, STORAGE_COLOR } from "@terno/client/storage-view";
import { windowLabel } from "@terno/client/sync-window";
import { formatBytes, viewLabel } from "@terno/client/format";
import { REMOVABLE_BUCKETS, STORAGE_BUCKETS, type StorageReport } from "@terno/core";
import { formatList, t } from "@terno/i18n";
import { Stack, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Alert, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { useClient } from "../../client-context";
import { useBoot } from "../../lib/boot";
import { thisDevice } from "../../lib/settings";
import { clearAiData, storageJob, type Removed, type ToRemove } from "../../lib/storage-job";
import { markOf, usePalette } from "../../theme";
import { Row, Section } from "../../ui/grouped";
import { snack } from "../../ui/snack-store";
import { type } from "../../ui/type";

/**
 * Settings → Storage (plan 383 §4, the desktop's plan 69): what Terno keeps on this phone, by the views the person knows;
 * how far back it downloads; removing its copy of old conversations (the mail server keeps its own); and the AI's data.
 * Read when the page opens and after each removal; nothing polls. A removal outlives the page (`storageJob`).
 */
export default function Storage() {
  const p = usePalette();
  const router = useRouter();
  const client = useClient();
  const boot = useBoot();
  const device = thisDevice(Platform.OS);
  const job = useSyncExternalStore(storageJob.subscribe, storageJob.get);
  const removing = storageJob.removingIn(client);
  const [report, setReport] = useState<StorageReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** the latest ask: an older answer that arrives after it is dropped */
  const asked = useRef(0);
  const load = useCallback(async () => {
    const mine = ++asked.current;
    setError(null);
    try {
      const r = await client.call("storage.report", {});
      if (mine === asked.current) setReport(r);
    } catch (e) {
      if (mine === asked.current) setError(e instanceof Error ? e.message : String(e));
    }
  }, [client]);
  // on open, and again after every removal (this page's or one started before it opened)
  useEffect(() => {
    void load();
  }, [load, job.finished]);

  const selected = selectedAmount(report, job.picked, job.age);
  // the confirmation says what's there when it's asked, and the removal is what it said (`confirmRemove`)
  const ask = ({ buckets, age, amount }: ToRemove) =>
    new Promise<boolean>((answer) =>
      Alert.alert(t("storage.confirm.title", { count: amount.threads, device }), t("storage.confirm.body", { views: formatList(buckets.map(viewLabel)), age: ageLabel(age), size: formatBytes(amount.bytes) }), [
        { text: t("common.cancel"), style: "cancel", onPress: () => answer(false) },
        { text: t("storage.confirm.action"), style: "destructive", onPress: () => answer(true) },
      ], { cancelable: true, onDismiss: () => answer(false) }),
    );
  const said = (r: Removed) => (r.error ? snack.error(r.text) : snack.show(r.text));
  const remove = () => void storageJob.confirmRemove(client, device, ask, said);
  // what it deletes, all of it: Ask's conversations and the answers shared with the other devices too (Astra's review 5)
  const clearAi = () =>
    Alert.alert(t("mobile.storage.clearAiConfirm", { device }), t("mobile.storage.clearAiBody", { device }), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("storage.clearAi.button"),
        style: "destructive",
        onPress: () =>
          void clearAiData(client).then(
            ({ pending }) => snack.show(pending ? t("storage.clearAi.donePending", { device }) : t("storage.clearAi.done")),
            (e: unknown) => snack.error(t("mobile.storage.clearAiFailed", { error: e instanceof Error ? e.message : String(e) })),
          ),
      },
    ]);

  return (
    <>
      <Stack.Screen options={{ title: t("settings.tab.storage") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        {error ? (
          <Section note={t("storage.error", { message: error })}>
            <Row first label={t("storage.retry")} tone="accent" onPress={() => void load()} />
          </Section>
        ) : (
          <>
            <Usage report={report} device={device} />
            <Section title={t("storage.byMailbox")} note={t("storage.byMailbox.footer")}>
              {STORAGE_BUCKETS.map((b, i) => {
                const r = report?.buckets.find((x) => x.bucket === b);
                return <Row key={b} first={i === 0} lead={<View style={[styles.dot, { backgroundColor: markOf(p, STORAGE_COLOR[b]) }]} />} label={viewLabel(b)} lines={[{ text: r ? t("common.conversations", { count: r.threads }) : "…" }]} value={r ? t("storage.about", { size: formatBytes(r.bytes) }) : undefined} />;
              })}
            </Section>
          </>
        )}
        {boot && (
          <Section note={t("mobile.storage.windowNote", { device })}>
            <Row first label={t("account.window.label")} value={windowLabel(boot.settings.syncWindowDays)} accessory={{ kind: "next" }} onPress={() => router.push("/settings/sync-window" as Href)} />
          </Section>
        )}
        <Section title={t("storage.free")} note={t("storage.footer", { device })}>
          <Row first label={t("mobile.storage.olderThan")} value={ageLabel(job.age)} accessory={{ kind: "next" }} disabled={removing} onPress={() => router.push("/settings/storage-age" as Href)} />
          {REMOVABLE_BUCKETS.map((b) => {
            const a = removableIn(report, b, job.age);
            return <Row key={b} first={false} label={viewLabel(b)} lines={[{ text: !a ? "…" : a.threads ? amountText(a) : t("storage.nothingOld") }]} accessory={{ kind: "check", on: job.picked.has(b), many: true }} disabled={removing} onPress={() => storageJob.toggle(b)} />;
          })}
          <Row
            first={false}
            label={removing ? t("storage.removing", { percent: job.percent }) : selected.threads ? t("mobile.storage.removeCount", { conversations: t("common.conversations", { count: selected.threads }) }) : t("storage.choose")}
            value={!removing && selected.threads ? t("storage.about", { size: formatBytes(selected.bytes) }) : undefined}
            tone="danger"
            disabled={removing || !report || !selected.threads}
            onPress={remove}
          />
        </Section>
        <Section title={t("storage.clearAi")} note={t("storage.clearAi.hint", { device })}>
          <Row first label={t("storage.clearAi.button")} tone="danger" onPress={clearAi} />
        </Section>
      </ScrollView>
    </>
  );
}

/** The size Terno takes here, and the mail's share of it by view: a picture whose words say the same */
function Usage({ report, device }: { report: StorageReport | null; device: string }) {
  const p = usePalette();
  const { total, shown } = mailShares(report);
  const free = report?.disk?.free ?? 0;
  return (
    <View style={styles.usage}>
      <View accessible style={styles.usageWords}>
        <Text style={[type.title, { color: p.ink }]}>{report ? formatBytes(report.disk?.bytes ?? total) : "…"}</Text>
        <Text style={[type.subhead, { color: p.ink2 }]}>{t("storage.used", { device })}</Text>
        {report && free > 0 ? <Text style={[type.footnote, { color: p.ink2 }]}>{t("storage.reusable", { size: formatBytes(free) })}</Text> : null}
        {report && !total ? <Text style={[type.footnote, { color: p.ink2 }]}>{t("storage.empty", { device })}</Text> : null}
      </View>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={report ? t("storage.bar", { summary: formatList(shown.map((b) => t("storage.barItem", { view: viewLabel(b.bucket), size: formatBytes(b.bytes) }))) }) : undefined}
        style={[styles.bar, { backgroundColor: p.fill }]}
      >
        {total > 0 && shown.map((b) => <View key={b.bucket} style={{ flexGrow: b.bytes, flexBasis: 0, minWidth: 4, backgroundColor: markOf(p, STORAGE_COLOR[b.bucket]) }} />)}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  usage: { marginHorizontal: 32, marginTop: 16, gap: 12 },
  usageWords: { gap: 2 },
  bar: { height: 8, borderRadius: 4, overflow: "hidden", flexDirection: "row", gap: 2 },
  dot: { width: 10, height: 10, borderRadius: 5 },
});
