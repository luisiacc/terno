import { signatureImageHash, type UndoSendSeconds } from "@terno/core";
import { t } from "@terno/i18n";
import { recipientProblem, sendBody, validRecipients, type DraftFields } from "./draft-fields";
import type { DraftSession } from "./draft-session";
import type { RpcLike } from "./rpc";

/**
 * Plan 377 §4: a composer's Send, as the desktop's (plan 158): the recipients checked, the draft stored first (the
 * send is fenced by its stored revision), then held for the user's Undo window (`compose.hold`, on the backend's clock;
 * `scheduled.cancel` takes it back), or sent at once with Undo send off. Plain text: what was written, the signature's
 * text, the quote. Nothing more is saved once it's held or sent.
 */
export type SendOutcome =
  /** something typed that isn't an address, or nobody to send to: said, and nothing went */
  | { kind: "problem"; field: "to" | "cc" | "bcc"; message: string }
  /** it couldn't be stored first (gone, refused, failed): nothing went */
  | { kind: "unsaved"; message: string }
  /** the store refused it, or the connection failed: nothing went */
  | { kind: "failed"; message: string }
  /** held for its window: Undo (`scheduled.cancel` with `draftId`) until `goesAt` */
  | { kind: "held"; draftId: number; goesAt: number; windowMs: number }
  /** on its way (Undo send off, or no room to hold it) */
  | { kind: "sent" };

/** No message in it: no text, no file. A forward always carries one, the message it forwards (plan 158) */
export function emptyMessage(d: Pick<DraftFields, "mode" | "bodyText" | "attachments">): boolean {
  return d.mode !== "forward" && !d.bodyText.trim() && !(d.attachments ?? []).some((a) => signatureImageHash(a.contentId ?? "") === null);
}

/** What `compose.send` takes for these fields (`signature`: the signature's text) */
export function sendParams(d: DraftFields, signature: string) {
  return {
    accountId: d.accountId,
    to: validRecipients(d.toText),
    cc: validRecipients(d.ccText),
    bcc: validRecipients(d.bccText),
    subject: d.subject,
    bodyText: sendBody(d, signature),
    inReplyToMessageId: d.inReplyToMessageId ?? undefined,
    forwardOfMessageId: d.forwardOfMessageId ?? undefined,
    // a forward's files; a signature's pictures go only with its HTML, which a plain-text send hasn't
    attachments: (d.attachments ?? []).filter((a) => signatureImageHash(a.contentId ?? "") === null),
    // plan 133 §8: the body as the user left it, before signature and quote
    authoredText: d.bodyText,
  };
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The draft is held still from the first check to the backend's answer (`freeze`): what's checked is what's stored and
 * sent, and nothing typed meanwhile is lost (Astra's step 4 review, 1). A send that doesn't go thaws it. A prefilled
 * reply sent untouched is stored first (6); a stored revision the store no longer has makes the draft gone, to keep as
 * a copy (11).
 */
export async function sendDraft(rpc: RpcLike, session: DraftSession, o: { holdSeconds: UndoSendSeconds | null; signature: string; now?: () => number }): Promise<SendOutcome> {
  if (session.isFrozen) return { kind: "failed", message: t("compose.cantChangeNow") };
  session.freeze();
  const d = session.fields;
  const problem = recipientProblem(d);
  if (problem) {
    session.thaw();
    return { kind: "problem", ...problem };
  }
  session.materialize();
  const stored = (await session.flush()) ? session.stored : null;
  if (!stored || !stored.generation) {
    session.thaw();
    return { kind: "unsaved", message: t(session.status === "gone" ? "compose.recovery.sendBlocked" : "mobile.compose.unsaved") };
  }
  const params = { ...sendParams(d, o.signature), draftId: stored.id, draftGeneration: stored.generation, draftRevision: stored.revision };
  try {
    if (o.holdSeconds !== null) {
      const windowMs = o.holdSeconds * 1000;
      // taken before the backend's clock starts, so the window shown never outlasts its own (plan 182)
      const goesAt = (o.now ?? Date.now)() + windowMs;
      const hold = await rpc.call("compose.hold", { ...params, holdSeconds: o.holdSeconds });
      session.sent();
      return hold.held ? { kind: "held", draftId: stored.id, goesAt, windowMs } : { kind: "sent" };
    }
    await rpc.call("compose.send", params);
    session.sent();
    return { kind: "sent" };
  } catch (error) {
    session.thaw();
    if ((error as { code?: string } | null)?.code === "STALE") {
      session.lose();
      return { kind: "unsaved", message: t("compose.recovery.sendBlocked") };
    }
    return { kind: "failed", message: t("compose.sendFailed", { error: message(error) }) };
  }
}
