import type { SettingsChange } from "@terno/client/boot";
import { onboardingSample } from "@terno/client/onboarding-sample";
import { swipeActs, swipeChoice } from "@terno/client/thread-actions";
import { PHONE_SWIPE_ACTS, type PhoneSwipeAct } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import { Stack } from "expo-router";
import { useMemo } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useBoot, useChangeSettings } from "../../lib/boot";
import { usePalette } from "../../theme";
import { Row, Section } from "../../ui/grouped";
import { Loading } from "../../ui/kit";
import { snack } from "../../ui/snack-store";
import { SwipeOpenStill } from "../../ui/swipe-row";
import { swipeLook, ThreadRowStill } from "../../ui/thread-row";

/**
 * Settings → Swipes (plan 455): what a conversation's swipe does each way, the phone's own. Each way: a
 * picture of a row resting open that way (the act's button, with More beside a left swipe's, as a short swipe leaves it),
 * then the choices: Read, Archive, Delete, Star, None (each a toggle where it can be), and what that way does in What matters,
 * which isn't this setting's (Done right, Later left: `FeedRow`). A tap shows at once and is put back if it can't
 * be saved (the live bootstrap's `changeSettings`). The pictures are hidden from VoiceOver; each choice is named with its
 * way, since both groups hold the same words (Codex's critique, 12).
 */
export default function Swipes() {
  const boot = useBoot();
  const save = useChangeSettings();
  if (!boot) {
    return (
      <>
        <Stack.Screen options={{ title: t("mobile.swipes.title") }} />
        <Loading label={t("mobile.swipes.title")} />
      </>
    );
  }
  const s = boot.settings;
  const change = (patch: SettingsChange) =>
    void save(patch).then((ok) => {
      if (!ok) snack.error(t("mobile.settings.saveFailed"));
    });
  const ways = { right: swipeChoice(s.phoneSwipeRight, "right"), left: swipeChoice(s.phoneSwipeLeft, "left") };
  return (
    <>
      <Stack.Screen options={{ title: t("mobile.swipes.title") }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
        {WAYS.map(({ way, key, title, matters }) => (
          <Section key={way} title={t(title)} note={s.hideAi ? undefined : t(matters)}>
            <SwipePicture way={way} ways={ways} preview={s.phonePreviewLines} sender={s.phoneSenderLine} />
            {PHONE_SWIPE_ACTS.map((choice) => (
              <Row key={choice} first={false} label={t(CHOICE_WORD[choice])} name={t("mobile.swipes.choice", { way: t(title), choice: t(CHOICE_WORD[choice]) })} accessory={{ kind: "check", on: ways[way] === choice }} onPress={() => change({ [key]: choice })} />
            ))}
          </Section>
        ))}
        {/* both ways': how a swipe goes, and what Archive and Delete do where they can't (Codex's code review, 2) */}
        <Section note={`${t("mobile.swipes.how")} ${t("mobile.swipes.places")}`} />
      </ScrollView>
    </>
  );
}

/** right is the row's leading side, left its trailing one */
const WAYS = [
  { way: "right", key: "phoneSwipeRight", title: "mobile.swipes.right", matters: "mobile.swipes.rightInMatters" },
  { way: "left", key: "phoneSwipeLeft", title: "mobile.swipes.left", matters: "mobile.swipes.leftInMatters" },
] as const;

const CHOICE_WORD = { read: "mobile.swipes.read", archive: "actions.archive", trash: "actions.trash", star: "mobile.swipes.star", none: "mobile.swipes.none" } as const satisfies Record<PhoneSwipeAct, string>;

/**
 * the sample mailbox's unread row, open the way it swipes, with the button the choice gives it there (none: at rest), on
 * the list's ground, so the room it opens is the list's and not the group's (dark mode showed a seam)
 */
function SwipePicture({ way, ways, preview, sender }: { way: "right" | "left"; ways: { right: PhoneSwipeAct; left: PhoneSwipeAct }; preview: 0 | 1 | 2; sender: "above" | "below" }) {
  const p = usePalette();
  const thread = useMemo(() => onboardingSample().inbox.find((x) => x.unread) ?? onboardingSample().inbox[0]!, []);
  const acts = swipeActs(thread, ways);
  const action = way === "right" ? acts.leading : acts.trailing;
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.picture, { backgroundColor: p.bg }]}>
      <SwipeOpenStill side={way === "right" ? 1 : -1} act={action && swipeLook(thread, action, p)} more={way === "left" ? p.swipe.more : null}>
        <ThreadRowStill thread={thread} first preview={preview} sender={sender} />
      </SwipeOpenStill>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  picture: { overflow: "hidden" },
});
