/**
 * What an onboarding picture that plays shares, whatever it shows (plan 398's What matters, plan 497's Ask): its cues, and a
 * run's life on one clock. The timelines are their own files (matters-reel.ts, ask-reel.ts); the view's half is ui/reel.ts.
 */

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

/** plan 463: where each word of `text` ends (a sample reply written in word by word) */
export function wordEnds(text: string): number[] {
  const ends: number[] = [];
  const re = /\S+/g;
  for (let m = re.exec(text); m; m = re.exec(text)) ends.push(m.index + m[0].length);
  return ends;
}

// ── a run's life ───────────────────────────────────────────────────────────────────────────────────────────────────

/** the reel's sounds and haptics (host/reel-cues.ts), so a run fires cues and tests stand in */
export interface ReelCues {
  /** opens the session and a player for each of these sounds, once; false when sound can't play (the reel goes on without it) */
  prepare(sounds: readonly ReelSound[]): Promise<boolean>;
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
export function reelRunner(cues: ReelCues, clock: ReelClock, score: () => readonly ReelCue[], ended: () => void = () => {}): ReelRunner {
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
        void cues.prepare([...new Set(score().flatMap((c) => (c.sound ? [c.sound] : [])))]);
        clock.start(run);
      }
    },
    cue(r, index, late) {
      const cue = score()[index];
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
