/**
 * The app's window pictures on a phone (plan 341): each shows its list pane, so the whole picture is drawn this many times
 * the frame's width (its window's width over the pane's, styles.css `.site-app-shot`). The `sizes` a phone gets from it, so
 * a browser picks the file that width needs and no larger (Codex review: `400vw` sent 1× phones the 2× file).
 */
export const APP_CROPS = {
  /** the hero's Inbox: a 1520 px window, its 406 px list pane */
  "site-app-hero": 1520 / 406,
  /** “What matters” with nothing open: a 1440 px window, its 682 px column */
  "site-app-wm": 1440 / 682,
  /** People: a 1280 px window, its 406 px list pane */
  "site-app-people": 1280 / 406,
} as const;

export type AppCrop = keyof typeof APP_CROPS;

/** the phone's `sizes` term for a crop, the frame being `frame` wide (a CSS length) */
export const phoneSize = (crop: AppCrop, frame: string) => `calc((${frame}) * ${APP_CROPS[crop].toFixed(3)})`;
