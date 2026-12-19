import type { AskSample } from "@terno/client/onboarding-sample";
import { wordEnds, type ReelCue } from "./reel";

/**
 * Plan 497: page 3's film, Ask in two scenes, in milliseconds on one clock. One thing moves at a time, where the eye was
 * left: a question is typed in the field, sent, and rises to the top as its bubble; under it what Ask is doing, then
 * what it made of it. Scene one finds (the answer writes in, then the email it came from); a hold to read it. Scene two
 * writes (the first exchange leaves as the second bubble rises, as on Ask's page; who it's to, then the draft, its words,
 * and its subject). The end is the draft, unsent.
 */
export type Beat = readonly [from: number, to: number];

export interface AskReelPlan {
  find: { typed: Beat; sent: Beat; looking: number; answer: Beat; source: Beat };
  write: { typed: Beat; sent: Beat; lookingUp: number; writing: number; draft: Beat; body: Beat; subject: Beat };
  end: number;
  cues: ReelCue[];
}

/** a letter typed, in milliseconds: quick, but each one seen */
const LETTER = 38;
/** a word written, by the answer and by the draft */
const WORD = 70;
/** from the last letter to Send: the question stands a moment, whole */
const POISE = 260;
/** how long chime.wav is */
const CHIME = 1400;
/** the bubble's way up */
const RISE = 460;

/** the timeline for these words (a longer language types a little longer) */
export function askReelPlan(sample: AskSample): AskReelPlan {
  const typed = (at: number, text: string): Beat => [at, at + text.length * LETTER];
  const written = (at: number, text: string): Beat => [at, at + wordEnds(text).length * WORD];

  const typed1 = typed(450, sample.find.question);
  const sent1: Beat = [typed1[1] + POISE, typed1[1] + POISE + RISE];
  const looking = sent1[1] + 40;
  const answer = written(looking + 850, sample.find.answer);
  const source: Beat = [answer[1] + 200, answer[1] + 480];

  // a hold long enough to read the answer before anything else moves
  const typed2 = typed(source[1] + 1700, sample.write.question);
  const sent2: Beat = [typed2[1] + POISE, typed2[1] + POISE + RISE];
  const lookingUp = sent2[1] + 40;
  const writing = lookingUp + 750;
  const draft: Beat = [writing + 800, writing + 1160];
  const body = written(draft[1] + 160, sample.write.body);
  // the subject lands once the words are written, and Send is there to press, as in the composer
  const subject: Beat = [body[1] + 200, body[1] + 420];
  // the chime sounds out before its player closes
  const end = subject[0] + CHIME + 50;
  return {
    find: { typed: typed1, sent: sent1, looking, answer, source },
    write: { typed: typed2, sent: sent2, lookingUp, writing, draft, body, subject },
    end,
    // sending is felt and heard as a light tick, what came of it as one a step higher, the finished draft as the chime
    cues: [
      { at: sent1[0], sound: "tick-3", haptic: "gather" },
      { at: source[0], sound: "tick-6" },
      { at: sent2[0], sound: "tick-3", haptic: "gather" },
      { at: subject[0], sound: "chime", haptic: "landed" },
      { at: end, end: true },
    ],
  };
}
