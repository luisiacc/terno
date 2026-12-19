import type { AskRunning } from "@terno/client/ask-session";
import type { AskSample, OnboardingSample } from "@terno/client/onboarding-sample";
import { t } from "@terno/i18n";
import { Fragment, useMemo, useState } from "react";
import { StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";
import { askReelPlan, type AskReelPlan, type Beat } from "../lib/ask-reel";
import { wordEnds } from "../lib/reel";
import { metrics, usePalette } from "../theme";
import { Working } from "./ask-answer";
import { AskIcon } from "./ask-icon";
import { askField, FIELD_PAD, QuestionBubble, SourceRow } from "./ask-rows";
import { Icon } from "./icon";
import { useReduceMotion, useScreenReader } from "./reduce-motion";
import { outQuart, span, through, useReached, useReel, useSteps } from "./reel";
import { type } from "./type";
import { WrittenWords } from "./written-words";

const none = () => {};

/**
 * Plan 497: page 3, Ask shown as a film in two scenes (its timeline: lib/ask-reel.ts): a question that finds, with the
 * email it came from, then one that writes, ending on the draft, unsent. The bubble, the answer, the source and the field
 * are Ask's own, over the sample; the words under them never change. Each scene is laid out finished, so nothing moves to
 * make room, and the two share one place as tall as the taller. `compact`: a small phone, where the draft goes without
 * its title bar, so the words under the film keep their room. `finished`: text too large for the film to fit the page. `playing` and `armed` as page 2's reel. Reduce Motion,
 * a screen reader or `finished`: both scenes finished, one under the other, still and silent, read as one element.
 */
export function AskReel({ sample, compact, finished, playing, armed }: { sample: OnboardingSample; compact: boolean; finished: boolean; playing: boolean; armed: boolean }) {
  const p = usePalette();
  const reduced = useReduceMotion();
  const reader = useScreenReader();
  const still = reduced || reader || finished;
  const { ask } = sample;
  const plan = useMemo(() => askReelPlan(ask), [ask]);
  const [heights, setHeights] = useState({ find: 0, write: 0 });
  const measure = (scene: "find" | "write") => (e: LayoutChangeEvent) => {
    const height = e.nativeEvent.layout.height;
    setHeights((was) => (was[scene] === height ? was : { ...was, [scene]: height }));
  };
  const area = Math.max(heights.find, heights.write);
  const ready = heights.find > 0 && heights.write > 0;
  const { clock, times } = useReel({ cues: plan.cues, end: plan.end, active: playing && ready && armed, still, layout: `${area}` });
  const spoken = [t("mobile.onboarding.matters.sample"), ask.find.question, ask.find.answer.replace(/\*\*|\s*\[\d+\]/g, ""), `${ask.find.source.fromName}, ${ask.find.source.subject}`, ask.write.question, t("mobile.onboarding.draft.said", { name: ask.write.name }), ask.write.subject, ask.write.body.replace(/\s+/g, " ")].map((said) => said.replace(/[.?!]$/, "")).join(". ");
  return (
    <>
      <View pointerEvents="none" accessible accessibilityLabel={spoken} style={styles.stage}>
        {/* one picture to a screen reader: the rows in it press nothing (on Android they'd be buttons of their own) */}
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {!armed ? null : still ? (
            <>
              <Find ask={ask} plan={plan} clock={clock} area={0} still />
              <View style={styles.between}>
                <Write ask={ask} plan={plan} clock={clock} compact={compact} area={0} still />
              </View>
            </>
          ) : (
            <Fragment key={times}>
              <View style={{ height: area }}>
                <Opening clock={clock} until={plan.find.sent[0]} />
                <View style={styles.scene} onLayout={measure("find")}>
                  <Find ask={ask} plan={plan} clock={clock} area={area} playing={playing} />
                </View>
                <View style={styles.scene} onLayout={measure("write")}>
                  <Write ask={ask} plan={plan} clock={clock} compact={compact} area={area} playing={playing} />
                </View>
              </View>
              <Field ask={ask} plan={plan} clock={clock} />
            </Fragment>
          )}
        </View>
      </View>
      <View style={[styles.words, compact && styles.wordsCompact]}>
        <Text accessibilityRole="header" style={[type.largeTitle, styles.center, { color: p.ink }]}>{t("mobile.onboarding.ask.title")}</Text>
        <Text lineBreakStrategyIOS="push-out" style={[type.body, styles.center, { color: p.ink2 }]}>{t("mobile.onboarding.ask.lede")}</Text>
        <Text lineBreakStrategyIOS="push-out" style={[type.footnote, styles.center, { color: p.ink2 }]}>{t("mobile.onboarding.ask.sample")}</Text>
      </View>
    </>
  );
}

interface Scene {
  ask: AskSample;
  plan: AskReelPlan;
  clock: SharedValue<number>;
  /** the scenes' height: how far under a bubble's place the field is */
  area: number;
  /** the page is in view: left mid-run, what Ask says while it works goes, its spinner with it */
  playing?: boolean;
  still?: boolean;
}

/** the empty page's mark, until the first question is sent */
function Opening({ clock, until }: { clock: SharedValue<number>; until: number }) {
  const p = usePalette();
  const style = useAnimatedStyle(() => ({ opacity: 1 - through(clock.value, until, until + 140) }));
  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.opening, style]}>
      <AskIcon size={36} color={p.ink3} />
    </Animated.View>
  );
}

/** scene one: the question, what Ask is doing, the answer written in, then the email it came from; up and away as scene two's question is sent */
function Find({ ask, plan, clock, area, playing = false, still = false }: Scene) {
  const { sent, looking, answer, source } = plan.find;
  const leave = plan.write.sent;
  const scene = useAnimatedStyle(() => {
    const u = still ? 0 : outQuart(through(clock.value, leave[0], leave[1]));
    // gone before it reaches the status bar
    return { opacity: 1 - through(u, 0, 0.6), transform: [{ translateY: -0.28 * area * u }] };
  });
  const from = useAnimatedStyle(() => {
    const u = still ? 1 : span(clock.value, source[0], source[1]);
    return { opacity: u, transform: [{ translateY: 8 * (1 - u) }] };
  });
  return (
    <Animated.View style={scene}>
      <Bubble text={ask.find.question} clock={clock} sent={sent} area={area} still={still} />
      <Answering text={ask.find.answer} clock={clock} looking={looking} answer={answer} playing={playing} still={still} />
      <Animated.View style={from}>
        <SourceRow source={ask.find.source} n={1} view={undefined} first onPress={none} />
      </Animated.View>
    </Animated.View>
  );
}

/** scene two: the request, who it's to and the writing, then the draft in their place, its words written in */
function Write({ ask, plan, clock, area, compact, playing = false, still = false }: Scene & { compact: boolean }) {
  const { sent, lookingUp, writing, draft, body, subject } = plan.write;
  const steps = useAnimatedStyle(() => ({ opacity: 1 - through(clock.value, draft[0] - 120, draft[0]) }));
  const card = useAnimatedStyle(() => {
    const u = still ? 1 : span(clock.value, draft[0], draft[1]);
    return { opacity: u, transform: [{ translateY: 24 * (1 - u) }] };
  });
  return (
    <>
      <Bubble text={ask.write.question} clock={clock} sent={sent} area={area} still={still} />
      <View>
        {still || !playing ? null : (
          <Animated.View style={[styles.scene, steps]}>
            <Steps name={ask.write.name} clock={clock} lookingUp={lookingUp} writing={writing} until={draft[0]} />
          </Animated.View>
        )}
        <Animated.View style={[styles.draftPlace, card]}>
          <Draft ask={ask} compact={compact} clock={clock} body={body} done={subject} still={still} />
        </Animated.View>
      </View>
    </>
  );
}

/** a question sent: out of the field, up to the top of the page */
function Bubble({ text, clock, sent, area, still }: { text: string; clock: SharedValue<number>; sent: Beat; area: number; still: boolean }) {
  const style = useAnimatedStyle(() => {
    if (still) return { opacity: 1, transform: [{ translateY: 0 }] };
    return { opacity: through(clock.value, sent[0], sent[0] + 90), transform: [{ translateY: area * (1 - outQuart(through(clock.value, sent[0], sent[1]))) }] };
  });
  return (
    <Animated.View style={style}>
      <QuestionBubble text={text} />
    </Animated.View>
  );
}

/** what Ask says while it works (`Working`, the Ask page's own): `text` so far, or the step it's on */
const running = (question: string, change: Partial<AskRunning>): AskRunning => ({ requestId: "sample", question, text: "", chunks: [], searchingOlder: false, older: null, reading: null, step: null, done: [], ...change });

/** the answer, looked for and then written; its finished layout holds the place, so the source under it never moves */
function Answering({ text, clock, looking, answer, playing, still }: { text: string; clock: SharedValue<number>; looking: number; answer: Beat; playing: boolean; still: boolean }) {
  const ends = useMemo(() => wordEnds(text), [text]);
  const begun = useReached(clock, looking, still);
  const n = useSteps(clock, answer, ends.length, still);
  const whole = useMemo(() => running("", { text }), [text]);
  if (still) return <Working running={whole} />;
  return (
    <View>
      <View style={styles.unseen}>
        <Working running={whole} />
      </View>
      {begun && (playing || n > 0) ? (
        <View style={styles.scene}>
          <Working running={running("", { text: text.slice(0, ends[n - 1] ?? 0) })} />
        </View>
      ) : null}
    </View>
  );
}

/** a task's steps as Ask says them, until the draft comes in their place */
function Steps({ name, clock, lookingUp, writing, until }: { name: string; clock: SharedValue<number>; lookingUp: number; writing: number; until: number }) {
  const begun = useReached(clock, lookingUp);
  const found = useReached(clock, writing);
  const over = useReached(clock, until);
  if (!begun || over) return null;
  const who = { phase: "lookingUp", words: name } as const;
  return <Working running={running("", found ? { done: [who], step: { phase: "writing", words: null } } : { step: who })} />;
}

/** the draft as the composer writes it, in small: who it's to, its words, then its subject and Send, there to press and not pressed */
function Draft({ ask, compact, clock, body, done, still }: { ask: AskSample; compact: boolean; clock: SharedValue<number>; body: Beat; done: Beat; still: boolean }) {
  const p = usePalette();
  const { to, subject } = ask.write;
  const text = compact ? ask.write.body.replace(/\n\n/g, "\n") : ask.write.body;
  const written = useSteps(clock, body, useMemo(() => wordEnds(text).length, [text]), still);
  const ready = useAnimatedStyle(() => ({ opacity: still ? 1 : through(clock.value, done[0], done[1]) }));
  const send = (
    <View style={[styles.sendDraft, { backgroundColor: p.fill }]}>
      <Icon name="send" size={16} color={p.ink2} />
      <Animated.View style={[StyleSheet.absoluteFill, styles.sendDraft, styles.sendReady, { backgroundColor: p.accent }, ready]}>
        <Icon name="send" size={16} color={p.onAccent} />
      </Animated.View>
    </View>
  );
  const line = [styles.line, { borderBottomColor: p.hair }];
  return (
    <View style={[styles.draft, { backgroundColor: p.card, borderColor: p.hair }]}>
      {compact ? null : (
        <View style={styles.head}>
          <Text style={[type.headline, { color: p.ink }]}>{t("compose.newMessage")}</Text>
          {send}
        </View>
      )}
      <View style={line}>
        <Text style={[type.subhead, { color: p.ink2 }]}>{t("compose.to")}:</Text>
        <Text numberOfLines={1} style={[type.subhead, styles.value, { color: p.ink }]}>{to.name}</Text>
        {compact ? send : null}
      </View>
      <View style={line}>
        <Text style={[type.subhead, { color: p.ink2 }]}>{t("compose.subject")}:</Text>
        <Animated.View style={[styles.value, ready]}>
          <Text numberOfLines={1} style={[type.subhead, { color: p.ink }]}>{subject}</Text>
        </Animated.View>
      </View>
      <WrittenWords text={text} words={written} style={[type.callout, styles.body, { color: p.ink }]} />
    </View>
  );
}

/** Ask's field: each question typed a letter at a time, then sent (the words leave as the bubble rises) */
function Field({ ask, plan, clock }: { ask: AskSample; plan: AskReelPlan; clock: SharedValue<number> }) {
  const p = usePalette();
  const first = useSteps(clock, plan.find.typed, ask.find.question.length);
  const sent = useReached(clock, plan.find.sent[0]);
  const second = useSteps(clock, plan.write.typed, ask.write.question.length);
  const done = useReached(clock, plan.write.sent[0]);
  const text = done ? "" : sent ? ask.write.question.slice(0, second) : ask.find.question.slice(0, first);
  return (
    <View style={styles.foot}>
      <View style={[askField.box, { backgroundColor: p.fill, borderColor: p.hair }]}>
        {/* a question longer than the field keeps its end in view, as a field does */}
        <Text numberOfLines={1} ellipsizeMode="head" style={[type.body, askField.field, styles.typed, { color: text ? p.ink : p.snippet }]}>
          {text || t(sent ? "ask.followUp" : "ask.placeholder")}
          {text ? <Text style={[styles.caret, { color: p.accent }]}>|</Text> : null}
        </Text>
        <View style={[askField.send, { backgroundColor: text ? p.accent : p.hair }]}>
          <Icon name="send" size={16} color={text ? p.onAccent : p.ink2} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { paddingTop: 4 },
  between: { marginTop: 28 },
  scene: { position: "absolute", left: 0, right: 0, top: 0 },
  opening: { alignItems: "center", justifyContent: "center" },
  unseen: { opacity: 0 },
  foot: { paddingHorizontal: metrics.gutter, paddingTop: 16 },
  typed: { paddingTop: FIELD_PAD - 1 },
  caret: { fontWeight: "300" },
  draftPlace: { paddingHorizontal: metrics.gutter, paddingTop: 16 },
  draft: { borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingBottom: 16, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 3 },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: 10, paddingBottom: 6, marginRight: -6 },
  sendDraft: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  sendReady: { width: undefined, height: undefined },
  line: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  value: { flex: 1 },
  body: { marginTop: 12 },
  words: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, paddingHorizontal: metrics.gutter + 12, paddingTop: 24 },
  wordsCompact: { paddingTop: 14, gap: 6 },
  center: { textAlign: "center" },
});
