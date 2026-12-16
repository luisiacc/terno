import type { SiteCopy } from "../copy";
import { Shot, type ShotName } from "./shot";
import { STAGE } from "./stage-geometry";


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

/**
 * Two real captures laid over each other on a tinted stage (plan 479): `back`, a pane of the app behind and to the left,
 * running off the stage's foot, and `front`, the part the words are about, larger and lifted over it. On a phone only
 * the front shows, whole. Both are `Shot`s (light and dark); the front is the picture you enlarge and switch, and its
 * switch turns the back too (client.ts); the back is scenery under it. `widths`: how wide the design lays the stage, for
 * the images' `sizes`. The look (the sky, the shadows) is the design's (styles.css).
 */
export function ShotStage({ copy, back, front, widths }: { copy: SiteCopy; back: ShotName; front: ShotName; widths: StageWidths }) {
  const sizes = (f: number) => widths.from.map(([min, width]) => `(min-width: ${min}px) ${part(width, f)}`).join(", ");
  return (
    <figure className="shot-stage" data-stage>
      <div className="shot-stage-back site-tools-none">
        {/* hidden on a phone, so never fetched there; its last width only keeps to the page's rule */}
        <Shot name={back} copy={copy} sizes={`${sizes(STAGE.back.width / STAGE.width)}, 30vw`} />
      </div>
      <div className="shot-stage-front site-tools-none">
        <Shot name={front} copy={copy} sizes={`${sizes(STAGE.front.width / STAGE.width)}, ${widths.phone}`} />
      </div>
    </figure>
  );
}
