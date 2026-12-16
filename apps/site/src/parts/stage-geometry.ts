/**
 * The stages' compositions (parts/stage.tsx, plans 479, 482), in px of a 1160 px stage; styles.css draws each in cqw
 * (these over 11.6) under `[data-stage="<name>"]`, checked by render.test.ts. `back` is the pane behind, `scale` of its
 * capture's size (`width` its width then); `front` the part in front. The captures check what must show fits (`shots:stage`
 * the Inbox's three rows, `shots:ai` People's picked row).
 */
export interface StageGeometry {
  width: number;
  height: number;
  back: { left: number; top: number; scale: number; width: number };
  front: { right: number; top: number; width: number };
}

export const STAGES = {
  /** “What matters”: the Inbox's list at 0.88 of its size, so its three rows (the last one far down) all show, and the
   * sheet at 70 % of the stage, from the right edge, centred down the stage */
  wm: { width: 1160, height: 780, back: { left: 51, top: 51, scale: 0.88, width: 343.2 }, front: { right: 51, top: 165, width: 812 } },
  /** People: the list near its size, every name and date clear of the page, which lies just over its edge at about
   * 1.09× the app's size (her page is near square: a taller stage than “What matters”') */
  people: { width: 1160, height: 860, back: { left: 51, top: 51, scale: 0.98, width: 382.2 }, front: { right: 51, top: 92, width: 700 } },
} as const satisfies Record<string, StageGeometry>;

export type StageName = keyof typeof STAGES;

/** a stage with one picture (the recordings, plan 482): the sky on each side, a share of the stage's width (styles.css
 * `padding: 5%`; a phone's stage padding there) */
export const SOLO_PAD = 0.05;
