import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { useSyncExternalStore } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { feedbackRecord } from "../../host/feedback-record";
import { uiSounds } from "../../host/ui-sounds";
import { BACK_SOUNDS, OPEN_SOUNDS, type BackSound, type OpenSound } from "../../lib/feedback";
import { Row, Section } from "../../ui/grouped";

const OPEN_WORD = { bubble: "mobile.sound.bubble", marimba: "mobile.sound.marimba", glass: "mobile.sound.glass", felt: "mobile.sound.felt", air: "mobile.sound.air" } as const satisfies Record<OpenSound, string>;
const BACK_WORD = { bubble: "mobile.sound.bubble", marimba: "mobile.sound.marimba", wood: "mobile.sound.wood", felt: "mobile.sound.felt", air: "mobile.sound.air" } as const satisfies Record<BackSound, string>;

/**
 * Settings → Sounds & Haptics (plan 437 §10): this phone's own (both its mailboxes; never synced). Haptics and Sounds
 * switches, and while Sounds is on, the sound for opening an email and for going back, five each: a tap chooses one and
 * plays it (the chosen one too, to hear it again). A change shows at once and is kept on the phone (`feedback.json`).
 */
export default function Sounds() {
  const f = useSyncExternalStore(feedbackRecord.subscribe, feedbackRecord.get);
  return (
    <>
      <Stack.Screen options={{ title: t("mobile.sounds.title") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        <Section note={t("mobile.sounds.note")}>
          <Row first label={t("mobile.sounds.haptics")} accessory={{ kind: "switch", on: f.haptics, onChange: (haptics) => feedbackRecord.change({ haptics }) }} />
          <Row first={false} label={t("mobile.sounds.sounds")} accessory={{ kind: "switch", on: f.sounds, onChange: (sounds) => feedbackRecord.change({ sounds }) }} />
        </Section>
        {f.sounds && (
          <>
            <Section title={t("mobile.sounds.open")}>
              {OPEN_SOUNDS.map((s, i) => (
                <Row
                  key={s}
                  first={i === 0}
                  label={t(OPEN_WORD[s])}
                  accessory={{ kind: "check", on: f.open === s }}
                  onPress={() => {
                    feedbackRecord.change({ open: s });
                    uiSounds.open(s);
                  }}
                />
              ))}
            </Section>
            <Section title={t("mobile.sounds.back")}>
              {BACK_SOUNDS.map((s, i) => (
                <Row
                  key={s}
                  first={i === 0}
                  label={t(BACK_WORD[s])}
                  accessory={{ kind: "check", on: f.back === s }}
                  onPress={() => {
                    feedbackRecord.change({ back: s });
                    uiSounds.back(s);
                  }}
                />
              ))}
            </Section>
          </>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({ page: { paddingBottom: 40 } });
