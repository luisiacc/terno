import type { SiteCopy } from "../copy";
import { DESIGN_SHOTS, type ShotName } from "./shot";

/**
 * The calm home page (plan 341), shared by Letter and Lumen: which parts it shows, in what order and with which picture,
 * so the two designs can't drift. The eleventh round's story: the AI first (Terno Pro, each part saying so), who can read
 * your mail, then the free app; pain first in every part, a title and a sentence or two with its own picture (the owner).
 * Each design lays them out its own way; the words are `copy.calm`.
 */

type Reason = keyof SiteCopy["calm"]["reasons"];

/** the first picture, under the hero: the email app itself, the Inbox of every account with a conversation open (free) */
export const CALM_HERO = "inbox" as const satisfies ShotName;

/** “What matters”, answering the pain, with its picture: its list beside the conversation its first line opens */
export const CALM_WM = { shot: "ai-what-matters" } as const satisfies { shot: ShotName };

/** the AI story after it, each part with its picture and its Terno Pro note */
export const CALM_AI = [
  { id: "replies", shot: "ai-reply" },
  { id: "promises", shot: "ai-promise" },
  { id: "followups", shot: "ai-followups" },
  { id: "people", shot: "ai-people" },
  { id: "ask", shot: "ai-ask" },
] as const satisfies readonly { id: Reason; shot: ShotName }[];

/** who can read your mail: an account's AI switches, as Settings → Accounts shows them */
export const CALM_TRUST = { shot: "ai-account" } as const satisfies { shot: ShotName };

/** the free app's own parts, after its break (whose picture is the six designs) */
export const CALM_FREE = [
  { id: "archive", shot: "archive-detail" },
  { id: "search", shot: "search-detail" },
  { id: "agents", shot: "agents-detail" },
] as const satisfies readonly { id: Reason; shot: ShotName }[];

/** the break's picture: every one of the app's designs, in the app's order */
export const CALM_DESIGNS = DESIGN_SHOTS;

/** the closing's downloads: pricing's buttons lead there, not back to the hero (the eleventh round) */
export const CLOSING_DOWNLOAD = "get";

/** the privacy page, in the page's language */
export const privacyPath = (copy: SiteCopy) => (copy.lang === "es" ? "/es/privacy/" : "/privacy/");
