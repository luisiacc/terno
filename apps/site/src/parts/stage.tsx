import type { ReactNode } from "react";
import type { SiteCopy } from "../copy";
import { Shot, type ShotName } from "./shot";
import { SOLO_PAD, STAGES, type StageName } from "./stage-geometry";


/** the design's layout: the stage's width from each `min-width` down (widest first, to 640 px), and on a phone the
 * front's (the stage's width less its 12 px sides), as `calc(100vw - …rem)` */
export interface StageWidths {
  from: readonly (readonly [minWidth: number, width: string])[];
  phone: string;
}

/** a share of a CSS width: plain px and vw multiplied, anything else in calc() */
const part = (width: string, f: number) => {
  const m = /^(\d+(?:\.\d+)?)(px|vw)$/.exec(width);
  return m ? `${Math.round(Number(m[1]) * f)}${m[2]}` : `calc((${width}) * ${f})`;
};
const sizes = (widths: StageWidths, f: (width: string) => string) => widths.from.map(([min, width]) => `(min-width: ${min}px) ${f(width)}`).join(", ");

/**
 * Two real captures laid over each other on a tinted stage (plan 479): `back`, a pane of the app behind and to the left,
 * running off the stage's foot, and `front`, the part the words are about, larger and lifted over it, placed by
 * `STAGES[stage]`. On a phone only the front shows, whole. Both are `Shot`s (light and dark); the front is the picture
 * you enlarge and switch, and its switch turns the back too (client.ts); the back is scenery under it. `widths`: how wide
 * the design lays the stage, for the images' `sizes`. The look (the sky, the shadows) is the design's (styles.css).
 */
export function ShotStage({ copy, stage, back, front, widths }: { copy: SiteCopy; stage: StageName; back: ShotName; front: ShotName; widths: StageWidths }) {
  const g = STAGES[stage];
  return (
    <figure className="shot-stage" data-stage={stage}>
      <div className="shot-stage-back site-tools-none">
        {/* hidden on a phone, so never fetched there; its last width only keeps to the page's rule */}
        <Shot name={back} copy={copy} sizes={`${sizes(widths, (w) => part(w, g.back.width / g.width))}, 30vw`} />
      </div>
      <div className="shot-stage-front site-tools-none">
        <Shot name={front} copy={copy} sizes={`${sizes(widths, (w) => part(w, g.front.width / g.width))}, ${widths.phone}`} />
      </div>
    </figure>
  );
}

/**
 * One picture on the same sky (plan 482): the recordings, `SOLO_PAD` of the stage's width in sky around them (a phone's
 * stage padding there), at the size the column gives. `children` sit over the picture (a recording's player). Not a figure: the recording's
 * figure holds it and its caption.
 */
export function SoloStage({ copy, front, widths, children }: { copy: SiteCopy; front: ShotName; widths: StageWidths; children?: ReactNode }) {
  return (
    <div className="shot-stage shot-stage-solo" data-stage="solo">
      <div className="shot-stage-front site-tools-none">
        <Shot name={front} copy={copy} sizes={`${sizes(widths, (w) => part(w, 1 - 2 * SOLO_PAD))}, ${widths.phone}`} />
        {children}
      </div>
    </div>
  );
}
