import {
  ASK_CLAUDE_MODEL,
  ASK_PLAN_CLAUDE_MODEL,
  ASK_PLAN_OPENAI_MODEL,
  ASK_TASK_CLAUDE_MODEL,
  ASK_TASK_OPENAI_MODEL,
  DATED_CLAUDE_MODEL,
  DATED_OPENAI_MODEL,
  DIGEST_CLAUDE_MODEL,
  DIGEST_OPENAI_MODEL,
  FILE_ASK_CLAUDE_MODEL,
  FILE_ASK_OPENAI_MODEL,
  FILTER_CLAUDE_MODEL,
  FOLLOWUP_CLAUDE_MODEL,
  FOLLOWUP_OPENAI_MODEL,
  INTENT_CLAUDE_MODEL,
  JEV_DEFAULT_MODEL,
  OPENAI_DEFAULT_MODEL,
  OPENAI_DRAFT_MODEL,
  REPLY_CHECK_CLAUDE_MODEL,
  SCHEDULING_CLAUDE_MODEL,
  SCHEDULING_OPENAI_MODEL,
  SUMMARY_CLAUDE_MODEL,
  SUMMARY_DEFAULT_MODEL,
  WRITING_CLAUDE_MODEL,
  type AiProviderId,
} from "./ai";
import type { AiSettings } from "./rpc/contract";

/**
 * Plan 168: every job `AiService.forTask` runs. `voice`, `intent` and `reply` are drafting's; `askPlan` is Ask's planner
 * (it also tells a question from an action); `ask` answers, and plans and checks actions (plan 365); `replyCheck` is
 * Reply ready's check. `askTask` turns an Ask sentence into a draft, a reply, a
 * forward or a reminder (plan 446). Plan 434 (revision): `fileAsk` reads which file a reply's asker wants sent again. Plan 511:
 * `scheduling` reads what an email the rules can't settle arranges.
 */
export const AI_JOBS = ["summary", "writing", "voice", "intent", "reply", "replyCheck", "ask", "askPlan", "askTask", "followup", "dated", "digest", "filter", "categorize", "fileAsk", "scheduling"] as const;
export type AiJob = (typeof AI_JOBS)[number];

export interface AiRoute {
  provider: AiProviderId;
  model: string;
}

/** Claude and OpenAI are reached by key: Terno picks the model (plan 168). */
export type KeyedProvider = "anthropic" | "openai";
export const routedByKeys = (provider: AiProviderId): provider is KeyedProvider => provider === "anthropic" || provider === "openai";

/** Pro's routing, by job, on each provider (plan 168's table). */
const MODELS: Record<KeyedProvider, Record<AiJob, string>> = {
  anthropic: {
    summary: SUMMARY_CLAUDE_MODEL,
    writing: WRITING_CLAUDE_MODEL,
    voice: WRITING_CLAUDE_MODEL,
    reply: WRITING_CLAUDE_MODEL,
    intent: INTENT_CLAUDE_MODEL,
    replyCheck: REPLY_CHECK_CLAUDE_MODEL,
    ask: ASK_CLAUDE_MODEL,
    askPlan: ASK_PLAN_CLAUDE_MODEL,
    askTask: ASK_TASK_CLAUDE_MODEL,
    followup: FOLLOWUP_CLAUDE_MODEL,
    dated: DATED_CLAUDE_MODEL,
    digest: DIGEST_CLAUDE_MODEL,
    filter: FILTER_CLAUDE_MODEL,
    categorize: FILTER_CLAUDE_MODEL,
    fileAsk: FILE_ASK_CLAUDE_MODEL,
    scheduling: SCHEDULING_CLAUDE_MODEL,
  },
  openai: {
    summary: SUMMARY_DEFAULT_MODEL,
    writing: OPENAI_DRAFT_MODEL,
    voice: OPENAI_DRAFT_MODEL,
    reply: OPENAI_DRAFT_MODEL,
    intent: OPENAI_DEFAULT_MODEL,
    replyCheck: OPENAI_DEFAULT_MODEL,
    ask: OPENAI_DEFAULT_MODEL,
    askPlan: ASK_PLAN_OPENAI_MODEL,
    askTask: ASK_TASK_OPENAI_MODEL,
    followup: FOLLOWUP_OPENAI_MODEL,
    dated: DATED_OPENAI_MODEL,
    digest: DIGEST_OPENAI_MODEL,
    filter: OPENAI_DEFAULT_MODEL,
    categorize: OPENAI_DEFAULT_MODEL,
    fileAsk: FILE_ASK_OPENAI_MODEL,
    scheduling: SCHEDULING_OPENAI_MODEL,
  },
};

/**
 * The owner (plan 168): with both keys, Sonnet drafts and Luna does the small things: summaries, follow-ups, dated items
 * (plan 204), the digest, Reply ready's check and reading a drafting instruction. Ask's planner isn't one: it never leaves
 * the answer's provider (plan 141 §6), so a question goes to one company. Filters and categories stay on Opus.
 */
const SMALL_JOBS: ReadonlySet<AiJob> = new Set(["summary", "followup", "dated", "digest", "replyCheck", "intent", "fileAsk", "scheduling"]);
/** Plan 134: what JEV runs whenever it has a key (it only picks among choices); plan 434's revision: the asked-for file too. */
const JEV_JOBS: ReadonlySet<AiJob> = new Set(["categorize", "fileAsk"]);

/** A saved key that can be sent: readable, and for the endpoint it would go to. One that can't leaves the job to the other key. */
const usable = (key: AiSettings["keys"][AiProviderId]): boolean => key?.hasKey === true && key.keyUnreadable !== true && key.keyConfirmed !== false;

/** What routing reads of the AI settings: never a task's old choice (plan 168: they're ignored). */
export type RouteFields = Pick<AiSettings, "provider" | "model"> & { keys?: AiSettings["keys"]; managed?: AiSettings["managed"]; hidden?: boolean };

/**
 * Plan 298: Terno AI runs every job (paused included: the features stay where they are, and say why they wait). The
 * gates read this from the backend's readiness, never from the cloud.
 */
export const managedRuns = (ai: Pick<RouteFields, "managed"> | null | undefined): boolean => ai?.managed?.state === "on" || ai?.managed?.state === "paused";

/** Plan 298: Pro holds the AI setup (running it, or waiting for the user's yes): the user's own provider and keys, JEV's too, are kept and not shown. */
export const managedOwnsAi = (ai: Pick<RouteFields, "managed"> | null | undefined): boolean => managedRuns(ai) || ai?.managed?.state === "needsConsent";

/** Pro's routing with both keys and JEV's (plan 168's table): every provider can run, so each job goes where Pro sends it. */
function keyedRoute(job: AiJob, claude: boolean, openai: boolean, jev: boolean): AiRoute | null {
  if (JEV_JOBS.has(job) && jev) return { provider: "jev", model: JEV_DEFAULT_MODEL };
  if (!claude && !openai) return null;
  const provider: KeyedProvider = SMALL_JOBS.has(job) ? (openai ? "openai" : "anthropic") : claude ? "anthropic" : "openai";
  return { provider, model: MODELS[provider][job] };
}

/**
 * Plan 168: the one rule for what runs a job, read by the backend (`AiService.targetFor`), the core gates and Settings.
 *
 * - Claude or OpenAI configured: the saved keys decide, never a saved model. The small jobs (`SMALL_JOBS`) on OpenAI when
 *   it has a key, everything else on Claude when it has one; each on the other when only that one has a key. On OpenAI,
 *   drafting runs on Sol and the rest on Luna. Both keys is Pro.
 * - A local server or an OpenAI-compatible service: the configured provider and the model the user set, for every job:
 *   Terno can't know which models exist there.
 * - Categorizing on JEV whenever it has a key (plan 134); which file a reply's asker means (plan 434) too, except over a
 *   local server or a service, which keeps it. Null: nothing can run it.
 * - Plan 298: under Pro, Terno AI's: Pro's routing on all three, whatever is saved; nothing before the user's yes, nor,
 *   after Pro, on what's saved here before they confirm it.
 * - Plan 505: nothing at all while AI is hidden, whatever is set up.
 */
export function routeFor(job: AiJob, ai: RouteFields): AiRoute | null {
  if (ai.hidden) return null;
  // waiting for the user's word: Pro's yes, or (Pro over) their own provider's
  if (ai.managed?.state === "needsConsent" || ai.managed?.state === "ownNeedsConfirm") return null;
  // plan 446 (the owner, 2026-12-13): under Pro, Sol orchestrates tasks; own keys keep them on Claude when it has one
  if (managedRuns(ai)) return job === "askTask" ? { provider: "openai", model: ASK_TASK_OPENAI_MODEL } : keyedRoute(job, true, true, true);
  const jev = usable(ai.keys?.jev);
  if (routedByKeys(ai.provider)) return keyedRoute(job, usable(ai.keys?.anthropic), usable(ai.keys?.openai), jev);
  // a local server or a service keeps its own model for everything but categorizing: a JEV key saved to sort mail never
  // pulls a local user's replies out to JEV (plan 434's revision, Codex critique 1)
  if (ai.provider === "none" || ai.provider === "jev") return JEV_JOBS.has(job) && jev ? { provider: "jev", model: JEV_DEFAULT_MODEL } : null;
  if (job === "categorize" && jev) return { provider: "jev", model: JEV_DEFAULT_MODEL };
  return { provider: ai.provider, model: ai.model };
}

/** A local server or a compatible service can run as it's set up: a model, its endpoint, and its key where it needs one (readable, for this endpoint). */
function configuredReady(ai: AiSettings): boolean {
  if (ai.provider === "none" || ai.keyUnreadable || !ai.model.trim()) return false;
  const preset = ai.preset ?? "custom";
  // custom and Azure have no endpoint of their own: they need the one saved
  if (ai.provider === "compatible" && !ai.baseURL && (!ai.preset || preset === "custom" || preset === "azure")) return false;
  return ai.provider !== "compatible" || preset === "custom" || (ai.hasKey && ai.keyConfirmed);
}

/** Plan 168: whether a job can run, by `routeFor` and the key it would use. The backend has the last word (an endpoint's policy). */
export function aiCanRun(job: AiJob, ai: AiSettings | null | undefined): boolean {
  if (!ai) return false;
  const route = routeFor(job, ai);
  if (!route) return false;
  // a keyed route is to a usable key already; Terno AI's is to the relay, whatever is set up here
  return route.provider === ai.provider && !routedByKeys(ai.provider) && !managedRuns(ai) ? configuredReady(ai) : true;
}

/**
 * The AI can really run: drafting has somewhere to go. AI features are offered only then; otherwise they could only fail.
 * On keys every job goes to a provider with a key, so drafting's answer is every job's but categorizing's.
 */
export function aiReady(ai: AiSettings | null | undefined): ai is AiSettings {
  return aiCanRun("writing", ai);
}
