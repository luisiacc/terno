import type { SiteCopy } from "../copy";
import type { ShotName } from "./shot";

/**
 * The calm home page (plan 341), shared by Letter and Lumen: which parts it shows, in what order and with which picture,
 * so the two designs can't drift. The thirteenth round's story: two free wins (search, the AI tools' connector), then
 * “What matters” told whole (it lists what needs you, you open it, you mark it Done), who can read your mail right after
 * it, the rest of the AI (promises first, each part saying it's Terno Pro's), then the free app; pain first in every part,
 * a title and a sentence or two with its own picture (the owner). Each design lays them out its own way; the words are
 * `copy.calm`.
 */

type Reason = keyof SiteCopy["calm"]["reasons"];

/**
 * the first picture, under the hero (plan 377): the Inbox of every account, 43 unread, beside “What matters” and its
 * three lines; one picture with two windows on a transparent canvas (`shots:hero`)
 */
export const CALM_HERO = "hero" as const satisfies ShotName;

/**
 * “What matters”, answering the pain, with its picture (plan 479): a stage with the Inbox's list behind (43 unread, every
 * row veiled but three) and What matters' sheet in front with those three lines, both from `shots:stage`
 */
export const CALM_WM = { back: "wm-inbox", front: "wm-sheet" } as const satisfies { back: ShotName; front: ShotName };

/**
 * People, a stage like “What matters”' (plan 482): the People list behind (Isabella's row selected) and her page in front,
 * both from `shots:ai`'s 3× split
 */
export const CALM_PEOPLE = { back: "people-list", front: "people-page" } as const satisfies { back: ShotName; front: ShotName };

/** who can read your mail, right after the first AI (the twelfth round): an account with "Use AI with this account" off */
export const CALM_TRUST = { shot: "ai-account" } as const satisfies { shot: ShotName };

/**
 * The rest of the AI story, each part with its pictures and its Terno Pro note: promises and follow-ups first, the
 * strongest reason to pay (the thirteenth round), then the draft written in the composer, a person's page, Ask.
 */
export const CALM_AI = [
  { id: "promises", shots: ["ai-promise", "ai-followups"] },
  { id: "replies", shots: ["ai-draft"] },
  { id: "people", shots: [CALM_PEOPLE.back, CALM_PEOPLE.front] },
  { id: "ask", shots: ["ai-ask"] },
] as const satisfies readonly { id: Reason; shots: readonly ShotName[] }[];

/**
 * The free app's break: two more of its looks beside the hero's Atelier, two designs in two themes, large enough to read
 * (the twelfth round), each shown in the mode named (`dark`: the picture starts dark on the light page).
 */
export const CALM_LOOKS = [
  { id: "graphite", shot: "inbox-graphite", mode: "light" },
  { id: "nord", shot: "palette-nord", mode: "dark" },
] as const satisfies readonly { id: keyof SiteCopy["calm"]["free"]["looks"]; shot: ShotName; mode: "light" | "dark" }[];

type FreePart = { id: Reason; shot: ShotName; narrow: boolean };
/** a part drawn rather than captured (`art`): the AI tools' answer, Ask (parts/agents-ask.tsx, plan 378) */
type DrawnPart = { id: Reason; art: "agents-ask" };

/**
 * The free wins right under the hero (the thirteenth round): search across every account, then the connector for AI tools
 * (for developers, near the top). `narrow`: a list pane's picture, kept near its own size.
 */
export const CALM_EARLY = [
  { id: "search", shot: "find-detail", narrow: true },
  { id: "agents", art: "agents-ask" },
] as const satisfies readonly (FreePart | DrawnPart)[];

/** the free app's own parts after its break */
export const CALM_FREE = [{ id: "archive", shot: "archive-detail", narrow: false }] as const satisfies readonly FreePart[];

/** the closing's downloads (the hero's are `DOWNLOAD_ANCHOR`; the thirteenth round dropped the one halfway, a repeat) */
export const CLOSING_DOWNLOAD = "get";

/** the privacy page, in the page's language */
export const privacyPath = (copy: SiteCopy) => (copy.lang === "es" ? "/es/privacy/" : "/privacy/");
