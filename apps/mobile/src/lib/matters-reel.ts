import type { FeedRow } from "@terno/client/feed";
import type { ReelRow } from "@terno/client/onboarding-sample";
import type { ReelCue, ReelSound } from "./reel";

/**
 * Plan 398: the What matters reel's timeline, in milliseconds on one clock (0 → `end`). Pure numbers: the view reads them
 * in worklets, the cues (sounds and haptics) fire as the clock crosses their marks.
 *
 * Plan 497: one thing moves at a time, and the eye only travels down. The pile rushes by, faint, its count running up over
 * it; the count goes and the pile comes to full ink; the seven that matter light, Lumio's three first, while the rest
 * recede; the rest fall away as the seven gather into three stacks at the top; each resolves into its What matters row;
 * Maya's card rises under them; only then, under that, the page's words come, once.
 */
export const REEL = {
  /** the strip of forty-three rushes up and brakes, the count running up with it */
  rush: [0, 1500],
  /** the count goes */
  countOut: [1900, 2080],
  /** then the pile comes from faint to its full ink */
  ink: [2080, 2320],
  /** the first row lights here, the others `litGap` apart */
  litFrom: 2450,
  litGap: 140,
  /** a light's own fade in */
  litFade: 160,
  /** the noise recedes while the rows light */
  dim: [2450, 3300],
  /** a still beat, then the noise falls away */
  exhale: [3650, 4150],
  /** the seven glide onto the rows' places */
  gather: [3750, 4500],
  /** the first stack resolves here, the next 110 ms after */
  resolve: 4500,
  resolveStagger: 110,
  resolveFor: 300,
  /** Maya's card rises in, the rows landed */
  card: [5030, 5430],
  /** the page's words, the picture done */
  words: [5480, 5780],
  end: 5850,
} as const;

/** one of the seven: where it sits in the strip, the stack it joins (`slot`, its What matters row's index) and its place there */
export interface ReelLit {
  index: number;
  slot: number;
  /** 0 leads its stack; 1 and 2 tuck behind it */
  depth: number;
  litAt: number;
}

export interface ReelPlan {
  lit: ReelLit[];
  /** the stacks the seven form (one per What matters row they belong to) */
  stacks: number;
  cues: ReelCue[];
}

/** the plan for this sample: the rows that light, the stacks they make (one per What matters row in `feed`), and the cues */
export function reelPlan(reel: readonly ReelRow[], feed: readonly FeedRow[]): ReelPlan {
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
    if (lit.length) at += REEL.litGap;
    lit.push({ index, slot, depth, litAt: at });
  }
  const stacks = depths.size;
  const cues: ReelCue[] = lit.map((l, i) => ({ at: l.litAt, sound: `tick-${Math.min(i + 1, 7)}` as ReelSound }));
  cues.push({ at: REEL.exhale[0] + 30, sound: "whoosh" });
  // an illustration is felt less than real work (plan 400, Astra's review, 19): one light beat as the seven start to
  // gather, one firmer as the last row lands; the lights, the other rows and Maya's card are heard or seen only
  cues.push({ at: REEL.gather[0], haptic: "gather" });
  // the chime's three notes are 110 ms apart, as the stacks resolve
  for (let k = 0; k < stacks; k++) {
    const last = k === stacks - 1;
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
