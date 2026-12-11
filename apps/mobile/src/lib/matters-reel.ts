import type { FeedRow } from "@terno/client/feed";
import type { ReelRow } from "@terno/client/onboarding-sample";

/**
 * Plan 398: the What matters reel's timeline, in milliseconds on one clock (0 → `end`). Pure numbers: the view reads them
 * in worklets, the cues (sounds and haptics) fire as the clock crosses their marks. The story: the pile rushes up and
 * brakes; the seven that matter light one after another, faster as they go, while the rest recede; a breath; the rest
 * fall away as the seven gather into three stacks on the rows' places; each stack resolves into its What matters row,
 * 110 ms apart; Maya's card rises under them.
 */
export const REEL = {
  /** the strip of forty rushes up and brakes */
  rush: [0, 1250],
  /** the first row lights here; the gaps between lights shorten (an accelerating cadence) */
  litFrom: 1200,
  litGaps: [135, 115, 100, 90, 80, 75],
  /** a light's own fade in */
  litFade: 160,
  /** the noise recedes while the rows light */
  dim: [1200, 1800],
  /** a still beat (1.95–2.12 s), then the noise falls away */
  exhale: [2120, 2650],
  /** the seven glide onto the rows' places */
  gather: [2250, 3000],
  /** the first stack resolves here, the next 110 ms after */
  resolve: 3000,
  resolveStagger: 110,
  resolveFor: 300,
  /** Maya's card rises in */
  card: [3950, 4500],
  end: 5000,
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
  const depths = new Map<number, number>();
  const lit: ReelLit[] = [];
  let at: number = REEL.litFrom;
  reel.forEach((row, index) => {
    const slot = row.rowId === null ? undefined : slotOf.get(row.rowId);
    if (slot === undefined) return;
    const depth = depths.get(slot) ?? 0;
    depths.set(slot, depth + 1);
    if (lit.length) at += REEL.litGaps[lit.length - 1] ?? REEL.litGaps.at(-1)!;
    lit.push({ index, slot, depth, litAt: at, kept: slot < rows });
  });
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
 */
export function reelRunner(cues: ReelCues, clock: ReelClock, plan: () => ReelPlan): ReelRunner {
  let run = 0;
  let going = false;
  let laidOut = "";
  const stop = () => {
    if (!going) return;
    going = false;
    run++;
    clock.cancel();
    cues.stop();
  };
  return {
    set({ active, still, layout }) {
      if (still) {
        stop();
        clock.finish();
      } else if (!active) stop();
      else if (!going || layout !== laidOut) {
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
      if (cue.end) return cues.stop();
      if (late <= LATE_CUE) cues.play(cue);
    },
    release() {
      stop();
      cues.release();
    },
  };
}
