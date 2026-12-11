import { answered, identitiesIn, newFields, reachesSeveral, replyFields } from "@terno/client/compose-fields";
import { draftFields, type DraftFields } from "@terno/client/draft-fields";
import { attachmentFilename, inAllInbox, messageParts, type Account, type ThreadDetail } from "@terno/core";
import type { Draft } from "@terno/core/rpc";

/**
 * Plan 377 §4: what opens the phone's composer, and the fields it opens with, as the desktop's: a new message (from
 * the account asked for, else the first one shown in the Inbox), one to an address a link named, a reply, reply all or
 * forward of the conversation read (`replyFields`), or a stored draft as it was kept.
 */
export type ComposeRequest =
  | { kind: "new"; accountId?: number | null; to?: string; subject?: string; body?: string }
  | { kind: "reply" | "replyAll" | "forward"; detail: ThreadDetail }
  | { kind: "draft"; draft: Draft };

export interface ComposeStart {
  fields: DraftFields;
  /** the stored draft it continues (a reopened one) */
  stored: Draft | null;
  /** a forward's files whose bytes aren't on this phone: they can't go with it, and the composer says so */
  missing: string[];
}

/** The account a new message is from: the one asked for, else the first the Inbox shows, else the first */
export function newMessageAccount(accounts: readonly Account[], asked?: number | null): Account | null {
  return accounts.find((a) => a.id === asked) ?? accounts.find(inAllInbox) ?? accounts[0] ?? null;
}

/** null: nothing to write from (no account, or the conversation's account is gone) */
export function composeStart(req: ComposeRequest, accounts: readonly Account[]): ComposeStart | null {
  if (req.kind === "draft") return { fields: draftFields(req.draft), stored: req.draft, missing: [] };
  if (req.kind === "new") {
    const account = newMessageAccount(accounts, req.accountId);
    if (!account) return null;
    const to = req.to?.trim() ?? "";
    return {
      fields: { ...newFields(account.id), toText: to, subject: req.subject ?? "", subjectEdited: !!req.subject, bodyText: req.body ?? "" },
      stored: null,
      missing: [],
    };
  }
  // a reply is from the conversation's own account
  const account = accounts.find((a) => a.id === req.detail.thread.accountId);
  if (!account) return null;
  const identities = accounts.map((a) => a.email);
  const fields = replyFields(req.kind, req.detail, account, { identities });
  if (req.kind !== "forward") return { fields, stored: null, missing: [] };
  // the files the message shows (not the pictures in its text) that have no bytes here
  const source = answered(req.detail, identitiesIn(req.detail, [account.email, ...identities]));
  const missing = messageParts(source.bodyHtml, source.attachments).files.filter((a) => !a.assetId).map((a) => attachmentFilename(a.filename));
  return { fields, stored: null, missing };
}

/** Whether Reply all is worth offering: it reaches someone Reply doesn't (plan 173) */
export function offersReplyAll(detail: ThreadDetail, accounts: readonly Account[]): boolean {
  return reachesSeveral(detail, identitiesIn(detail, accounts.map((a) => a.email)));
}
