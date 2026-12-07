import type { SiteCopy } from "../copy";
import { GITHUB } from "../site";
import { DESIGN_SHOTS, type ShotName } from "./shot";

/**
 * The calm home page (plan 341), shared by Letter and Lumen: which reasons it gives, in what order and with which
 * picture, so the two designs can't drift. Each design lays them out its own way; the words are `copy.calm`.
 */

type Reason = keyof SiteCopy["calm"]["reasons"];

/** the app's window on “What matters”, under the hero's words: the first thing the page shows of the app (plan 341) */
export const CALM_HERO = "ai-what-matters" as const satisfies ShotName;

/** the pain, with “What matters” answering it in words (the hero's picture shows it), then a promise of yours as it keeps it */
export const CALM_WM = { under: "promises", shot: "ai-promise" } as const satisfies { under: Reason; shot: ShotName };

/** what keeps track for you (runs on AI, which the group says once): Follow-ups peeks up into a stage, People is wide */
export const CALM_TRACK = [
  { id: "followups", shot: "ai-followups" },
  { id: "people", shot: "ai-people" },
] as const satisfies readonly { id: Reason; shot: ShotName }[];

/** what stays out of your way (no AI): the archive offer, search, and the app's designs */
export const CALM_QUIET = [
  { id: "archive", shot: "archive-detail" },
  { id: "search", shot: "search-detail" },
  { id: "design", shot: null },
] as const satisfies readonly { id: Reason; shot: ShotName | null }[];

/** the design reason's pictures: every one of the app's designs, in the app's order */
export const CALM_DESIGNS = DESIGN_SHOTS;

/** where the trust numbers come from: each is measured and enforced by a test there */
export const PERFORMANCE_URL = `${GITHUB}/blob/main/docs/PERFORMANCE.md`;

/** the privacy page, in the page's language */
export const privacyPath = (copy: SiteCopy) => (copy.lang === "es" ? "/es/privacy/" : "/privacy/");
