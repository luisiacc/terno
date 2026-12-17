import { signatureImageHash, WAITING_WINDOW_MS, WRITING_ONE_OFF_MAX, type ReplyAnswerOffer, type ThreadDetail } from "@terno/core";
import type { ParamsOf } from "@terno/core/rpc";
import { validRecipients, type DraftFields } from "./draft-fields";

/**
 * Plan 133's writing, as every host asks it (plan 380 §5, moved from the web's ai-draft for the phone): the styles a
 * draft can be asked in, and the `ai.compose` request a draft's fields make. The styles are words for the model, never
 * shown: the desktop's strip sends them as its Shorter and Warmer, the phone's bar as its refinements (plan 462).
 */
export const SHORTER = "Shorter. Keep every fact and commitment.";
export const WARMER = "Warmer, the way this person would be. Keep every fact and commitment.";
export const FORMAL = "More formal, as to someone you don't know well. Keep every fact and commitment.";

export const WRITE_TONES = ["brief", "warm", "formal"] as const;
export type WriteTone = (typeof WRITE_TONES)[number];
const TONE_WORDS: Record<WriteTone, string> = { brief: SHORTER, warm: WARMER, formal: FORMAL };

/** What to say, then the tone's words on a line of their own; at most what `ai.compose` takes (the tone is kept whole). */
export function writeInstruction(said: string, tone: WriteTone | null): string {
  const style = tone ? TONE_WORDS[tone] : "";
  const room = WRITING_ONE_OFF_MAX - (style ? style.length + 2 : 0);
  const words = said.trim().slice(0, room).trim();
  return [words, style].filter(Boolean).join("\n\n");
}

/** The IANA zone the user is in: a backend has no idea what day it is for them. */
export function localTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** A reply's kind for the model: a new message or a forward is written as new mail. */
export const composeKind = (mode: DraftFields["mode"]): "reply" | "new" => (mode === "new" || mode === "forward" ? "new" : "reply");

/** Only a new message with no subject asks the model for one. */
export const needsSubject = (d: Pick<DraftFields, "mode" | "subject">): boolean => d.mode === "new" && !d.subject.trim();

/**
 * Plan 462 §2 (Codex 4): what one request asks of the model, as each control means it.
 *
 * - `asIs`: what to say (a tone's words with it), the words already in the body as what the author means (Ask's tasks)
 * - `oneTap`: nothing written: what the conversation needs
 * - `note`: the body was a note about the email: it is the instruction, and no draft
 * - `improve`: the body is their own email: a fuller one from it (`draft`)
 * - `refine`: the text it wrote, again in a tone (`previousDraft`)
 * - `fill`: only the gaps in their email
 * - `decision`: a ready reply's pill (plan 339)
 */
export type ComposeOp =
  | { kind: "asIs"; instruction: string }
  | { kind: "oneTap" }
  | { kind: "note"; note: string }
  | { kind: "improve" }
  | { kind: "refine"; previous: string; tone: WriteTone }
  | { kind: "fill"; text: string; gaps: readonly { from: number; to: number }[] }
  | { kind: "decision"; decision: ReplyAnswerOffer };

export interface ComposeAsk {
  requestId: string;
  /** one draft's refinement session (`ai.composeEnd` lets it go) */
  session: string;
  op: ComposeOp;
  /** the text of the signature it goes with; null: none */
  signature: string | null;
  timezone: string;
  /** plan 448: Ask's task, the whole writing session long (Codex 7): the space it keeps to, and the mail it reads as reference */
  scope?: WriteScope;
}

/** Plan 446/448: a task's writing: its space's accounts (null: every account) and the messages it draws on */
export interface WriteScope {
  accounts: readonly number[] | null;
  references: readonly number[];
}

/** the message a draft answers: a reply's, or a forward's (plan 448: the desktop's `answeringOf`); a new one answers none */
export const answeringOf = (d: Pick<DraftFields, "mode" | "inReplyToMessageId" | "forwardOfMessageId">): number | null => (d.mode === "new" ? null : d.mode === "forward" ? d.forwardOfMessageId : d.inReplyToMessageId);

/** the words for the model a request carries, as `op` means them */
function instructionOf(op: ComposeOp): string {
  switch (op.kind) {
    case "asIs":
      return op.instruction;
    case "note":
      return writeInstruction(op.note, null);
    case "refine":
      return TONE_WORDS[op.tone];
    default:
      return "";
  }
}

/**
 * `ai.compose`'s request for a draft as it stands: who it's for, its subject, the conversation and the message it answers
 * (a forward's too), its files by name, a task's space and reference mail, and what `op` asks: the words already in the
 * body go as the author's (`draft`) only where the op means them so (as they stand, Improve, a pill over words typed).
 */
export function composeRequest(d: DraftFields, ask: ComposeAsk): ParamsOf<"ai.compose"> {
  const kind = composeKind(d.mode);
  const op = ask.op;
  const written = (op.kind === "asIs" || op.kind === "improve" || op.kind === "decision") && d.bodyText.trim();
  const answering = answeringOf(d);
  return {
    requestId: ask.requestId,
    session: ask.session,
    accountId: d.accountId,
    ...(d.sendAs && { sendAs: d.sendAs }),
    kind,
    signature: ask.signature,
    ...(d.threadId !== null ? { threadId: d.threadId } : {}),
    ...(answering !== null ? { answeringMessageId: answering } : {}),
    ...(ask.scope?.accounts ? { accounts: [...ask.scope.accounts] } : {}),
    ...(ask.scope?.references.length ? { sourceMessageIds: [...ask.scope.references] } : {}),
    to: validRecipients(d.toText),
    cc: validRecipients(d.ccText),
    subject: d.subject,
    needsSubject: needsSubject(d),
    instruction: instructionOf(op),
    ...(written ? { draft: d.bodyText } : {}),
    ...(op.kind === "refine" ? { previousDraft: op.previous } : {}),
    ...(op.kind === "fill" ? { fill: { text: op.text, gaps: op.gaps.map(({ from, to }) => ({ from, to })) } } : {}),
    ...(op.kind === "decision" ? { decision: { kind: op.decision.kind, label: op.decision.label } } : {}),
    // the files the user attached, never the signature's own pictures
    attachments: (d.attachments ?? []).filter((a) => signatureImageHash(a.contentId ?? "") === null).map((a) => a.filename),
    timezone: ask.timezone,
  };
}

/** Plan 144: a conversation waits for the user's answer, and has for no longer than a prepared reply is worth. */
export function waitsForReply(thread: Pick<ThreadDetail["thread"], "waitingSince">, now = Date.now()): boolean {
  const since = thread.waitingSince;
  return since !== null && since !== undefined && now - since <= WAITING_WINDOW_MS;
}
