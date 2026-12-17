import { ownAddresses, answered, identitiesIn, newFields, reachesSeveral, replyFields } from "@terno/client/compose-fields";
import { draftFields, type DraftFields } from "@terno/client/draft-fields";
import { attachmentFilename, inAllInbox, messageParts, type Account, type ThreadDetail } from "@terno/core";
import type { Draft } from "@terno/core/rpc";

/**
 * Plan 397 §4: what opens the phone's composer, and the fields it opens with, as the desktop's: a new message (from
 * the account asked for, else the first one shown in the Inbox), one to an address a link named, a reply, reply all or
 * forward of the conversation read (`replyFields`), or a stored draft as it was kept.
 */
export type ComposeRequest =
  /** `strict` (plan 448: Ask's task): from that account or nothing, never the Inbox's first in its place */
  | { kind: "new"; accountId?: number | null; to?: string; subject?: string; body?: string; strict?: boolean }
  /**
   * `sourceId` (plan 448): the message it answers or forwards, pinned (it must be one of the thread's), not the newest;
   * `to`: a forward's people (its own To is empty)
   */
  | { kind: "reply" | "replyAll" | "forward"; detail: ThreadDetail; sourceId?: number; to?: string }
  | { kind: "draft"; draft: Draft };

export interface ComposeStart {
  fields: DraftFields;
  /** the stored draft it continues (a reopened one) */
  stored: Draft | null;
  /** a forward's files whose bytes aren't on this phone: they can't go with it, and the composer says so */
  missing: string[];
  /** the space it was opened in (its accounts; null: every account): what its From offers (`fromChoices`) */
  within: readonly number[] | null;
}

/** The account a new message is from: the one asked for, else the first the Inbox shows, else the first */
export function newMessageAccount(accounts: readonly Account[], asked?: number | null): Account | null {
  return accounts.find((a) => a.id === asked) ?? accounts.find(inAllInbox) ?? accounts[0] ?? null;
}

/**
 * The accounts a draft's From offers (plan 382, Astra's review, 7): in a space (`within`) its accounts, and the draft's own
 * when it's from another (a reopened draft or a reply keeps its account); else every account.
 */
export function fromChoices(accounts: readonly Account[], within: readonly number[] | null, current: number): Account[] {
  return within ? accounts.filter((a) => within.includes(a.id) || a.id === current) : [...accounts];
}

/**
 * null: nothing to write from (no account, or the conversation's account is gone). `within`: the space it's opened in (its
 * accounts): a new message is from one of them, the account asked for only if it's one (Astra's review, 7).
 */
export function composeStart(req: ComposeRequest, accounts: readonly Account[], within: readonly number[] | null = null): ComposeStart | null {
  if (req.kind === "draft") return { fields: draftFields(req.draft), stored: req.draft, missing: [], within };
  if (req.kind === "new") {
    const offered = within ? accounts.filter((a) => within.includes(a.id)) : accounts;
    const account = req.strict ? (offered.find((a) => a.id === req.accountId) ?? null) : newMessageAccount(offered, req.accountId);
    if (!account) return null;
    const to = req.to?.trim() ?? "";
    return {
      fields: { ...newFields(account.id, account), toText: to, subject: req.subject ?? "", subjectEdited: !!req.subject, bodyText: req.body ?? "" },
      stored: null,
      missing: [],
      within,
    };
  }
  // a reply is from the conversation's own account
  const account = accounts.find((a) => a.id === req.detail.thread.accountId);
  if (!account) return null;
  // a pinned message that isn't in the thread read answers nothing: never the thread's newest in its place (Codex 3)
  const pinned = req.sourceId === undefined ? undefined : req.detail.messages.find((m) => m.id === req.sourceId);
  if (req.sourceId !== undefined && !pinned) return null;
  const identities = ownAddresses(accounts);
  const fields = replyFields(req.kind, req.detail, account, { identities, ...(pinned ? { sourceId: pinned.id } : {}) });
  if (req.kind !== "forward") return { fields, stored: null, missing: [], within };
  if (req.to?.trim()) fields.toText = req.to.trim();
  // the files the message shows (not the pictures in its text) that have no bytes here: the pinned one's, if pinned
  const source = pinned ?? answered(req.detail, identitiesIn(req.detail, [account.email, ...identities]));
  const missing = messageParts(source.bodyHtml, source.attachments).files.filter((a) => !a.assetId).map((a) => attachmentFilename(a.filename));
  return { fields, stored: null, missing, within };
}

/** Whether Reply all is worth offering: it reaches someone Reply doesn't (plan 173) */
export function offersReplyAll(detail: ThreadDetail, accounts: readonly Account[]): boolean {
  return reachesSeveral(detail, identitiesIn(detail, ownAddresses(accounts)));
}
