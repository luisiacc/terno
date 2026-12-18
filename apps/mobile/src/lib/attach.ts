import { isNativeRef } from "@terno/core";
import { fileTooLarge, gmailRefusal, incomingRef, stageFiles, type FileSource } from "@terno/client/attachment-stage";
import { mergeAttachmentRefs } from "@terno/client/compose-fields";
import type { DraftSession } from "@terno/client/draft-session";
import type { RpcLike } from "@terno/client/rpc";
import { sendParts, type SentSignature } from "@terno/client/send-draft";
import { unstagedPictures } from "@terno/client/signature-list";
import { MAX_ATTACHMENT_BYTES, attachmentMessageBudgetAsync, type Account, type AttachmentRef } from "@terno/core";
import { t } from "@terno/i18n";

/**
 * Plan 379 §8: files picked on the phone go into its draft, by the desktop's rules (plan 76, plan 293). A Gmail account
 * leaves out what Gmail won't send and says why; a file mail can't carry at all is named with the limit; the message's
 * size is checked before anything is stored, as Send will send it (plan 385 §5: the text part, the HTML part a signature
 * with HTML adds, the draft's files, and the signature's pictures not yet its files, at their largest). Staged a chunk at a time (`stageFiles`), each step checking the draft is still there,
 * still open and still on that account; what's staged is the draft's only once it's taken, else it's discarded.
 */
export interface AttachTo {
  rpc: RpcLike;
  session: DraftSession;
  accounts: readonly Account[];
  /** the draft's signature as it resolves now, as it goes (`sentSignature`) */
  signature: SentSignature | null;
  /** the composer is still this draft's (not closed, sent or replaced) */
  open(): boolean;
  /** the phone yields a frame per await; a long body's count lets the screen draw between parts */
  yieldTo(): Promise<void>;
}

/** what came of it: how many went in, and what's said (Gmail's refusals, the size, a failure); null says nothing */
export interface Attached {
  added: number;
  problem: string | null;
}

export async function attachToDraft(to: AttachTo, picked: readonly FileSource[]): Promise<Attached> {
  const accountId = to.session.fields.accountId;
  const account = to.accounts.find((a) => a.id === accountId);
  if (!account) return { added: 0, problem: t("errors.accountGone") };
  let files = picked;
  const said: string[] = [];
  // plan 293: each file Gmail won't send is said and left out; a batch too big to send is refused for its size below, so
  // no archive of it is opened (one file at a time, as the desktop)
  if (account.kind === "gmail" && !isNativeRef(to.session.fields.sendAs) && files.reduce((n, f) => n + f.size, 0) <= MAX_ATTACHMENT_BYTES) {
    const kept: FileSource[] = [];
    for (const f of files) {
      let refusal: string | null;
      try {
        refusal = await gmailRefusal(f);
      } catch {
        // a copy that can't be read is said by name, never a rejection the screen can't show (Astra's review of step 4)
        refusal = t("mobile.compose.unreadable", { name: f.name });
      }
      if (refusal) said.push(refusal);
      else kept.push(f);
    }
    files = kept;
  }
  const say = (more?: string) => [...said, ...(more ? [more] : [])].join(" ") || null;
  if (!files.length) return { added: 0, problem: say() };
  const huge = fileTooLarge(files);
  if (huge) return { added: 0, problem: say(huge) };

  /**
   * The size check, against the draft as it is when the check ends: one typed into while it ran (the count yields) is
   * checked again, a few times; a draft that keeps changing faster is refused (the desktop's settledBudget; Astra's
   * review of step 4)
   */
  const fits = async (refs: readonly AttachmentRef[]): Promise<boolean> => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const d = to.session.fields;
      const parts = sendParts(d, to.signature);
      const ok = await attachmentMessageBudgetAsync(parts.bodyText, parts.bodyHtml, [...parts.attachments, ...unstagedPictures(to.signature, d.attachments), ...refs], to.yieldTo);
      if (to.session.fields === d) return ok;
    }
    return false;
  };
  if (!(await fits(files.map((f) => incomingRef(f))))) return { added: 0, problem: say(t("attachments.tooLarge")) };

  const check = () => {
    const s = to.session;
    if (!to.open() || s.isFrozen || s.status === "gone" || s.fields.accountId !== accountId) throw new Error(t("attachments.unavailable"));
  };
  let staged: AttachmentRef[];
  try {
    staged = await stageFiles(to.rpc, accountId, files, { check });
  } catch (error) {
    return { added: 0, problem: say(error instanceof Error ? error.message : t("attachments.unavailable")) };
  }
  const discard = async () => {
    for (const ref of staged) await to.rpc.call("attachments.discard", { accountId, assetId: ref.assetId }).catch(() => {});
  };
  try {
    check();
    // typed meanwhile: checked again against the draft as it is now
    if (!(await fits(staged))) {
      await discard();
      return { added: 0, problem: say(t("attachments.tooLarge")) };
    }
    check();
  } catch (error) {
    await discard();
    return { added: 0, problem: say(error instanceof Error ? error.message : t("attachments.unavailable")) };
  }
  if (!to.session.edit({ attachments: mergeAttachmentRefs(to.session.fields.attachments ?? [], staged) })) {
    await discard();
    return { added: 0, problem: say(t("attachments.unavailable")) };
  }
  void to.session.flush();
  return { added: staged.length, problem: say() };
}
