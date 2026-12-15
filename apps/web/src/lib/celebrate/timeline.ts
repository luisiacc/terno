/**
 * Plan 465 §6: the First snowfall's clock, in milliseconds. The one exception to the 100 ms motion cap the owner made
 * for this switch alone (2026-12-14: "doesn't matter that's fine because this is a unique animation, go with A"): it
 * plays once, from the card's click, and never repeats; with motion off or reduced it doesn't play at all (the palette
 * changes at once). Every duration and delay the switch uses is here, so the whole of it is read in one place.
 */
export const SNOWFALL = {
  /** snow falls over the old colours this long before they change */
  lead: 650,
  /** the new colours spread out from the card's button, like frost */
  reveal: 1300,
  /** the tree starts going up this long after the colours begin to change */
  build: 700,
  /** after the reveal, the snow keeps falling this long */
  hold: 2600,
  /** then the flakes still falling fade out over this */
  snowFade: 1400,
  sky: { duration: 900 },
  spark: { delay: 300, step: 120, duration: 500 },
  moon: { delay: 100, duration: 900 },
  hill: { step: 90, duration: 650 },
  fir: { delay: 250, step: 35, duration: 380 },
  cabin: { delay: 380, duration: 520 },
  trunk: { delay: 520, duration: 220 },
  /** the four tiers, bottom first, each landing with a little bounce */
  tier: { delay: 640, step: 170, duration: 460 },
  garland: { delay: 1300, duration: 700 },
  bauble: { delay: 1500, step: 50, duration: 340 },
  light: { delay: 2100, step: 55, duration: 360 },
  /** the star drops in turning, flares, and throws a ring of rays */
  star: { delay: 2650, duration: 720, flare: 560, glow: 900, rays: 700 },
  glint: { delay: 3100, step: 140, duration: 600 },
} as const;

/** the longest the switch can run, the last flakes included (a test holds the run to it) */
export const SNOWFALL_MAX_MS = SNOWFALL.lead + Math.max(SNOWFALL.reveal + SNOWFALL.hold + SNOWFALL.snowFade, SNOWFALL.build + SNOWFALL.glint.delay + SNOWFALL.glint.step + SNOWFALL.glint.duration);

/** an overshoot, for what lands (Astra's and the prototype's curve) */
export const OVERSHOOT = "cubic-bezier(.34,1.56,.64,1)";
export const EASE_OUT = "cubic-bezier(.2,.8,.2,1)";
export const EASE_IN_OUT = "cubic-bezier(.7,0,.2,1)";
