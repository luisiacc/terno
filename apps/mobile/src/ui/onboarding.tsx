import { onboardingSample, type OnboardingSample } from "@terno/client/onboarding-sample";
import { t } from "@terno/i18n";
import { useRouter, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type AccessibilityActionEvent, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { appStore } from "../../modules/terno-iap";
import { onboardingRecord } from "../host/onboarding-record";
import { useBoot } from "../lib/boot";
import { useSetupAsks } from "../lib/notify-turn-on";
import { useMailbox, useSwitchMailbox } from "../lib/mailbox-context";
import { metrics, usePalette } from "../theme";
import { AskReel } from "./ask-reel";
import { BrandMark } from "./brand-mark";
import { ConnectChoices } from "./connect-choices";
import { ripple, showsPressed } from "./kit";
import { MattersReel } from "./matters-reel";
import { useOnboardingFlow } from "./onboarding-flow";
import { CloseButton } from "./onboarding-stack";
import { PrimaryButton } from "./primary-button";
import { useReduceMotion } from "./reduce-motion";
import { ThreadRowStill } from "./thread-row";
import { type } from "./type";
import { useShown } from "../lib/use-shown";

/** Terno, What matters, Ask */
const PAGES = 3;

/**
 * Plan 386's intro: three pages, swiped or stepped with Continue (page 1, Terno; page 2, What matters; page 3, Ask: plan
 * 497), each a preview of the real rows over its words, pages 2 and 3 playing theirs as they come into view. Skip (page 1)
 * goes on to Add your mail; page 3's Continue to the Terno Pro step where the App Store offers it (§3, `offersPro`, read as it's pressed) and the step hasn't already handed a purchase off, otherwise to
 * Add your mail, by the notifications step while they're unanswered (plan 540; Skip leaves that to the pop-up). With Reduce Motion, Continue changes the page without moving it. The intro's seen (Skip, or the last
 * page finished: plan 386, Astra's review 6) is noted in Welcome's flow only; Show Setup Again's preview (plan 400) notes
 * nothing and has Close at the bar's start.
 */
export function IntroPager() {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const boot = useBoot();
  const reduced = useReduceMotion();
  const flow = useOnboardingFlow();
  const asks = useSetupAsks(flow.way.preview);
  const introSeen = () => flow.note({ introSeen: true });
  const { width, height, fontScale } = useWindowDimensions();
  const scroller = useRef<ScrollViewInstance>(null);
  const [page, setPage] = useState(0);
  // the page actually in view (the offset at a page's edge), not where Continue is taking it: a page's reel starts once the
  // page is there, swiped or stepped, and stops as a drag leaves it (Astra's review of plan 398, 1)
  const [inView, setInViewState] = useState(0);
  // what the page last said is in view: a drag's events between two edges change nothing, so they render nothing; the
  // state changes only as the offset reaches or leaves a page's edge (plan 400, Astra's review, 19)
  const seen = useRef(inView);
  const setInView = (n: number) => {
    if (seen.current === n) return;
    seen.current = n;
    setInViewState(n);
  };
  // the furthest page the pages have moved toward: its reel is built then, not as the app opens (Astra's code review of
  // plan 398, 9)
  const [neared, setNeared] = useState(0);
  const shown = useShown();
  // built once as the pages open: their dates don't move while they show
  const [sample] = useState(onboardingSample);
  // a small phone or large text: page 1 has two rows and page 2 its three without the card, so the words keep their room
  // (at accessibility sizes the pages scroll)
  const roomy = height >= 700 && fontScale <= 1.3;
  // past it a playing page wouldn't fit the screen: pages 2 and 3 are there finished, to scroll
  const finished = fontScale > 1.3;
  // the pages' height in view
  const [view, setView] = useState(height);

  // scrollTo alone moves the pages: a render never writes the offset, so the slide runs to its end (Astra's code review, 4);
  // `page` follows for the dots and what VoiceOver reads
  const goTo = (n: number) => {
    const next = Math.max(0, Math.min(PAGES - 1, n));
    scroller.current?.scrollTo({ x: next * width, animated: !reduced });
    setPage(next);
    if (next > neared) setNeared(next);
    if (reduced) setInView(next);
  };
  // a new width (a rotation, Split View) leaves the offset between pages: put the page back, without a slide, and say
  // which is in view (no scroll event follows a programmatic jump) (Astra's code review of plan 398, 7)
  const pageNow = useRef(page);
  const laidWidth = useRef(width);
  useEffect(() => {
    pageNow.current = page;
  }, [page]);
  useEffect(() => {
    if (laidWidth.current === width) return;
    laidWidth.current = width;
    scroller.current?.scrollTo({ x: pageNow.current * width, animated: false });
    setInView(pageNow.current);
  }, [width]);
  const onward = () => {
    introSeen();
    const { proHandedOff } = onboardingRecord.read();
    router.push(flow.way.route(flow.way.offerPro(boot?.plan, { storeKit: !!appStore, proHandedOff, aiHidden: boot?.settings.hideAi === true }) ? "pro" : asks ? "notify" : "add-mail") as Href);
  };
  const settled = (e: NativeSyntheticEvent<NativeScrollEvent>) => setPage(Math.round(e.nativeEvent.contentOffset.x / width));
  const scrolled = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const x = e.nativeEvent.contentOffset.x;
    const toward = Math.min(PAGES - 1, Math.ceil(x / width));
    if (toward > neared) setNeared(toward);
    const near = Math.round(x / width);
    setInView(Math.abs(x - near * width) < 1 ? near : -1);
  };
  const adjust = (e: AccessibilityActionEvent) => goTo(page + (e.nativeEvent.actionName === "increment" ? 1 : -1));
  const top = insets.top + 52;
  const pageStyle = { width, paddingTop: top };

  return (
    <View style={[styles.screen, { backgroundColor: p.bg }]}>
      <ScrollView
        ref={scroller}
        onLayout={(e) => setView(e.nativeEvent.layout.height)}
        horizontal
        pagingEnabled
        bounces={false}
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={settled}
        onScroll={scrolled}
        scrollEventThrottle={16}
        style={styles.screen}
      >
        <ScrollView style={pageStyle} contentContainerStyle={styles.page} accessibilityElementsHidden={page !== 0} importantForAccessibility={page !== 0 ? "no-hide-descendants" : "auto"}>
          <InboxPreview sample={sample} rows={roomy ? 3 : 2} />
          <View style={styles.words}>
            <BrandMark size={56} />
            {/* i18n-ignore: the product's name */}
            <Text accessibilityRole="header" style={[type.largeTitle, styles.center, { color: p.ink }]}>Terno</Text>
            <Text lineBreakStrategyIOS="push-out" style={[type.body, styles.center, { color: p.ink2 }]}>{t("mobile.onboarding.intro.lede")}</Text>
          </View>
        </ScrollView>
        <ScrollView style={pageStyle} contentContainerStyle={styles.page} accessibilityElementsHidden={page !== 1} importantForAccessibility={page !== 1 ? "no-hide-descendants" : "auto"}>
          {/* plan 497: the picture, then its words, on one clock */}
          <MattersReel sample={sample} card={roomy} room={view - top} finished={finished} playing={inView === 1 && shown} armed={neared >= 1} />
        </ScrollView>
        <ScrollView style={pageStyle} contentContainerStyle={[styles.page, !roomy && styles.pageCompact]} accessibilityElementsHidden={page !== 2} importantForAccessibility={page !== 2 ? "no-hide-descendants" : "auto"}>
          <AskReel sample={sample} compact={!roomy} finished={finished} playing={inView === 2 && shown} armed={neared >= 2} />
        </ScrollView>
      </ScrollView>
      {page === 0 ? (
        <Pressable
          {...ripple(p, "icon")}
          accessibilityRole="button"
          onPress={() => {
            introSeen();
            router.push(flow.way.route("add-mail") as Href);
          }}
          hitSlop={8}
          style={({ pressed }) => [styles.skip, { top: insets.top + 6 }, showsPressed(pressed) && styles.pressed]}
        >
          <Text style={[type.body, { color: p.accent }]}>{t("mobile.onboarding.skip")}</Text>
        </Pressable>
      ) : null}
      {flow.close ? (
        <View style={[styles.close, { top: insets.top + 6 }]}>
          <CloseButton onPress={flow.close} />
        </View>
      ) : null}
      <View style={[styles.bar, { paddingBottom: insets.bottom + 16 }]}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={t("mobile.onboarding.page", { page: page + 1, pages: PAGES })}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={adjust}
          style={styles.dots}
        >
          {Array.from({ length: PAGES }, (_, i) => (
            <View key={i} style={[styles.dot, { backgroundColor: i === page ? p.ink : p.ink3 }]} />
          ))}
        </View>
        <PrimaryButton label={t("common.continue")} onPress={() => (page < PAGES - 1 ? goTo(page + 1) : onward())} />
      </View>
    </View>
  );
}

/** Page 1's picture: the real Inbox rows (two unread, one read), still and hidden from screen readers */
function InboxPreview({ sample, rows }: { sample: OnboardingSample; rows: number }) {
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {sample.inbox.slice(0, rows).map((thread, i) => (
        <ThreadRowStill key={thread.id} thread={thread} first={i === 0} />
      ))}
    </View>
  );
}

/**
 * Plan 386 step 4: Add your mail. The mark, the title, where your mail is, and the choices Settings' Add account shares
 * (`ConnectChoices`), with the sample mail under them. Connected: Mail opens once the account is there, whichever comes
 * first (the root's `landOnMail`), even when this page has already gone. In Show Setup Again's preview (plan 400) a sign-in
 * is a real one and closes the preview; the sample mail isn't offered there (it would change the mailbox you're in).
 */
export function AddYourMail() {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const { landOnMail, which } = useMailbox();
  const switchMailbox = useSwitchMailbox();
  const router = useRouter();
  const flow = useOnboardingFlow();
  return (
    <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={[styles.addMail, { paddingTop: insets.top + 44, paddingBottom: insets.bottom + 16 }]}>
      <View style={styles.top}>
        <BrandMark size={84} />
        <Text accessibilityRole="header" style={[type.largeTitle, styles.center, styles.title, { color: p.ink }]}>{t("mobile.onboarding.addMail.title")}</Text>
        <Text lineBreakStrategyIOS="push-out" style={[type.body, styles.center, { color: p.ink2 }]}>{t("mobile.onboarding.addMail.lede")}</Text>
      </View>
      {flow.way.preview && which === "demo" ? (
        // over the sample mail nothing connects here (an account would land in the sample mailbox): the way to your own
        // mail, as Settings has it (plan 400, Astra's code review 1)
        <View style={styles.sampleWay}>
          <Text style={[type.footnote, styles.center, { color: p.ink2 }]}>{t("mobile.sample.body")}</Text>
          <PrimaryButton label={t("mobile.sample.add")} onPress={() => void switchMailbox("mail")} />
        </View>
      ) : (
        <ConnectChoices sample={!flow.way.preview} onConnected={flow.close ?? landOnMail} onOther={() => router.push(flow.way.route("other-mail") as Href)} />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  page: { flexGrow: 1, paddingBottom: 24 },
  pageCompact: { paddingBottom: 4 },
  words: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, paddingHorizontal: metrics.gutter + 12, paddingTop: 28 },
  center: { textAlign: "center" },
  title: { marginTop: 6 },
  skip: { position: "absolute", right: metrics.gutter, minHeight: 44, justifyContent: "center" },
  close: { position: "absolute", left: metrics.gutter, minHeight: 44, minWidth: 44, justifyContent: "center" },
  pressed: { opacity: 0.6 },
  bar: { paddingHorizontal: metrics.gutter, paddingTop: 12, gap: 16 },
  dots: { flexDirection: "row", alignSelf: "center", gap: 8, padding: 6 },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
  addMail: { flexGrow: 1, paddingHorizontal: metrics.gutter },
  sampleWay: { gap: 16 },
  top: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, paddingHorizontal: 12, paddingBottom: 24 },
});
