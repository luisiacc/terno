import { ageLabel } from "@terno/client/storage-view";
import { STORAGE_AGES } from "@terno/core";
import { t } from "@terno/i18n";
import { Stack, useRouter } from "expo-router";
import { useSyncExternalStore } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { storageJob } from "../../lib/storage-job";
import { Row, Section } from "../../ui/grouped";

/** Storage → Older Than (plan 383 §4): the ages Free up space offers; a choice takes you back to see what it removes */
export default function StorageAge() {
  const router = useRouter();
  const job = useSyncExternalStore(storageJob.subscribe, storageJob.get);
  return (
    <>
      <Stack.Screen options={{ title: t("mobile.storage.olderThan") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        <Section>
          {STORAGE_AGES.map((d, i) => (
            <Row
              key={d}
              first={i === 0}
              label={ageLabel(d)}
              accessory={{ kind: "check", on: job.age === d }}
              onPress={() => {
                storageJob.setAge(d);
                if (router.canGoBack()) router.back();
              }}
            />
          ))}
        </Section>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({ page: { paddingBottom: 40 } });
