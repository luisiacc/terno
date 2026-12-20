import { aiCanRun, aiFeaturesAvailable, managedRuns, type Account } from "@terno/core";
import type { AiSettings, AppSettings } from "@terno/core/rpc";

/**
 * Plans 147, 211, 298 (moved from the web for every host, plan 380): whether each AI feature shows. A free install with
 * nothing set up sees none; a local build's Dev mode switch decides there; Terno AI under Pro runs by the backend's
 * readiness. The backend enforces the same rule (`aiAllowed` in its settings), so this decides only what's offered.
 */
export const askReady = (ai: AiSettings | null | undefined): boolean => aiCanRun("ask", ai);
export const summaryReady = (ai: AiSettings | null | undefined): boolean => aiCanRun("summary", ai);

/** What the AI features' gates read of the app: its state, as `useApp` and `getApp` both give it. */
export interface AiOffer {
  devAi: unknown;
  settings: AppSettings | null;
  /** plan 211: each account's "Use AI with this account" (and "Show in What matters") */
  accounts?: readonly Pick<Account, "id" | "ai" | "feed">[];
}

/**
 * Plan 505: the person hid AI and Terno Pro's offers (Settings → AI): every gate here is closed, and nothing offers Pro.
 * Either half says it: another device's change comes as two events, the AI's settings and then all of them, and it's
 * hidden from the first (Codex's code review, 1).
 */
export const aiHidden = (s: Pick<AiOffer, "settings">): boolean => s.settings?.hideAi === true || s.settings?.ai?.hidden === true;

/** Plan 211: the account lets the AI read its mail (an account not known here, or none named, is on, its default). */
export const accountAi = (s: Pick<AiOffer, "accounts">, accountId?: number | null): boolean => accountId == null || s.accounts?.find((a) => a.id === accountId)?.ai !== false;

/**
 * Plan 147: on a local build Dev mode's switch decides, whatever the profile has saved. Elsewhere there's nothing to ask yet
 * (plan 85: no entitlement). Plan 211: for a conversation, its account's own switch too (`accountId`). Plan 298: Terno AI,
 * by the backend's readiness (never the cloud's state read here), runs whatever the switch says. Plan 505: never while hidden.
 */
export const aiAllowed = (s: AiOffer, accountId?: number | null): boolean => !aiHidden(s) && (s.devAi === null || s.settings?.devAi === true || managedRuns(s.settings?.ai)) && accountAi(s, accountId);

/** Plan 298: Terno AI's state, as the backend says it (`off` from an older one). */
export const managedState = (ai: AiSettings | null | undefined) => ai?.managed?.state ?? "off";

/**
 * Plan 147: an AI feature shows only where it can run: a free install with nothing set up sees none, and Settings → AI is
 * the way in. Plan 211: on a conversation, only where its account's AI is on (`accountId`).
 */
export const summariesOffered = (s: AiOffer, accountId?: number | null): boolean => aiAllowed(s, accountId) && summaryReady(s.settings?.ai);
/** Plan 380 (Neon's review, 2): with `accountId`, the draft's account must let the AI read its mail too (plan 211). */
export const draftingOffered = (s: AiOffer, accountId?: number | null): boolean => aiAllowed(s, accountId) && aiCanRun("writing", s.settings?.ai);
export const askOffered = (s: AiOffer): boolean => aiAllowed(s) && s.settings?.ask?.enabled === true && askReady(s.settings?.ai);
/** The AI features' own rule (plan 145, Today's first), with Dev mode's switch: what Settings shows of them. */
export const aiFeaturesOffered = (s: AiOffer): boolean => aiAllowed(s) && aiFeaturesAvailable(s.settings);
/** Today's own rule (plan 145), with the switch. `todayOffered` adds its row's setting. */
export const todayAvailable = aiFeaturesOffered;
export const todayOffered = (s: AiOffer): boolean => todayAvailable(s) && s.settings?.today?.show !== false;
/** Plan 240: What matters is there for this account's mail (its own "Show in What matters" on): what a sender's menu offers to it. */
export const whatMattersFor = (s: AiOffer, accountId: number | null | undefined): boolean => todayOffered(s) && (accountId == null || s.accounts?.find((a) => a.id === accountId)?.feed !== false);
/** These two need a provider to turn on, and what they found stays readable when a key goes. */
export const followupsOffered = (s: AiOffer, accountId?: number | null): boolean => aiAllowed(s, accountId) && s.settings?.followups?.enabled === true;
/** Plan 319: a category's note for the AI is offered where AI may run and categorizing has somewhere to go (a JEV key alone will do). */
export const categoryNoteOffered = (s: AiOffer): boolean => aiAllowed(s) && aiCanRun("categorize", s.settings?.ai);
/** Plan 333: and the AI reads it now (Smart categorization on, Ask AI for help on): what the note's dialog says when it isn't. */
export const categoryNoteRead = (s: AiOffer): boolean => categoryNoteOffered(s) && s.settings?.autoCategorize !== "off" && s.settings?.aiCategorize === true;
/**
 * Plan 434 (revision): a reply's file offer reads the ask with a model (JEV under Pro) where AI may run for the draft's
 * account and the job has somewhere to go; otherwise the rules read it.
 */
export const fileAskOffered = (s: AiOffer, accountId?: number | null): boolean => aiAllowed(s, accountId) && aiCanRun("fileAsk", s.settings?.ai);
/** Plan 511: an email whose times the rules can't settle is read by a small model, where AI may run for its account. */
export const schedulingAiOffered = (s: AiOffer, accountId?: number | null): boolean => aiAllowed(s, accountId) && aiCanRun("scheduling", s.settings?.ai);
/** Plan 519: live mail is read early for some account: one whose own switch is on (with none on, none's is). */
export const schedulingArrivalsOffered = (s: AiOffer): boolean => s.accounts?.some((a) => schedulingAiOffered(s, a.id)) === true;
/** An account's "Use AI" switch: wherever its mail can reach a model, a JEV key alone included (Codex code review, plan 434 revision). */
export const accountAiSwitchOffered = (s: AiOffer): boolean => aiFeaturesOffered(s) || fileAskOffered(s);
export const repliesOffered = (s: AiOffer, accountId?: number | null): boolean => aiAllowed(s, accountId) && s.settings?.replies?.enabled === true;
