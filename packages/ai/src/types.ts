import { textRef, type AiErrorKind, type AiProviderId, type Capabilities, type CompatiblePreset, type FilterRule, type ModelInfo, type OutputMode, type TextRef } from "@terno/core";
import type { Localized } from "@terno/i18n";
import type { z } from "zod";
import type { AnswerFromMailInput, AnswerFromMailOptions, AnswerFromMailResult, AskPlanResult, PlanAskInput } from "./ask";
import type { PlanTaskInput, TaskTurn, TaskTurnInput } from "./ask-task";
import type { SentMailInput, SentMailResult } from "./followups";
import type { DatedInput, DatedResult } from "./dated";
import type { ActionPlan } from "@terno/core";
import type { CheckCandidatesInput, PlanActionInput } from "./actions";
import type { DigestInput, DigestOutputItem } from "./digest";
import type { NeedsReplyInput, NeedsReplyResult } from "./replies";
import type { SummarizeInput, ThreadSummaryResult } from "./summarize";
import type { ComposeInput, ComposeOptions, ComposeResult, FillOptions, FillResult, JudgeVoiceInput, JudgeVoiceResult, ParseIntentInput, ParseIntentResult } from "./writing";
import type { ReadDraftInput, ReadDraftResult } from "./draft-read";

export type { AiErrorKind, AiProviderId, Capabilities, CompatiblePreset, ModelInfo, OutputMode, PresetDescriptor, ProviderDescriptor } from "@terno/core";

export interface ProviderConfig {
  id: AiProviderId;
  model: string;
  baseURL?: string;
  preset?: CompatiblePreset;
  apiKey: string | null;
  capabilities?: Capabilities;
  /**
   * Plan 298: an endpoint that isn't OpenAI's own host but takes its explicit prompt-cache fields (Terno's relay, which
   * passes them through): sent as to OpenAI (plan 291). Unset, only OpenAI's own host gets them.
   */
  explicitCache?: boolean;
  /** ALWAYS the backend's network-policy fetch: SDKs never get to open sockets on their own */
  fetch: typeof fetch;
  /**
   * The page's origin when the backend runs in a browser (the web build's
   * worker). The SDKs then opt in to running there (they refuse by default to
   * keep a site's own key out of its pages; this key is the user's, kept on
   * this device), and a failed connection may be a server that doesn't allow
   * this origin (CORS): local servers say how to allow it.
   */
  browserOrigin?: string;
  timeoutMs: number;
  maxRetries: number;
}

/**
 * A stretch of a prompt. `cache`: end a cacheable prefix here, for a prefix that is byte-identical across calls and
 * recurs within minutes (plan 291). Anthropic gets a breakpoint, OpenAI's models that take explicit caching an explicit
 * one; other servers just concatenate. A request with no mark caches nothing where the server lets us say so.
 */
export interface PromptBlock {
  text: string;
  cache?: boolean;
}

export type PromptText = string | readonly PromptBlock[];

/** Half of a character outside the BMP (an emoji): what a cut by UTF-16 length can leave at either end of a clip. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * Plan 365: text as every server can read it. A lone surrogate goes out as a `\ud83c` escape with no partner, which
 * Anthropic refuses as invalid JSON (400, the whole request lost, on real mail with emoji); it becomes U+FFFD here, at
 * the wire, whatever cut made it.
 */
export const wellFormed = (text: string): string => text.replace(LONE_SURROGATE, "\uFFFD");

export function wellFormedPrompt(content: PromptText): PromptText {
  if (typeof content === "string") return wellFormed(content);
  return content.map((b) => ({ ...b, text: wellFormed(b.text) }));
}

/** A prompt's text in order, for servers with no notion of blocks. */
export function promptText(content: PromptText): string {
  return typeof content === "string" ? content : blockTexts(content).join("");
}

/**
 * Blocks as a server's own parts, each but the last ending in the blank line that separates them, unless it ends in a
 * line break of its own (a block split from one text carries its separator): every server reads the same characters,
 * in parts or flattened. Anthropic's blocks go as written, as they always have.
 */
export function blockTexts(blocks: readonly PromptBlock[]): string[] {
  return blocks.map((b, i) => (i < blocks.length - 1 && !b.text.endsWith("\n") ? `${b.text}\n\n` : b.text));
}

/** Some block of it ends a cacheable prefix. */
export const marksCache = (content: PromptText): boolean => typeof content !== "string" && content.some((b) => b.cache);

export interface ChatMsg {
  role: "user" | "assistant";
  content: PromptText;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  /** tokens served from the provider's prompt cache (cheaper), and written to it */
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export type Effort = "low" | "medium" | "high";

/**
 * Plan 300: a background request a person may come to want now (a summary asked for while the worker's own run of that
 * conversation waits its turn): once promoted, the limiter lets it go as theirs would.
 */
export interface RequestPriority {
  readonly promoted: boolean;
  /** called once when promoted; returns how to stop listening */
  onPromote(listener: () => void): () => void;
  /** plan 540: it may go while the phone is behind other apps (absent: it waits for the front, plan 381) */
  readonly away?: AwayPass;
}

/** Plan 540 (2c): a request's leave to go while the phone is away, counted by whoever gives it. */
export interface AwayPass {
  /** still good: the request needn't wait for the front */
  open(): boolean;
  /** one request is about to reach the provider from behind: false, it may not */
  take(): boolean;
}

export interface CompletionRequest {
  system: PromptText;
  messages: ChatMsg[];
  output: OutputMode;
  schema?: { name: string; zod: z.ZodType };
  maxTokens: number;
  signal: AbortSignal;
  /** how hard to think, where the model takes it; default low */
  effort?: Effort;
  /**
   * OpenAI's `reasoning_effort`, on the models that document it. Left out, they think at their default (medium): every
   * job was tuned there, so a job sets it only once it's measured at another (plan 202).
   */
  reasoningEffort?: Effort;
  /**
   * OpenAI's `verbosity` (the answer's length, not the thinking's), on the models that take `reasoning_effort`. Left out,
   * their default (medium). Plan 279: measured per job before a job sets it.
   */
  verbosity?: "low" | "medium" | "high";
  /** plan 300: background work a person can raise while it waits (the limiter reads it; providers never see it) */
  priority?: RequestPriority;
}

export interface Completion {
  text: string;
  stop: "end" | "length" | "refusal";
  usage?: Usage;
}

/**
 * What a stream yields: text deltas, then exactly one `done`. Failures throw an
 * AiError. Text already yielded before a throw is the caller's to keep or drop.
 */
export type StreamEvent = { type: "delta"; text: string } | { type: "done"; stop: Completion["stop"]; usage?: Usage };

/** One wire protocol. Transports know nothing about tasks (filters, classification). */
export interface ModelTransport {
  complete(req: CompletionRequest): Promise<Completion>;
  /** optional: streamCompletion falls back to one chunk from complete() */
  stream?(req: CompletionRequest): AsyncIterable<StreamEvent>;
  listModels?(signal: AbortSignal): Promise<ModelInfo[]>;
}

export interface FilterGenerationContext {
  now: number;
  categories: { id: number; name: string }[];
  accounts: { id: number; email: string; displayName: string }[];
}

export interface GeneratedFilter {
  name: string;
  rule: FilterRule;
  explanation: string;
}

/** What a choice means, shown beside its label as data (never as instructions): plan 134. */
export interface LabelEvidence {
  name: string;
  /** plan 319: what the user wrote about what belongs there, their own words */
  note?: string;
  samples: { fromName: string; fromDomain: string; subject: string }[];
}

export interface ClassifyInput<L extends string> {
  /** Opaque IDs must be unique within this batch. */
  items: { id: string; text: string }[];
  labels: readonly L[];
  instructions: string;
  /** by label */
  evidence?: Partial<Record<L, LabelEvidence>>;
}

/** What backend handlers use. Tasks are a prompt + schema run through the shared ladder. */
export interface AiTasks {
  readonly providerId: AiProviderId;
  readonly local: boolean;
  /** the model these tasks run on, for provenance and budgets */
  readonly model: string;
  /** its reported confidence can decide on its own (hosted or keyed JEV); others only suggest (plan 134) */
  readonly calibrated: boolean;
  /** the model's context window, when known */
  readonly contextTokens: number | null;
  /** the endpoint they talk to: one model id can sit behind several (plan 132 revision 5) */
  readonly endpoint: string | null;
  /** which server of a compatible kind this is: part of where mail goes (a study's consent) */
  readonly preset?: CompatiblePreset | null;
  generateFilter(prompt: string, ctx: FilterGenerationContext, signal?: AbortSignal): Promise<GeneratedFilter>;
  /** plan 132: a conversation's summary; items citing a message that isn't in it are dropped */
  summarize(input: SummarizeInput, signal?: AbortSignal, priority?: RequestPriority): Promise<ThreadSummaryResult>;
  /** plan 133: a draft in the user's voice, streamed; a refusal throws, and text past a failure is the caller's to keep */
  compose(input: ComposeInput, options: ComposeOptions): Promise<ComposeResult>;
  /** plan 133: what counting can't say about how someone writes; the notes come back through the local screen */
  judgeVoice(input: JudgeVoiceInput, signal?: AbortSignal): Promise<JudgeVoiceResult>;
  /** plan 133: who an instruction is for, from the names it matched. Carries no mail. */
  parseIntent(input: ParseIntentInput, signal?: AbortSignal): Promise<ParseIntentResult>;
  /** plan 163: instruction or email, and which maybe-gaps are gaps, from what they typed alone. Carries no mail. */
  readDraft(input: ReadDraftInput, signal?: AbortSignal): Promise<ReadDraftResult>;
  /** plan 163: their email's gaps filled, from the material a draft gets, streamed gap by gap; a refusal throws */
  fill(input: ComposeInput, options: FillOptions): Promise<FillResult>;
  /** plan 142: what a message you sent promises, who it waits on, what it keeps */
  readSentMail(input: SentMailInput, signal?: AbortSignal): Promise<SentMailResult>;
  /** plan 280: what a person's message promises you, and which of their open promises to you it keeps, moves or withdraws */
  readTheirMail(input: import("./their-promises").TheirMailInput, signal?: AbortSignal): Promise<import("./their-promises").TheirMailResult>;
  /** plan 204: what a message you got has with a date that matters to you, and which of your open items it settles */
  readDates(input: DatedInput, signal?: AbortSignal, priority?: RequestPriority): Promise<DatedResult>;
  /** plan 249: the What matters box's words into checked rules (sees no mail) */
  compilePreferences(input: import("./preferences").CompilePreferencesInput, signal?: AbortSignal): Promise<import("@terno/core").CompiledPreferences>;
  /** plan 249: which semantic rules apply to which of a few rows, each with evidence from the row */
  matchPreferences(input: import("./preferences").MatchInput, signal?: AbortSignal): Promise<import("./preferences").MatchResult>;
  /** plan 249: what a show rule asked for in one admitted message */
  readWanted(input: import("./preferences").WantedInput, signal?: AbortSignal): Promise<import("./preferences").WantedResult>;
  /** plan 145: which of these are newsletters, with a line on each */
  digestNewsletters(input: DigestInput, signal?: AbortSignal, priority?: RequestPriority): Promise<DigestOutputItem[]>;
  /** plan 144: does this mail want an answer? Plan 339: and the ways it could be answered */
  needsReply(input: NeedsReplyInput, signal?: AbortSignal): Promise<NeedsReplyResult>;
  /** plan 143: a sentence into a rule and an action; null: it can't be done from a sentence. Sees no mail. */
  planAction(input: PlanActionInput, signal?: AbortSignal): Promise<ActionPlan | null>;
  /** plan 143: which groups of senders and subjects don't fit: it can only remove. `budget`: the operation's requests left, repairs included. */
  checkCandidates(input: CheckCandidatesInput, o: { outputTokens: number; budget: { left: number }; signal?: AbortSignal }): Promise<string[]>;
  /** plan 141: what to look for. Sees no mail, except what an earlier answer quotes, as material. */
  planAsk(input: PlanAskInput, signal?: AbortSignal): Promise<AskPlanResult>;
  /** plan 446: a sentence as one task's plan, checked against the sentence and frozen. Sees no mail. */
  planTask(input: PlanTaskInput, signal?: AbortSignal): Promise<import("@terno/core").TaskPlan>;
  /** plan 446: one turn of a task's read-only loop. `budget`: the task's requests left, repairs included. */
  taskTurn(input: TaskTurnInput, o: { budget: { left: number }; signal?: AbortSignal }): Promise<TaskTurn>;
  /** plan 141: an answer from the given mail, streamed; a refusal throws */
  answerFromMail(input: AnswerFromMailInput, options: AnswerFromMailOptions): Promise<AnswerFromMailResult>;
  /** plan 434 (revision): which of the files the user sent someone their email asks for, if any (at most two requests) */
  pickAskedFile(input: import("./file-ask").FileAskInput, signal?: AbortSignal): Promise<import("./file-ask").FileAskResult>;
  /** plan 511: what a conversation arranges, when the rules can't say; null: nothing for the user (at most two requests) */
  readScheduling(input: import("./scheduling").SchedulingInput, signal?: AbortSignal): Promise<import("@terno/core").SchedulingReading | null>;
  /** One result per input, in input order; malformed responses are repaired or rejected as a whole. */
  classify<L extends string>(input: ClassifyInput<L>, signal?: AbortSignal): Promise<{ id: string; label: L | null; confidence: number }[]>;
  /** declared only; built with the categorization agent */
  embed?: (texts: string[], signal?: AbortSignal) => Promise<Float32Array[]>;
}

export class AiError extends Error {
  /** the provider (or the configuration) said no: shown to the user, never reported */
  readonly expected = true;
  /** set when the message is a catalog message (L()): the renderer translates it */
  readonly i18n?: TextRef;
  /** plan 362: how long the provider asked to be left alone (its `Retry-After`), when it said */
  readonly retryAfterMs?: number;
  constructor(
    message: string | Localized,
    readonly kind: AiErrorKind,
    detail: { retryAfterMs?: number | null } = {},
  ) {
    super(typeof message === "string" ? message : message.message);
    this.name = "AiError";
    const i18n = textRef(message);
    if (i18n) this.i18n = i18n;
    if (detail.retryAfterMs != null) this.retryAfterMs = detail.retryAfterMs;
  }
}
