import { appleYearlySaving, type AppleInterval, type StoreProduct } from "@terno/client/apple-purchase";
import { formatNumber, t } from "@terno/i18n";
import { useFocusEffect } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type LayoutChangeEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { benefitsThatFit, OFFER_BENEFITS, offerTitle, SAMPLE_COUNT } from "../lib/pro-offer";
import { metrics, SchemeLock, usePalette, type Palette } from "../theme";
import { Icon } from "./icon";
import { ripple, showsPressed } from "./kit";
import { PrimaryButton } from "./primary-button";
import { WelcomeDock } from "./pro-welcome";
import { type } from "./type";

/** the space between one benefit and the next */
const BENEFIT_GAP = 12;
/** the room above the benefits, under the title */
const BENEFITS_TOP = 20;
/** the least room between the benefits and the buttons */
const MIDDLE_BOTTOM = 16;
/** under this height (an SE) the count and its words are drawn smaller */
const SHORT = 700;
/** the bar's height over the safe area's top: the page starts under the system's Back */
const BAR = 44;

/**
 * Plan 584 (421's page, made simple): Terno Pro's offer as one thing to read and one to press, on one page that never
 * scrolls at the default text size, always dark. The count is the picture (the person's own unread where it's worth
 * naming, else a Monday's), then what Pro does about it, then its benefits in a few words each, as many as fit above the
 * buttons (the last gives way first). Only when the title and the buttons alone don't fit (a large text size) does the
 * page scroll. The buttons are the caller's: setup and Settings do different things once Pro is bought. `welcomed` (plan
 * 477 §5): Pro confirmed, its check in the buttons' place.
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
  const own = offerTitle(unread);
  const count = formatNumber(own.kind === "own" ? own.count : SAMPLE_COUNT);
  const says = own.kind === "own" ? t("mobile.pro.offer.own") : t("mobile.pro.offer.sample");
  const few = own.kind === "own" ? t("mobile.pro.offer.own.few") : t("mobile.pro.offer.sample.few");
  const short = useWindowDimensions().height < SHORT;
  const [box, setBox] = useState(0);
  const [content, setContent] = useState(0);
  const [top, setTop] = useState(0);
  const [dockHeight, setDockHeight] = useState(0);
  const padTop = insets.top + BAR;
  const padBottom = insets.bottom + 8;
  // what the screen leaves for the benefits once the title and the buttons have theirs, never what those shown already
  // take: a price, terms or a line arriving under the buttons takes benefits away (Astra's code review, 2)
  const room = box - padTop - padBottom - top - dockHeight - MIDDLE_BOTTOM - BENEFITS_TOP;
  const [heights, setHeights] = useState<(number | undefined)[]>([]);
  const shown = benefitsThatFit(room, heights, BENEFIT_GAP);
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
        <View testID="pro-offer-top" accessible accessibilityRole="header" accessibilityLabel={`${count} ${says} ${few}`} onLayout={(e) => setTop(e.nativeEvent.layout.height)}>
          {/* already as large as it's useful: it grows a little with the system's text, and a long count shrinks to the line */}
          <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.15} style={[styles.count, short && styles.countShort, { color: p.ink }]}>
            {count}
          </Text>
          <Text style={[type.title, short && styles.titleShort, { color: p.ink }]}>{says}</Text>
          <Text style={[type.title, short && styles.titleShort, { color: p.ink2 }]}>{few}</Text>
        </View>
        {/* no room kept for benefits when none shows (Astra's code review, 3) */}
        <View style={[styles.benefits, shown > 0 && styles.benefitsShown]}>
          {OFFER_BENEFITS.slice(0, shown).map((line) => (
            <Benefit key={line} line={line} p={p} />
          ))}
          {/* each measured at the page's width, unseen, so the room decides how many show */}
          <View testID="pro-offer-measure" style={styles.measure} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {OFFER_BENEFITS.map((line, i) => (
              <View key={line} testID={`pro-offer-benefit-${i}`} onLayout={measure(i)}>
                <Benefit line={line} p={p} />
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

function Benefit({ line, p }: { line: (typeof OFFER_BENEFITS)[number]; p: Palette }) {
  return (
    <View style={styles.benefit}>
      <Icon name="check" size={15} color={p.ink2} />
      <Text style={[type.body, styles.words, { color: p.inkRead }]}>{t(line)}</Text>
    </View>
  );
}

/**
 * What the offer sells, setup's and Settings' alike: Yearly or Monthly (only when StoreKit has both; plan 584: yearly
 * first, and chosen until the person picks), Get Pro for the one chosen, its terms, and what Terno AI sends: buying Pro
 * turns it on (plan 344), so this is where the person learns it. Its height never changes with the choice (the taller
 * terms hold the room). Kept while Restore runs, only not pressable.
 */
export function OfferBuy({ products, busy, onBuy }: { products: Record<AppleInterval, StoreProduct | null>; busy: "buy" | "restore" | null; onBuy: (interval: AppleInterval) => void }) {
  const p = usePalette();
  const [chosen, setChosen] = useState<AppleInterval>("year");
  const { month, year } = products;
  if (!month) return null;
  // no yearly product here (StoreKit hasn't it, or it's set up wrong): monthly alone, its price on the button
  const interval = year ? chosen : "month";
  const named = interval === "year" && year ? t("pro.getYearly", { price: year.displayPrice }) : t("pro.get", { price: month.displayPrice });
  return (
    <>
      {year ? <Plans month={month} year={year} saving={appleYearlySaving(products)} value={interval} onChange={setChosen} disabled={busy !== null} /> : null}
      <PrimaryButton
        label={busy === "buy" ? t("mobile.pro.apple.buying") : year ? t("mobile.pro.offer.get") : named}
        a11y={busy === "buy" ? undefined : named}
        busy={busy === "buy"}
        disabled={busy === "restore"}
        onPress={() => onBuy(interval)}
      />
      <View style={styles.fine}>
        <View style={styles.terms}>
          {/* both lengths' terms in one row, the one not chosen unseen: the row is as tall as the taller */}
          <OfferTerms text={t("mobile.pro.offer.terms", { price: month.displayPrice })} shown={interval === "month"} first />
          {year ? <OfferTerms text={t("mobile.pro.offer.termsYearly", { price: year.displayPrice })} shown={interval === "year"} /> : null}
        </View>
        <Text style={[type.caption, styles.center, { color: p.ink2 }]}>{t("pro.buy.ai")}</Text>
      </View>
    </>
  );
}

/**
 * Yearly and Monthly side by side (a radio group to VoiceOver), the price the App Store charges the largest on each; one
 * under the other at a large text size, so the price never shrinks under what it saves (App Store 3.1.2)
 */
function Plans({ month, year, saving, value, onChange, disabled }: { month: StoreProduct; year: StoreProduct; saving: number | null; value: AppleInterval; onChange: (interval: AppleInterval) => void; disabled: boolean }) {
  const p = usePalette();
  const stacked = useWindowDimensions().fontScale > STACKED_FROM;
  const save = saving === null ? null : t("mobile.pro.offer.save", { percent: String(saving) });
  const plans = [
    { each: "year", name: t("pro.interval.year"), price: year.displayPrice, per: t("mobile.pro.offer.year"), save },
    { each: "month", name: t("pro.interval.month"), price: month.displayPrice, per: t("mobile.pro.offer.month"), save: null },
  ] as const;
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={t("pro.interval.label")} style={[styles.plans, stacked && styles.plansStacked]}>
      {plans.map((plan) => {
        const on = value === plan.each;
        return (
          <Pressable
            {...ripple(p)}
            key={plan.each}
            testID={`pro-interval-${plan.each}`}
            accessibilityRole="radio"
            accessibilityLabel={[plan.name, `${plan.price} ${plan.per}`, plan.save].filter(Boolean).join(", ")}
            accessibilityState={{ checked: on, selected: on, disabled }}
            disabled={disabled}
            onPress={() => onChange(plan.each)}
            style={({ pressed }) => [styles.plan, !stacked && styles.planHalf, { borderColor: on ? p.brand : p.hair, backgroundColor: on ? `${p.brand}${CHOSEN}` : showsPressed(pressed) ? p.pressed : p.cell }, disabled && styles.dim]}
          >
            <View style={styles.planHead}>
              <Text style={[type.subhead, { color: on ? p.ink : p.ink2 }]}>{plan.name}</Text>
              {plan.save ? <Text style={[type.footnote, styles.strong, { color: p.pop }]}>{plan.save}</Text> : null}
            </View>
            <Text numberOfLines={1} adjustsFontSizeToFit style={[type.title3, { color: p.ink }]}>
              {plan.price}
            </Text>
            <Text style={[type.footnote, { color: p.ink2 }]}>{plan.per}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** the text size past which half the page is too narrow for a plan */
const STACKED_FROM = 1.3;
/** the chosen plan's fill: the brand's blue at about 13 % */
const CHOSEN = "21";

/** a length's terms (App Store 3.1.2); `shown` false: there for its height only (plan 461), unseen and unheard */
function OfferTerms({ text, shown, first = false }: { text: string; shown: boolean; first?: boolean }) {
  const p = usePalette();
  return (
    <Text
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
      style={[type.caption, styles.center, styles.termsText, first && styles.termsFirst, { color: p.ink2 }, !shown && styles.unseen]}
    >
      {text}
    </Text>
  );
}

/** a text action: a way on (`quiet`: in the reading ink, so Get Pro is the offer's one blue thing, plan 584), or a small link */
export function OfferTextButton({ label, a11y, onPress, disabled = false, small = false, quiet = false, grows }: { label: string; a11y?: string; onPress: () => void; disabled?: boolean; small?: boolean; quiet?: boolean; grows?: number }) {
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
      <Text maxFontSizeMultiplier={grows} style={[small ? type.footnote : type.body, styles.center, { color: small ? p.ink2 : quiet ? p.inkRead : p.accent }]}>{label}</Text>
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
  // the glyphs' own side bearing given back, so the count stands on the words' line, and some of the room under them (a
  // shorter line height would cut the digits' tops)
  count: { fontSize: 112, lineHeight: 120, fontWeight: "700", letterSpacing: -4, marginLeft: -5, marginBottom: -10 },
  countShort: { fontSize: 80, lineHeight: 88, letterSpacing: -3, marginLeft: -4 },
  titleShort: { fontSize: 24, lineHeight: 29 },
  middle: { flex: 1, justifyContent: "center", paddingBottom: MIDDLE_BOTTOM },
  benefits: { gap: BENEFIT_GAP },
  benefitsShown: { paddingTop: BENEFITS_TOP },
  benefit: { flexDirection: "row", alignItems: "center", gap: 12 },
  words: { flex: 1 },
  measure: { position: "absolute", left: 0, right: 0, top: 0, opacity: 0, gap: BENEFIT_GAP },
  dock: { paddingTop: 8 },
  dockItems: { gap: 6 },
  plans: { flexDirection: "row", gap: 10, marginBottom: 8 },
  plansStacked: { flexDirection: "column" },
  planHalf: { flex: 1 },
  plan: { borderRadius: 18, borderCurve: "continuous", borderWidth: 2, paddingVertical: 11, paddingHorizontal: 13, gap: 2 },
  planHead: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", columnGap: 6 },
  fine: { gap: 4, paddingTop: 6 },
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

/** while StoreKit's price is read: the room the plans, Get Pro and its terms will take, so nothing moves as they come */
export const OFFER_WAITING = { minHeight: 222 } as const;
