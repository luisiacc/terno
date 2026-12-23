import { appleYearlySums, type AppleInterval, type StoreProduct } from "@terno/client/apple-purchase";
import { proSampleCast } from "@terno/client/first-run-pro-sample";
import type { FeedRow } from "@terno/client/feed";
import { t } from "@terno/i18n";
import { useFocusEffect } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { OFFER_PAINS, offerTitle, painsThatFit } from "../lib/pro-offer";
import { metrics, SchemeLock, usePalette, type Palette } from "../theme";
import { Avatar, colorOf } from "./avatar";
import { ripple, showsPressed } from "./kit";
import { PrimaryButton } from "./primary-button";
import { WelcomeDock } from "./pro-welcome";
import { feedRowText, type FeedOpenText } from "./row-text";
import { type } from "./type";

/** the space between one pain and the next */
const PAIN_GAP = 12;
/** the room above the pains, under the rows */
const PAINS_TOP = 18;
/** the least room between the pains and the buttons */
const MIDDLE_BOTTOM = 12;
/** the bar's height over the safe area's top: the page starts under the system's Back */
const BAR = 44;

/**
 * Plan 421: Terno Pro's offer, led by the problem, on one page that never scrolls at the default text size, always dark.
 * The count as the title (the person's own unread where it's worth naming, else the sample's "43 unread. 3 need you."),
 * the three that matter as What matters words them (the sample cast's rows, one line each), then the rest of what hurts,
 * one line each, as many as fit above the buttons (the last gives way first). Only when the title, the rows and the
 * buttons alone don't fit (a large text size) does the page scroll. The buttons are the caller's: setup and Settings do
 * different things once Pro is bought. `welcomed` (plan 477 §5): Pro confirmed, its check in the buttons' place.
 */
export function ProOfferPage({ unread, sample, dock, welcomed = false }: { unread: number | null; sample: boolean; dock: ReactNode; welcomed?: boolean }) {
  // the light status bar only while this page is in front: a page pushed over it (Add your mail) has the system's
  // (Astra's code review, 4)
  const [front, setFront] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setFront(true);
      return () => setFront(false);
    }, []),
  );
  return (
    <SchemeLock scheme="dark">
      {front ? <StatusBar style="light" /> : null}
      <Page unread={sample ? null : unread} dock={dock} welcomed={welcomed} />
    </SchemeLock>
  );
}

function Page({ unread, dock, welcomed }: { unread: number | null; dock: ReactNode; welcomed: boolean }) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const title = offerTitle(unread);
  const [box, setBox] = useState(0);
  const [content, setContent] = useState(0);
  const [top, setTop] = useState(0);
  const [dockHeight, setDockHeight] = useState(0);
  const padTop = insets.top + BAR;
  const padBottom = insets.bottom + 8;
  // what the screen leaves for the pains once the title, the rows and the buttons have theirs, never what the pains
  // shown already take: a price, terms or a line arriving under the buttons takes pains away (Astra's code review, 2)
  const room = box - padTop - padBottom - top - dockHeight - MIDDLE_BOTTOM - PAINS_TOP;
  const [heights, setHeights] = useState<(number | undefined)[]>([]);
  const shown = painsThatFit(room, heights, PAIN_GAP);
  const measure = (i: number) => (e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    setHeights((was) => (was[i] === h ? was : Object.assign([...was], { [i]: h })));
  };
  return (
    <ScrollView
      style={{ backgroundColor: p.bg }}
      scrollEnabled={content > box + 1}
      onLayout={(e) => setBox(e.nativeEvent.layout.height)}
      onContentSizeChange={(_, h) => setContent(h)}
      contentContainerStyle={[styles.page, { paddingTop: padTop, paddingBottom: padBottom }]}
    >
      {/* the problem and its answer, centred in what the buttons leave */}
      <View style={styles.middle}>
        <View testID="pro-offer-top" style={styles.top} onLayout={(e) => setTop(e.nativeEvent.layout.height)}>
          <Text accessibilityRole="header" style={[type.largeTitle, styles.title, { color: p.ink }]}>
            {title.kind === "own" ? t("mobile.pro.offer.own", { count: title.count }) : t("mobile.pro.offer.sample")}
            {"\n"}
            <Text style={{ color: p.ink2 }}>{title.kind === "own" ? t("mobile.pro.offer.own.few") : t("mobile.pro.offer.sample.few")}</Text>
          </Text>
          <Text style={[type.subhead, { color: p.ink2 }]}>{t("mobile.pro.offer.lede")}</Text>
          <Matters />
        </View>
        {/* no room kept for pains when none shows (Astra's code review, 3) */}
        <View style={[styles.pains, shown > 0 && styles.painsShown]}>
          {OFFER_PAINS.slice(0, shown).map((line) => (
            <Pain key={line.pain} line={line} p={p} />
          ))}
          {/* each pain measured at the page's width, unseen, so the room decides how many show */}
          <View testID="pro-offer-measure" style={styles.measure} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {OFFER_PAINS.map((line, i) => (
              <View key={line.pain} testID={`pro-offer-pain-${i}`} onLayout={measure(i)}>
                <Pain line={line} p={p} />
              </View>
            ))}
          </View>
        </View>
      </View>
      <View testID="pro-offer-dock" style={styles.dock} onLayout={(e) => setDockHeight(e.nativeEvent.layout.height)}>
        <WelcomeDock welcomed={welcomed} style={styles.dockItems}>
          {dock}
        </WelcomeDock>
      </View>
    </ScrollView>
  );
}

function Pain({ line, p }: { line: (typeof OFFER_PAINS)[number]; p: Palette }) {
  return (
    <Text style={[type.subhead, { color: p.ink2 }]}>
      <Text style={{ color: p.ink, fontWeight: "600" }}>{t(line.pain)}</Text>
      {"\n"}
      {t(line.fix)}
    </Text>
  );
}

/**
 * the three that matter, as What matters says them (a missed bill, a promise of yours, someone waiting), one line each;
 * always the sample's and always said so, even under the person's own count (Codex's critique, 5). VoiceOver hears them
 * as one element, in full.
 */
function Matters() {
  const p = usePalette();
  const rows = useMemo(() => {
    const now = Date.now();
    const cast = proSampleCast(now);
    const ids = new Set([cast.items.lumio.id, cast.items.priya.id, cast.items.sara.id]);
    return cast.feed.rows
      .filter((r: FeedRow) => ids.has(r.id))
      .map((r) => feedRowText(r, now))
      .filter((r): r is FeedOpenText => r?.kind === "open");
  }, []);
  return (
    <View style={[styles.card, { backgroundColor: p.aiCard }]} accessible accessibilityLabel={[t("mobile.pro.offer.sampleMail"), ...rows.map((r) => r.label)].join(". ")}>
      {rows.map((row, i) => (
        <View key={row.label} style={[styles.row, i > 0 && { borderTopColor: p.hair, borderTopWidth: StyleSheet.hairlineWidth }]}>
          <Avatar initials={row.face.initials} color={colorOf(row.face.seed)} size={26} />
          <Text numberOfLines={1} style={[type.subhead, styles.sentence, { color: p.sentence }]}>
            {row.sentence}
          </Text>
          {row.when.text ? <Text style={[type.footnote, { color: row.when.tone === "missed" ? p.danger : p.ink2 }]}>{row.when.text}</Text> : null}
        </View>
      ))}
      <Text style={[type.caption, styles.sampleNote, { color: p.ink2 }]}>{t("mobile.pro.offer.sampleMail")}</Text>
    </View>
  );
}

/**
 * Plan 461: what the offer sells, setup's and Settings' alike: Monthly or Yearly (only when StoreKit has both; monthly
 * first, and chosen until the person picks), Get Pro for the one chosen, and its terms. Its height never changes with the
 * choice (the taller terms hold the room), so the pains above never give way or come back as it's switched. Kept while
 * Restore runs, only not pressable.
 */
export function OfferBuy({ products, busy, onBuy }: { products: Record<AppleInterval, StoreProduct | null>; busy: "buy" | "restore" | null; onBuy: (interval: AppleInterval) => void }) {
  const [chosen, setChosen] = useState<AppleInterval>("month");
  const month = products.month;
  if (!month) return null;
  // no yearly product here (StoreKit hasn't it, or it's set up wrong): monthly alone, as before plan 461
  const interval = products.year ? chosen : "month";
  const sums = appleYearlySums(products);
  const price = interval === "year" && products.year ? products.year.displayPrice : month.displayPrice;
  return (
    <>
      {products.year ? <IntervalChoice value={interval} onChange={setChosen} save={sums?.save ?? null} disabled={busy !== null} /> : null}
      <PrimaryButton label={busy === "buy" ? t("mobile.pro.apple.buying") : interval === "year" ? t("pro.getYearly", { price }) : t("pro.get", { price })} busy={busy === "buy"} disabled={busy === "restore"} onPress={() => onBuy(interval)} />
      <View style={styles.terms}>
        {/* both lengths' terms in one row, the one not chosen unseen: the row is as tall as the taller */}
        <OfferTerms text={termsOf("month", products, sums)} shown={interval === "month"} first />
        {products.year ? <OfferTerms text={termsOf("year", products, sums)} shown={interval === "year"} /> : null}
      </View>
    </>
  );
}

/** a length's terms (App Store 3.1.2): the yearly price leads, a month of it after, where it can be worked out */
function termsOf(interval: AppleInterval, products: Record<AppleInterval, StoreProduct | null>, sums: { perMonth: string } | null): string {
  if (interval === "month" || !products.year) return t("mobile.pro.offer.terms", { price: products.month?.displayPrice ?? "" });
  const price = products.year.displayPrice;
  return sums ? t("mobile.pro.offer.termsYearly", { price, month: sums.perMonth }) : t("mobile.pro.offer.termsYearlyPlain", { price });
}

/**
 * Monthly or Yearly, one capsule in halves (a radio group to VoiceOver): what a year saves under Yearly, in quiet words
 * (the desktop's choice, pro-plan-choice.tsx)
 */
function IntervalChoice({ value, onChange, save, disabled }: { value: AppleInterval; onChange: (interval: AppleInterval) => void; save: string | null; disabled: boolean }) {
  const p = usePalette();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={t("pro.interval.label")} style={[styles.choice, { backgroundColor: p.fill }]}>
      {(["month", "year"] as const).map((each) => {
        const on = value === each;
        const label = t(each === "year" ? "pro.interval.year" : "pro.interval.month");
        const note = each === "year" && save ? t("pro.interval.save", { amount: save }) : null;
        return (
          <Pressable
            {...ripple(p)}
            key={each}
            testID={`pro-interval-${each}`}
            accessibilityRole="radio"
            accessibilityLabel={note ? `${label}, ${note}` : label}
            accessibilityState={{ checked: on, selected: on, disabled }}
            disabled={disabled}
            onPress={() => onChange(each)}
            style={({ pressed }) => [styles.half, { backgroundColor: on ? `${p.accent}${CHOSEN}` : showsPressed(pressed) ? p.hair : "transparent" }, disabled && styles.dim]}
          >
            <Text style={[type.subhead, styles.center, { color: on ? p.accent : p.inkRead }, on && styles.strong]}>{label}</Text>
            {note ? <Text style={[type.caption, styles.center, { color: on ? p.accent : p.ink2 }]}>{note}</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** the chosen half: the accent at about 13 %, as the phone's chosen tones (write-sheet.tsx) */
const CHOSEN = "21";

/**
 * Get Pro's terms under it (App Store 3.1.2: the subscription's name, price and length, that it renews, how it ends), and
 * what Terno AI sends: buying Pro turns it on (plan 344), so this is where the person learns it (Codex's critique, 3).
 * `shown` false: there for its height only (plan 461, the other length's), unseen and unheard.
 */
function OfferTerms({ text, shown, first = false }: { text: string; shown: boolean; first?: boolean }) {
  const p = usePalette();
  return (
    <Text
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
      style={[type.caption, styles.center, styles.termsText, first && styles.termsFirst, { color: p.ink2 }, !shown && styles.unseen]}
    >
      {text} {t("pro.buy.ai")}
    </Text>
  );
}

/** a quiet action in the accent: the page's ways on, and its small links (44 pt tall to the touch) */
export function OfferTextButton({ label, a11y, onPress, disabled = false, strong = false, small = false, grows }: { label: string; a11y?: string; onPress: () => void; disabled?: boolean; strong?: boolean; small?: boolean; grows?: number }) {
  const p = usePalette();
  return (
    <Pressable
      {...ripple(p)}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={small ? 6 : 0}
      style={({ pressed }) => [small ? styles.small : styles.text, showsPressed(pressed) && styles.pressed, disabled && styles.dim]}
    >
      <Text maxFontSizeMultiplier={grows} style={[small ? type.footnote : type.body, styles.center, { color: p.accent }, strong && styles.strong]}>{label}</Text>
    </Pressable>
  );
}

/** small links in one row, a quiet dot between each */
export function OfferLinks({ children }: { children: ReactNode[] }) {
  const p = usePalette();
  const items = children.filter(Boolean);
  return (
    <View style={styles.links}>
      {items.map((child, i) => (
        <View key={i} style={styles.link}>
          {i > 0 ? (
            <Text importantForAccessibility="no" accessibilityElementsHidden style={[type.footnote, { color: p.ink3 }]}>
              ·
            </Text>
          ) : null}
          {child}
        </View>
      ))}
    </View>
  );
}

/** a line under the buttons: what an action came to, or why there's nothing to buy */
export function OfferLine({ text, alarm = false, alert = false }: { text: string; alarm?: boolean; alert?: boolean }) {
  const p = usePalette();
  return (
    <Text {...(alert ? { accessibilityRole: "alert" as const, accessibilityLiveRegion: "polite" as const } : {})} style={[type.footnote, styles.center, { color: alarm ? p.danger : p.ink2 }]}>
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, paddingHorizontal: metrics.gutter },
  top: { gap: 10 },
  title: { marginBottom: 2 },
  card: { borderRadius: 14, paddingHorizontal: 12, paddingVertical: 2, marginTop: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 42 },
  sentence: { flex: 1 },
  sampleNote: { textAlign: "right", paddingBottom: 8 },
  middle: { flex: 1, justifyContent: "center", paddingBottom: MIDDLE_BOTTOM },
  pains: { gap: PAIN_GAP },
  painsShown: { paddingTop: PAINS_TOP },
  measure: { position: "absolute", left: 0, right: 0, top: 0, opacity: 0, gap: PAIN_GAP },
  dock: { paddingTop: 8 },
  dockItems: { gap: 6 },
  choice: { flexDirection: "row", borderRadius: 22, padding: 3, gap: 3 },
  half: { flex: 1, minHeight: 44, borderRadius: 19, paddingVertical: 6, paddingHorizontal: 8, alignItems: "center", justifyContent: "center" },
  // the two terms side by side, the first giving its width back: one row as tall as the taller (plan 461)
  terms: { flexDirection: "row" },
  termsText: { width: "100%" },
  termsFirst: { marginRight: "-100%" },
  unseen: { opacity: 0 },
  center: { textAlign: "center" },
  text: { minHeight: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  strong: { fontWeight: "600" },
  small: { minHeight: 32, justifyContent: "center", paddingHorizontal: 4 },
  links: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center" },
  link: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 2 },
  pressed: { opacity: 0.6 },
  dim: { opacity: 0.5 },
});
