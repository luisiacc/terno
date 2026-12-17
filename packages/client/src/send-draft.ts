import { sameSender, signatureImageHash, signatureImages, type AttachmentRef, type UndoSendSeconds } from "@terno/core";
import { t } from "@terno/i18n";
import { textToHtml } from "@terno/richtext/quote";
import { mergeAttachmentRefs } from "./compose-fields";
import { recipientProblem, sendBody, sendHtml, validRecipients, type DraftFields } from "./draft-fields";
import type { DraftSession } from "./draft-session";
import type { RpcLike } from "./rpc";
import type { Later } from "./send-later";
import type { ResolvedSignature } from "./signature-choice";
import { discardStaged, signatureAttachments } from "./signature-list";

/**
 * Plan 397 §4: a composer's Send, as the desktop's (plan 158): the recipients checked, the draft stored first (the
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
  | { kind: "sent" }
  /** plan 449: scheduled for `at` (Undo: `scheduled.cancel` with `draftId`) */
  | { kind: "scheduled"; draftId: number; at: number; unlessReply: boolean };

/** No message in it: no text, no file. A forward always carries one, the message it forwards (plan 158) */
export function emptyMessage(d: Pick<DraftFields, "mode" | "bodyText" | "attachments">): boolean {
  return d.mode !== "forward" && !d.bodyText.trim() && !(d.attachments ?? []).some((a) => signatureImageHash(a.contentId ?? "") === null);
}

/** How a host reads a signature's stored HTML through the schema (the phone: `schemaHtml` with the inert DOM). */
export type SchemaReader = (html: string) => string;

declare const read: unique symbol;
/** A signature as it goes (`asSent`): only this is sent, counted, previewed or staged. */
export type SentSignature = ResolvedSignature & { readonly [read]: true };

/** what each reader last read, and what it became (a composer asks on every change) */
const lastRead = new WeakMap<SchemaReader, { html: string; out: string }>();

/**
 * Astra's code review of plan 385 §5, 2: a signature as it goes, by the desktop's rule (plan 351: only schema HTML goes
 * out): its stored HTML read through the schema by the host's reader, and the pictures that HTML still names. An import
 * or a sync may carry markup the editor never writes (a remote picture, a script, a link to anywhere): none of it is
 * sent, previewed, counted or staged. HTML that can't be read goes as none (the text alone).
 */
export function asSent(sig: ResolvedSignature | null, readSchema: SchemaReader): SentSignature | null {
  if (!sig) return null;
  if (!sig.html) return sig as SentSignature;
  let last = lastRead.get(readSchema);
  if (last?.html !== sig.html) {
    let out: string;
    try {
      out = readSchema(sig.html);
    } catch {
      out = "";
    }
    last = { html: sig.html, out };
    lastRead.set(readSchema, last);
  }
  return (last.out === sig.html ? sig : { ...sig, html: last.out, images: signatureImages(last.out) }) as SentSignature;
}

/**
 * The parts of a send for these fields and its signature (the desktop's rules, plan 351): the text part (what was written,
 * the signature's text under "-- ", the quote); with a signature that has HTML, an HTML part too (the phone's text as
 * lines, the signature's HTML as the schema reads it, the quote: revision 4); the files, a signature's pictures only
 * while that HTML names them.
 */
export function sendParts(d: DraftFields, sig: SentSignature | null): { bodyText: string; bodyHtml: string | undefined; attachments: AttachmentRef[] } {
  const html = sig?.html ?? "";
  return {
    bodyText: sendBody(d, sig?.text ?? ""),
    // the phone writes plain text: the HTML part is its lines (a desktop draft's formatting went when it was edited here)
    bodyHtml: html ? sendHtml(textToHtml(d.bodyText), d, html) : undefined,
    attachments: (d.attachments ?? []).filter((a) => {
      const hash = signatureImageHash(a.contentId ?? "");
      return hash === null || (html !== "" && sig!.images.includes(hash));
    }),
  };
}

/** What `compose.send` takes for these fields and the draft's signature */
export function sendParams(d: DraftFields, signature: SentSignature | null) {
  return {
    accountId: d.accountId,
    ...(d.sendAs && { sendAs: d.sendAs }),
    to: validRecipients(d.toText),
    cc: validRecipients(d.ccText),
    bcc: validRecipients(d.bccText),
    subject: d.subject,
    ...sendParts(d, signature),
    inReplyToMessageId: d.inReplyToMessageId ?? undefined,
    forwardOfMessageId: d.forwardOfMessageId ?? undefined,
    // plan 133 §8: the body as the user left it, before signature and quote
    authoredText: d.bodyText,
  };
}

/**
 * Plan 351 (revision 3), on the phone (plan 385 §5): each picture the signature names becomes one of the draft's files
 * before its last save, so the draft (then the send, or the held send its Undo gives back) owns it. One a send undone
 * left is kept. A From changed and not stored yet is stored first: a store never takes both in one save (round 2 #2).
 * Files made here that the draft couldn't take go again (Astra's code review, 4).
 */
async function stagePictures(rpc: RpcLike, session: DraftSession, sig: SentSignature | null): Promise<string | null> {
  const d = session.fields;
  if (!sig?.images.length || !sig.html) return null;
  let refs: AttachmentRef[];
  try {
    refs = await signatureAttachments(rpc, d.accountId, sig, d.attachments ?? []);
  } catch (error) {
    return [t("signatures.error.imageMissing"), message(error)].join(" ");
  }
  if (!refs.length) return null;
  if (!session.editHeld({ attachments: mergeAttachmentRefs(session.fields.attachments ?? [], refs) })) {
    await discardStaged(rpc, d.accountId, refs);
    return t("attachments.unavailable");
  }
  return null;
}

/**
 * Astra's code review of plan 385 §5, 1: the draft goes from another account. A send undone left its signature's pictures
 * as the draft's files, under the account they were made for, and a store refuses an account change while the stored
 * draft holds files: they go first, stored under that account, then the account changes (Send stages the new
 * signature's). False when that couldn't be stored: the draft stays as it was, From included. Files of its own lock From
 * before this (the composer's rule).
 */
export async function changeFrom(session: DraftSession, accountId: number, sendAs: string | null = null): Promise<boolean> {
  if (session.fields.accountId === accountId && sameSender(session.fields.sendAs, sendAs)) return true;
  const files = session.fields.attachments ?? [];
  const own = files.filter((a) => signatureImageHash(a.contentId ?? "") === null);
  // In the same mailbox the pictures and From can change together. An immediate Send sees both or neither.
  if (session.fields.accountId === accountId) return session.edit({ sendAs, ...(own.length !== files.length && { attachments: own }) });
  if (own.length) return false;
  if (own.length !== files.length && !(session.edit({ attachments: own }) && (await session.flush()))) return false;
  return session.edit({ accountId, sendAs });
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The draft is held still from the first check to the backend's answer (`freeze`): what's checked is what's stored and
 * sent, and nothing typed meanwhile is lost (Astra's step 4 review, 1). A send that doesn't go thaws it. A prefilled
 * reply sent untouched is stored first (6); a stored revision the store no longer has makes the draft gone, to keep as
 * a copy (11).
 */
export async function sendDraft(rpc: RpcLike, session: DraftSession, o: { holdSeconds: UndoSendSeconds | null; signature: SentSignature | null; now?: () => number; /** plan 449: scheduled for then, not sent */ later?: Later }): Promise<SendOutcome> {
  if (session.isFrozen) return { kind: "failed", message: t("compose.cantChangeNow") };
  const clock = o.now ?? Date.now;
  // plan 449 (Codex 2): a time gone by is refused before anything is stored, and again just before it's scheduled
  const past = () => o.later !== undefined && o.later.at <= clock();
  if (past()) return { kind: "failed", message: t("remind.past") };
  session.freeze();
  const d = session.fields;
  const problem = recipientProblem(d);
  if (problem) {
    session.thaw();
    return { kind: "problem", ...problem };
  }
  session.materialize();
  const unsaved = () => {
    session.thaw();
    return { kind: "unsaved" as const, message: t(session.status === "gone" ? "compose.recovery.sendBlocked" : "mobile.compose.unsaved") };
  };
  if (!(await session.flush())) return unsaved();
  const staging = await stagePictures(rpc, session, o.signature);
  if (staging) {
    session.thaw();
    return { kind: "failed", message: staging };
  }
  const stored = (await session.flush()) ? session.stored : null;
  if (!stored || !stored.generation) return unsaved();
  const params = { ...sendParams(session.fields, o.signature), draftId: stored.id, draftGeneration: stored.generation, draftRevision: stored.revision };
  try {
    if (o.later) {
      if (past()) {
        session.thaw();
        return { kind: "failed", message: t("remind.past") };
      }
      // asked for, it's asked of the backend, which refuses a draft that can no longer wait (Codex 3: never dropped silently)
      const unlessReply = o.later.unlessReply === true;
      await rpc.call("compose.schedule", { ...params, sendAt: o.later.at, ...(unlessReply && { unlessReply: true }) });
      session.sent();
      return { kind: "scheduled", draftId: stored.id, at: o.later.at, unlessReply };
    }
    if (o.holdSeconds !== null) {
      const windowMs = o.holdSeconds * 1000;
      // taken before the backend's clock starts, so the window shown never outlasts its own (plan 182)
      const goesAt = clock() + windowMs;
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
    return { kind: "failed", message: t(o.later ? "sendLater.scheduleFailed" : "compose.sendFailed", { error: message(error) }) };
  }
}
