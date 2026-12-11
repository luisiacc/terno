import { signatureImageHash, WAITING_WINDOW_MS, WRITING_ONE_OFF_MAX, type ReplyAnswerOffer, type ThreadDetail } from "@terno/core";
import type { ParamsOf } from "@terno/core/rpc";
import { validRecipients, type DraftFields } from "./draft-fields";

/**
 * Plan 133's writing, as every host asks it (plan 380 §5, moved from the web's ai-draft for the phone): the styles a
 * draft can be asked in, and the `ai.compose` request a draft's fields make. The styles are words for the model, never
 * shown: the desktop's strip sends them as its Shorter and Warmer, the phone's Write sheet as its tones.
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

export interface ComposeAsk {
  requestId: string;
  /** one draft's refinement session (`ai.composeEnd` lets it go) */
  session: string;
  /** what to say, with its tone (`writeInstruction`) */
  instruction: string;
  /** plan 339: a ready reply's pill */
  decision?: ReplyAnswerOffer;
  /** the text of the signature it goes with; null: none */
  signature: string | null;
  timezone: string;
}

/**
 * `ai.compose`'s request for a draft as it stands: who it's for, its subject, the conversation and the message it answers,
 * its files by name, and the words already in it as what the author means to say (`draft`).
 */
export function composeRequest(d: DraftFields, ask: ComposeAsk): ParamsOf<"ai.compose"> {
  const kind = composeKind(d.mode);
  const written = d.bodyText.trim();
  return {
    requestId: ask.requestId,
    session: ask.session,
    accountId: d.accountId,
    kind,
    signature: ask.signature,
    ...(d.threadId !== null ? { threadId: d.threadId } : {}),
    ...(kind === "reply" && d.inReplyToMessageId !== null ? { answeringMessageId: d.inReplyToMessageId } : {}),
    to: validRecipients(d.toText),
    cc: validRecipients(d.ccText),
    subject: d.subject,
    needsSubject: needsSubject(d),
    instruction: ask.instruction,
    ...(written ? { draft: d.bodyText } : {}),
    ...(ask.decision ? { decision: { kind: ask.decision.kind, label: ask.decision.label } } : {}),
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
