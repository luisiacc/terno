import { decodeText, parseDraftChecks, parseDraftSignature, parseForwardExcluded, parseHandoff } from "@terno/core";
import type { Draft, DraftAddress } from "@terno/core/rpc";
import type { DraftInput, DraftRow } from "./types";

type Contents = Omit<Draft, "id" | "generation" | "revision" | "format" | "updatedAt" | "presentationThreadId">;

/** The editable fields, without a storage identity. A recovered draft never overwrites an existing one. */
export function draftContents(r: DraftRow): Contents {
  return {
    accountId: r.account_id,
    threadId: r.thread_id,
    mode: r.mode,
    to: JSON.parse(r.to_json) as DraftAddress[],
    cc: JSON.parse(r.cc_json) as DraftAddress[],
    bcc: JSON.parse(r.bcc_json) as DraftAddress[],
    subject: r.subject,
    subjectEdited: r.subject_edited === 1,
    bodyText: r.body_text,
    bodyHtml: r.body_html,
    attachments: JSON.parse(r.attachments_json ?? "[]"),
    quotedText: r.quoted_text,
    includeQuote: r.include_quote === 1,
    replyContext: r.reply_context_json ? JSON.parse(r.reply_context_json) : null,
    inReplyToMessageId: r.in_reply_to_message_id,
    forwardOfMessageId: r.forward_of_message_id,
    showSourceContext: r.show_source_context === 1,
    uiState: r.ui_state,
    // plan 210 (iteration 4): a forward's hand-off, as stored (only a forward keeps one)
    handoff: parseHandoff(r.handoff_json ?? null),
    // plan 351: its own signature choice (null: its account's default)
    sendAs: r.send_as ?? null,
    signature: parseDraftSignature(r.signature_json ?? null),
    // plan 433: what the composer's before-you-send line was told already
    checks: parseDraftChecks(r.checks_json ?? null),
    // plan 545: original forward files the user removed (null: legacy/unknown, fail closed)
    forwardExcluded: r.mode === "forward" ? parseForwardExcluded(r.forward_excluded_json ?? null) : null,
  };
}

/** Keep the pre-signature version only for queued alias sends. Don't duplicate unchanged bodies in the outbox. */
export function aliasDraft(r: DraftRow, text: string, html?: string) {
  const draft = draftContents(r);
  // The editor keeps removed pictures for Undo. Only the outgoing files are pinned by the operation.
  return { ...draft, attachments: undefined, bodyText: draft.bodyText === text ? undefined : draft.bodyText, bodyHtml: draft.bodyHtml === (html ?? "") ? undefined : draft.bodyHtml };
}

/** Only a definitive pre-submission refusal returns a draft. A timeout may have sent the message. */
export function refusedAliasDraft(payloadJson: string, error: string): DraftInput | null {
  const key = decodeText(error).i18n?.key;
  if (key !== "errors.gmail.sendAs" && key !== "smtpSender.gone" && key !== "smtpSender.refused" && key !== "smtpSender.temporary") return null;
  const { aliasDraft: draft, text, html, attachments } = JSON.parse(payloadJson) as {
    aliasDraft?: ReturnType<typeof aliasDraft>;
    text: string;
    html?: string;
    attachments?: DraftInput["attachments"];
  };
  if (!draft?.sendAs) return null;
  return { ...draft, attachments: attachments ?? [], bodyText: draft.bodyText ?? text, bodyHtml: draft.bodyHtml ?? html ?? "", ...(draft.mode === "forward" && { forwardExcluded: null }) };
}
