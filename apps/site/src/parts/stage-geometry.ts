/**
 * The stage's composition (parts/stage.tsx, plan 479), in px of a 1160 px stage; styles.css draws it in cqw (these over
 * 11.6), checked by render.test.ts. `back` is the pane behind, `scale` of its capture's size (`width` its width then);
 * `front` the part in front. The capture (`shots:stage`) checks that the pane's three rows fit above the stage's foot.
 */
export const STAGE = {
  width: 1160,
  height: 780,
  /** the Inbox's list at 0.88 of its size, so its three rows (the last one far down) all show */
  back: { left: 51, top: 51, scale: 0.88, width: 343.2 },
  /** the sheet at 70 % of the stage, from the right edge, centred down the stage */
  front: { right: 51, top: 165, width: 812 },
} as const;
