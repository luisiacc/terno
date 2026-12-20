/** AI provider vocabulary shared by the backend, the RPC contract and the renderer. */
export const AI_PROVIDER_IDS = ["anthropic", "openai", "compatible", "ollama", "lmstudio", "jev", "fake", "none"] as const;
export type AiProviderId = (typeof AI_PROVIDER_IDS)[number];

/** What a provider and model can be chosen for (plan 131). */
export const AI_TASK_NAMES = ["summary", "writing", "categorize", "ask", "followup", "digest", "dated"] as const;
export type AiTaskName = (typeof AI_TASK_NAMES)[number];

/** Which provider and model runs a task, when the user chose. */
export interface AiTaskTarget {
  provider: AiProviderId;
  model: string;
}

/** The defaults the user decided (plan 131 §2); a choice in Settings wins. */
export const WRITING_CLAUDE_MODEL = "claude-sonnet-5-5";
export const SUMMARY_DEFAULT_MODEL = "gpt-6-luna";
/** "Use Claude" for summaries: they run on every new mail, so never the install's default Opus. */
export const SUMMARY_CLAUDE_MODEL = "claude-haiku-5-5";
export const INTENT_CLAUDE_MODEL = "claude-haiku-5-5";
export const JEV_DEFAULT_MODEL = "jev-latest";

/** Plan 146: what a local build's Dev mode reads, by the provider each runs. */
export const DEV_AI_ENV = { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY", jev: "JEV_API_KEY" } as const;
export type DevAiProvider = keyof typeof DEV_AI_ENV;
export const DEV_AI_PROVIDERS = Object.keys(DEV_AI_ENV) as DevAiProvider[];
export type DevAiKeys = Partial<Record<DevAiProvider, string>>;
export const isDevAiProvider = (provider: string): provider is DevAiProvider => provider in DEV_AI_ENV;

/** The ones set to something. */
export function devAiKeys(env: Record<string, string | undefined>): DevAiKeys {
  const keys: DevAiKeys = {};
  for (const provider of DEV_AI_PROVIDERS) {
    const value = env[DEV_AI_ENV[provider]]?.trim();
    if (value) keys[provider] = value;
  }
  return keys;
}
/** Plan 142: a small model reads each message you send. */
export const FOLLOWUP_CLAUDE_MODEL = "claude-haiku-5-5";
export const REPLY_CHECK_CLAUDE_MODEL = "claude-haiku-5-5";
export const DIGEST_CLAUDE_MODEL = "claude-haiku-5-5";
export const DIGEST_OPENAI_MODEL = "gpt-6-luna";
export const FOLLOWUP_OPENAI_MODEL = "gpt-6-luna";
/** Plan 204: a small model reads new mail with a date in it, as it reads what you send. */
export const DATED_CLAUDE_MODEL = "claude-haiku-5-5";
export const DATED_OPENAI_MODEL = "gpt-6-luna";
/** Plan 141 §6: a cheap model writes the searches, Sonnet 5.5 answers. Planning never leaves the answer's provider. */
export const ASK_CLAUDE_MODEL = "claude-sonnet-5-5";
export const ASK_PLAN_CLAUDE_MODEL = "claude-haiku-5-5";
export const ASK_PLAN_OPENAI_MODEL = "gpt-6-luna";
/** Plan 434 (revision): which file someone asks to have sent again, a small question: JEV where it has a key, else these. */
export const FILE_ASK_CLAUDE_MODEL = "claude-haiku-5-5";
export const FILE_ASK_OPENAI_MODEL = "gpt-6-luna";
/** Plan 511: what an email the rules can't settle arranges, read when its conversation shows. */
export const SCHEDULING_CLAUDE_MODEL = "claude-haiku-5-5";
export const SCHEDULING_OPENAI_MODEL = "gpt-6-luna";
/** Plan 446: Ask's tasks (draft, reply, forward, remind) are orchestrated by Sonnet on Claude and Sol on OpenAI, both at low effort. */
export const ASK_TASK_CLAUDE_MODEL = "claude-sonnet-5-5";
export const ASK_TASK_OPENAI_MODEL = "gpt-6-sol";
/** Plan 168: filters and categorizing on Claude, as they ran on its default profile (`@terno/ai`'s DEFAULT_ANTHROPIC_MODEL). */
export const FILTER_CLAUDE_MODEL = "claude-opus-5-5";
/** Plan 168: OpenAI's model for everything but drafting (the owner: "others on luna"). */
export const OPENAI_DEFAULT_MODEL = "gpt-6-luna";
/** Plan 168, the owner: with only an OpenAI key, drafting runs on Sol. Its price isn't known to Terno, so it's counted dear. */
export const OPENAI_DRAFT_MODEL = "gpt-6-sol";

/** Plan 132: what a summary can point out. Plan 279's panel: `waiting`, what someone else owes the reader (never counted as an ask). */
export const SUMMARY_ITEM_KINDS = ["decision", "date", "action", "question", "waiting"] as const;
export type SummaryItemKind = (typeof SUMMARY_ITEM_KINDS)[number];

export interface AiSummaryItem {
  kind: SummaryItemKind;
  text: string;
  /** the message it's in: never one the thread doesn't hold */
  messageId: number;
  /** plan 279's panel: the day it's due (YYYY-MM-DD), so a passed one reads as overdue */
  due?: string;
  /** plan 279's panel: an action done by replying to this conversation (only then does it offer Reply); absent: yes */
  byReply?: boolean;
}

/** A conversation's summary, as the reader shows it. Plain text, never HTML. */
export interface AiSummary {
  threadId: number;
  summary: string;
  items: AiSummaryItem[];
  /**
   * Plan 279: what changed from `from` on (the first message new to the reader when it was made); `text` is empty when
   * nothing did, and `from` still puts its rows first. It stays until newer mail replaces the summary.
   */
  since?: { from: number; text: string };
  /** who wrote it, for its tooltip */
  provider: AiProviderId;
  model: string;
  generatedAt: number;
}

/**
 * `stale`: there was one, but the conversation has changed since. `failed` (plan 279's panel): the automatic one for its
 * new mail couldn't be made, while that mail is unread: the card says so, with Try again.
 */
export type AiSummaryRead = { state: "none" } | { state: "stale" } | { state: "failed" } | { state: "ready"; summary: AiSummary };

/** `waitingBody`: the newest message's text isn't here yet. */
export type AiSummarizeResult = { status: "ready"; summary: AiSummary } | { status: "waitingBody" };

/** What Settings says about the automatic summaries: `blockedBy` while they've stopped, `lastError` after one failed. */
export interface AiSummariesStatus {
  pending: number;
  blockedBy: { kind: AiErrorKind; message: string; i18n?: import("./rpc/envelope").I18nRef; limit?: "daily" | "monthly" } | null;
  lastError: AiErrorKind | null;
}

export const COMPATIBLE_PRESETS = ["openrouter", "groq", "together", "azure", "custom"] as const;
export type CompatiblePreset = (typeof COMPATIBLE_PRESETS)[number];

/** How the model is asked for JSON, strongest first (see the fallback ladder). */
export type OutputMode = "json_schema" | "json_object" | "text";

/** Static registry entry; also sent to the UI. */
export interface ProviderDescriptor {
  id: AiProviderId;
  label: string;
  /** compatible is "by-url": a loopback endpoint makes it local */
  locality: "local" | "cloud" | "by-url";
  needsKey: boolean;
  defaultBaseURL?: string;
  presets?: CompatiblePreset[];
  declared: { output: OutputMode; embeddings: boolean };
  discovery: "openai" | "ollama" | "lmstudio" | "anthropic" | "jev" | "none";
}

export interface PresetDescriptor {
  id: CompatiblePreset;
  label: string;
  baseURL?: string;
  needsKey: boolean;
}

export interface Capabilities {
  output: OutputMode;
  contextTokens: number | null;
  embeddings: boolean;
  /** null: declared by the provider, never observed by Test connection */
  probedAt: number | null;
}

export interface ModelInfo {
  id: string;
  label?: string;
  contextTokens?: number;
  sizeBytes?: number;
  loaded?: boolean;
}

export type AiErrorKind =
  | "invalid_output"
  | "refused"
  | "auth"
  | "rate_limited"
  | "unavailable"
  | "timeout"
  | "blocked"
  | "not_configured"
  | "unsupported"
  | "cancelled"
  /** plan 298: Terno AI's cost guard stopped it until a date (the relay's `ai_guard`): nothing tries again before then */
  | "paused";
