import type { SiteCopy } from "../copy";
import { DESIGN_SHOTS, type ShotName } from "./shot";

/**
 * The calm home page (plan 341), shared by Letter and Lumen: which parts it shows, in what order and with which picture,
 * so the two designs can't drift. Picture, short text, picture (the owner, the ninth round): every part is a title and a
 * sentence or two with its own picture; each design lays them out its own way, the words are `copy.calm`.
 */

type Reason = keyof SiteCopy["calm"]["reasons"];

/** the first picture, under the hero: the email app itself, the Inbox of every account with a conversation open (free) */
export const CALM_HERO = "inbox" as const satisfies ShotName;

/** “What matters”, answering the pain, with its picture */
export const CALM_WM = { shot: "ai-what-matters" } as const satisfies { shot: ShotName };

/** the parts of “What matters”, under its one line that says they run on AI with Terno Pro */
export const CALM_AI = [
  { id: "promises", shot: "ai-promise" },
  { id: "followups", shot: "ai-followups" },
  { id: "people", shot: "ai-people" },
] as const satisfies readonly { id: Reason; shot: ShotName }[];

/** the email app's own (free, no AI), each with its picture; the designs' reason shows all six designs */
export const CALM_FREE = [
  { id: "archive", shot: "archive-detail" },
  { id: "search", shot: "search-detail" },
  { id: "design", shot: null },
  { id: "local", shot: "storage-detail" },
  { id: "agents", shot: "agents-detail" },
] as const satisfies readonly { id: Reason; shot: ShotName | null }[];

/** the design reason's pictures: every one of the app's designs, in the app's order */
export const CALM_DESIGNS = DESIGN_SHOTS;

/** the privacy page, in the page's language */
export const privacyPath = (copy: SiteCopy) => (copy.lang === "es" ? "/es/privacy/" : "/privacy/");
