import { aiHidden } from "@terno/client/ai-offer";
import type { SettingsChange } from "@terno/client/boot";
import { onboardingSample } from "@terno/client/onboarding-sample";
import { PHONE_SENDER_LINES, PREVIEW_LINES, type PhoneSenderLine, type PreviewLines } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { useMemo } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useClient } from "../../client-context";
import { useBoot, useChangeSettings } from "../../lib/boot";
import { usePalette } from "../../theme";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";
import { listGround } from "../../ui/list-look";
import { snack } from "../../ui/snack-store";
import { ThreadRowStill } from "../../ui/thread-row";

/**
 * Settings → Appearance (plan 454): how the phone shows your mail, gathered from General where the desktop has them under
 * Appearance. List: a live picture of two rows, then cards or rows (the phone's own, off by default); the sender line's
 * place (plan 427) and the preview's lines (plan 423), which the picture redraws as either is chosen; HTML mail in dark
 * (Match theme or Always paper); Fun mode (plan 530), while there is a What matters to glow; website icons (plan 445), where the build can fetch them, and forgetting the saved ones.
 * Each change shows at once and is put back if it can't be saved (the live bootstrap's `changeSettings`).
 */
export default function Appearance() {
  const boot = useBoot();
  const client = useClient();
  const save = useChangeSettings();
  if (!boot) {
    return (
      <>
        <Stack.Screen options={{ title: t("settings.tab.appearance") }} />
        <Loading label={t("settings.tab.appearance")} />
      </>
    );
  }
  const s = boot.settings;
  const forgetIcons = () =>
    void client.call("icons.forget", {}).then(
      () => snack.show(t("settings.appearance.forgetIcons.done")),
      (error: unknown) => snack.error(error instanceof Error ? error.message : String(error)),
    );
  const change = (patch: SettingsChange) =>
    void save(patch).then((ok) => {
      if (!ok) snack.error(t("mobile.settings.saveFailed"));
    });
  return (
    <>
      <Stack.Screen options={{ title: t("settings.tab.appearance") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        <Section title={t("mobile.settings.list")} note={t("mobile.settings.list.note")}>
          <ListPreview preview={s.phonePreviewLines} sender={s.phoneSenderLine} cards={s.phoneListCards} />
          <Row first={false} label={t("mobile.settings.cards")} lines={[{ text: t("mobile.settings.cards.hint") }]} accessory={{ kind: "switch", on: s.phoneListCards, onChange: (phoneListCards) => change({ phoneListCards }) }} />
        </Section>
        {/* plan 530: only What matters glows, and Hide AI (plan 505) takes it away; the choice is kept */}
        {!aiHidden(boot) && (
          <Section note={t("mobile.settings.fun.hint")}>
            <Row first label={t("mobile.settings.fun")} accessory={{ kind: "switch", on: s.phoneFunMode, onChange: (phoneFunMode) => change({ phoneFunMode }) }} />
          </Section>
        )}
        <Section title={t("mobile.settings.sender")}>
          {PHONE_SENDER_LINES.map((place, i) => (
            <Row key={place} first={i === 0} label={t(SENDER_WORD[place])} accessory={{ kind: "check", on: s.phoneSenderLine === place }} onPress={() => change({ phoneSenderLine: place })} />
          ))}
        </Section>
        <Section title={t("settings.appearance.preview")} note={t("settings.appearance.preview.hint")}>
          {PREVIEW_LINES.map((n, i) => (
            <Row key={n} first={i === 0} label={t(PREVIEW_WORD[n])} accessory={{ kind: "check", on: s.phonePreviewLines === n }} onPress={() => change({ phonePreviewLines: n })} />
          ))}
        </Section>
        <Section title={t("settings.appearance.htmlMail")} note={t("settings.appearance.htmlMail.hint")}>
          <Row first label={t("settings.appearance.htmlMail.auto")} accessory={{ kind: "check", on: s.htmlMailAppearance === "auto" }} onPress={() => change({ htmlMailAppearance: "auto" })} />
          <Row first={false} label={t("settings.appearance.htmlMail.paper")} accessory={{ kind: "check", on: s.htmlMailAppearance === "paper" }} onPress={() => change({ htmlMailAppearance: "paper" })} />
        </Section>
        {/* plan 445: website icons for senders, where this build can fetch them; the switch is this phone's own */}
        {boot.host.capabilities.siteIcons && (
          <Section note={t("settings.appearance.siteIcons.hint")}>
            <Row first label={t("settings.appearance.siteIcons")} accessory={{ kind: "switch", on: s.senderIcons, onChange: (senderIcons) => change({ senderIcons }) }} />
            <Row first={false} label={t("settings.appearance.forgetIcons")} tone="accent" onPress={forgetIcons} />
          </Section>
        )}
      </ScrollView>
    </>
  );
}

/**
 * Plan 427: two of the sample mailbox's rows (one unread, one read) drawn as the lists draw them, with the choices as they
 * stand: a tap below shows at once (the bootstrap's change is optimistic). Plan 454: as cards on the lists' canvas when
 * cards are on. A picture: VoiceOver hears the choices instead.
 */
function ListPreview({ preview, sender, cards }: { preview: PreviewLines; sender: PhoneSenderLine; cards: boolean }) {
  const p = usePalette();
  const rows = useMemo(() => {
    const inbox = onboardingSample().inbox;
    return [inbox.find((x) => x.unread), inbox.find((x) => !x.unread)].filter((x) => x !== undefined);
  }, []);
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={cards ? [styles.cards, { backgroundColor: listGround(p, cards) }] : undefined}>
      {rows.map((thread, i) => (
        <ThreadRowStill key={thread.id} thread={thread} first={i === 0} preview={preview} sender={sender} card={cards} cardMargin={PREVIEW_MARGIN} />
      ))}
    </View>
  );
}

/** the picture's cards inside their group, whose own edge stands for the screen's: less than a list's gutter, so the text
 * isn't pushed far in (Codex's critique, 2) */
const PREVIEW_MARGIN = 12;

const SENDER_WORD = { above: "mobile.settings.sender.above", below: "mobile.settings.sender.below" } as const satisfies Record<PhoneSenderLine, string>;

/** the desktop's words for each choice (plan 187's Select) */
const PREVIEW_WORD = { 0: "settings.appearance.preview.none", 1: "settings.appearance.preview.one", 2: "settings.appearance.preview.two" } as const;

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  // the cards' page inside the group: the same room over the first card as round its sides (each brings 8 under it)
  cards: { paddingTop: 12, paddingBottom: 4 },
});
