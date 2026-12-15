import type { FeedRow } from "@terno/client/feed";
import type { ReelRow } from "@terno/client/onboarding-sample";

/**
 * Plan 398: the What matters reel's timeline, in milliseconds on one clock (0 → `end`). Pure numbers: the view reads them
 * in worklets, the cues (sounds and haptics) fire as the clock crosses their marks. The story: the pile rushes up and
 * brakes; the seven that matter light, Lumio's three reminders first (one bill), a pause to read the line that says so,
 * then Maya's two and Daniel's two, while the rest recede; a breath; the rest fall away as the seven gather into three
 * stacks on the rows' places; each stack resolves into its What matters row, 110 ms apart; Maya's card rises under them.
 *
 * Plan 463: the words under the picture move on the same clock (`say`): "43 unread · Which ones need you?", then "Three
 * emails, one bill." once Lumio's three have lit, then 43 rolls away for "Only 3 need you" as the stacks gather, then
 * "Only 3" gives way to "What matters" as Maya's card rises.
 */
export const REEL = {
  /** the strip of forty-three rushes up and brakes */
  rush: [0, 1400],
  /** the first row lights here */
  litFrom: 1400,
  /** the gaps between lights: Lumio's three close together, a pause to read "Three emails, one bill.", then the pairs */
  litGaps: [140, 140, 560, 120, 120, 120],
  /** a light's own fade in */
  litFade: 160,
  /** the noise recedes while the rows light */
  dim: [1400, 2600],
  /** a still beat, then the noise falls away */
  exhale: [2900, 3400],
  /** the seven glide onto the rows' places */
  gather: [3000, 3750],
  /** the first stack resolves here, the next 110 ms after */
  resolve: 3750,
  resolveStagger: 110,
  resolveFor: 300,
  /** Maya's card rises in */
  card: [5200, 5750],
  end: 6200,
  /** plan 463: the words' beats (each a crossfade in place from its first mark to its second) */
  say: {
    /** "Which ones need you?" gives way to "Three emails, one bill." once Lumio's three have lit */
    bill: [1760, 1960],
    /** "43 unread" rolls up and away; "Only 3 need you" rolls in, as the stacks gather */
    only: [3500, 3800],
    /** "Only 3" gives way to the view's name as Maya's card rises */
    named: [5200, 5450],
  },
} as const;

export type ReelSound = "tick-1" | "tick-2" | "tick-3" | "tick-4" | "tick-5" | "tick-6" | "tick-7" | "whoosh" | "chime";
/** plan 400 (Astra's review, 19): two only, a light one as the rows gather and a firmer one as the last lands */
export type ReelHaptic = "gather" | "landed";
export interface ReelCue {
  at: number;
  sound?: ReelSound;
  haptic?: ReelHaptic;
  /** the run's last mark: the sounds have finished, so the players close (Astra's code review, 3) */
  end?: true;
}

/** a cue that reaches the JS thread this late (it stalled) is dropped rather than heard out of time (code review, 1) */
export const LATE_CUE = 250;

/** one of the seven: where it sits in the strip, the stack it joins (`slot`, its What matters row's index) and its place there */
export interface ReelLit {
  index: number;
  slot: number;
  /** 0 leads its stack; 1 and 2 tuck behind it */
  depth: number;
  litAt: number;
  /** its stack's row stays on the page (false: a small phone's third, which forms and leaves) */
  kept: boolean;
}

export interface ReelPlan {
  lit: ReelLit[];
  /** the stacks the seven form (one per What matters row they belong to) */
  stacks: number;
  cues: ReelCue[];
}

/**
 * The plan for this sample on this page: `rows` What matters rows stay (`feed`'s first ones, as the still shows them);
 * a stack whose row isn't shown still forms, then leaves, so three become what the page keeps.
 */
export function reelPlan(reel: readonly ReelRow[], feed: readonly FeedRow[], rows: number): ReelPlan {
  const slotOf = new Map(feed.map((r, i) => [r.id, i]));
  // plan 463: they light by stack (Lumio's bill, then Maya's dinner, then Daniel's question), each stack in the stream's order
  const matters = reel.flatMap((row, index) => {
    const slot = row.rowId === null ? undefined : slotOf.get(row.rowId);
    return slot === undefined ? [] : [{ index, slot }];
  });
  matters.sort((a, b) => a.slot - b.slot || a.index - b.index);
  const depths = new Map<number, number>();
  const lit: ReelLit[] = [];
  let at: number = REEL.litFrom;
  for (const { index, slot } of matters) {
    const depth = depths.get(slot) ?? 0;
    depths.set(slot, depth + 1);
    if (lit.length) at += REEL.litGaps[lit.length - 1] ?? REEL.litGaps.at(-1)!;
    lit.push({ index, slot, depth, litAt: at, kept: slot < rows });
  }
  const stacks = depths.size;
  const cues: ReelCue[] = lit.map((l, i) => ({ at: l.litAt, sound: `tick-${Math.min(i + 1, 7)}` as ReelSound }));
  cues.push({ at: REEL.exhale[0] + 30, sound: "whoosh" });
  // an illustration is felt less than real work (plan 400, Astra's review, 19): one light beat as the seven start to
  // gather, one firmer as the last row kept lands; the lights, the other rows and Maya's card are heard or seen only
  cues.push({ at: REEL.gather[0], haptic: "gather" });
  // the chime's three notes are 110 ms apart, as the stacks resolve
  const kept = Math.min(rows, stacks);
  for (let k = 0; k < kept; k++) {
    const last = k === kept - 1;
    if (k === 0 || last) cues.push({ at: resolveAt(k), ...(k === 0 ? { sound: "chime" as const } : {}), ...(last ? { haptic: "landed" as const } : {}) });
  }
  cues.push({ at: REEL.end, end: true });
  cues.sort((a, b) => a.at - b.at);
  return { lit, stacks, cues };
}

/** plan 463: where each word of `text` ends (a sample reply written in word by word) */
export function wordEnds(text: string): number[] {
  const ends: number[] = [];
  const re = /\S+/g;
  for (let m = re.exec(text); m; m = re.exec(text)) ends.push(m.index + m[0].length);
  return ends;
}

/** when stack `slot` resolves into its row */
export const resolveAt = (slot: number): number => REEL.resolve + slot * REEL.resolveStagger;

/**
 * The strip's geometry in a picture `height` tall: rows sized so thirteen fill it (the last thirteen hold the seven that
 * matter, so all seven are in view where the strip settles), and the strip's offset from its first frame (the pile's
 * top in view) to where it settles (its last row at the bottom).
 */
export function reelGeometry(height: number, count: number): { rowHeight: number; from: number; to: number } {
  const rowHeight = Math.max(20, Math.min(34, height / 13));
  return { rowHeight, from: 0, to: height - count * rowHeight };
}

// ── a run's life ───────────────────────────────────────────────────────────────────────────────────────────────────

/** the reel's sounds and haptics (host/reel-cues.ts), so a run fires cues and tests stand in */
export interface ReelCues {
  /** opens the players and the session once; false when sound can't play (the reel goes on without it) */
  prepare(): Promise<boolean>;
  play(cue: ReelCue): void;
  /** silences what's sounding and closes the players (the page left, the run replaced, its sounds done); prepare opens them again */
  stop(): void;
  release(): void;
}

/** the picture's clock: run from the start (tagged with the run), jump to the end (the still), or stop where it is */
export interface ReelClock {
  start(run: number): void;
  finish(): void;
  cancel(): void;
}

export interface ReelRunner {
  /**
   * What the page says now: page 2 in view with its screen in front (`active`), or the still (Reduce Motion, a screen
   * reader). `layout` names the plan and the places it lands on (rows shown, measured heights): when it changes during a
   * run, the run starts again on the new one (Astra's code review, 6).
   */
  set(state: { active: boolean; still: boolean; layout: string }): void;
  /** a cue's mark crossed on run `run`, `late` ms ago: played only while that run is the one going, and not too late */
  cue(run: number, index: number, late: number): void;
  release(): void;
}

/**
 * Plan 398 (Astra's review, 2, 5, 7, 8): each time the page becomes active the reel runs from the start; leaving stops it
 * and silences it; a cue from a run that has since stopped or been replaced is dropped; the still never opens audio.
 *
 * Plan 463 (Codex's critique, 1 and 6): a run that has reached its end is ended, not stopped: `ended` says so once (the
 * card's answers work from then), and a new layout after it (the card grown by a sample draft) never runs it again. The
 * still is ended at once.
 */
export function reelRunner(cues: ReelCues, clock: ReelClock, plan: () => ReelPlan, ended: () => void = () => {}): ReelRunner {
  let run = 0;
  let going = false;
  let over = false;
  let laidOut = "";
  const stop = () => {
    if (!going) return;
    going = false;
    over = false;
    run++;
    clock.cancel();
    cues.stop();
  };
  return {
    set({ active, still, layout }) {
      if (still) {
        stop();
        clock.finish();
        ended();
      } else if (!active) stop();
      else if (!going || (layout !== laidOut && !over)) {
        stop();
        going = true;
        laidOut = layout;
        run++;
        void cues.prepare();
        clock.start(run);
      }
    },
    cue(r, index, late) {
      const cue = plan().cues[index];
      if (!going || r !== run || !cue) return;
      if (cue.end) {
        cues.stop();
        if (!over) {
          over = true;
          ended();
        }
        return;
      }
      if (late <= LATE_CUE) cues.play(cue);
    },
    release() {
      stop();
      cues.release();
    },
  };
}
