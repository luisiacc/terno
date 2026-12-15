import { askAudienceMismatch } from "@terno/client/compose-fields";
import type { DraftFields } from "@terno/client/draft-fields";
import type { RpcLike } from "@terno/client/rpc";
import { formatAddressList, type Account, type AskTaskHandoff } from "@terno/core";
import type { Draft } from "@terno/core/rpc";
import { t } from "@terno/i18n";
import type { WriteNow } from "./ai-write";
import type { ComposeRequest } from "./compose-open";
import { composer } from "./composer";

/**
 * Plan 448 §3: Ask's task, handed to the phone's composer (the desktop's `writeFromAsk`). The email it's about is looked at
 * as it is now (gone, or moved to Spam or Trash: nothing opens); a reply or forward reads its conversation and answers
 * the message Ask pinned, never the newest; From is that account or nothing; a conversation's own draft is left as it is
 * and offered. Then the composer opens, filled, and the user's words are the writer's instruction (outside the body),
 * the run keeping to the space Ask was asked in and reading its reference mail. A reply that would go to someone other
 * than the one person Ask resolved opens with nothing written, and says so. Nothing is sent.
 */
export interface LandContext {
  rpc: RpcLike;
  accounts: readonly Account[];
  /** the drafting gate and signature for the draft as it opens */
  now: (fields: DraftFields) => WriteNow;
  /** still the page that took the landing: its session not let go, nor its space changed (Codex 9) */
  still: () => boolean;
}

/** what came of it: the composer open, a draft the conversation already has, or words to say (nothing opened) */
export type Landed = { kind: "opened" } | { kind: "exists"; draft: Draft } | { kind: "said"; text: string } | { kind: "left" };

const said = (key: "ask.task.sourceGone" | "ask.task.failed" | "errors.accountGone" | "mobile.ask.forwardDownloading"): Landed => ({ kind: "said", text: t(key) });

export async function landAsk(h: AskTaskHandoff, c: LandContext): Promise<Landed> {
  if (h.sourceMessageId !== null) {
    const views = await c.rpc.call("ai.askSources", { messageIds: [h.sourceMessageId] }).catch(() => null);
    if (!c.still()) return { kind: "left" };
    if (!views) return said("ask.task.failed");
    if (views[h.sourceMessageId]?.state !== "ok") return said("ask.task.sourceGone");
  }
  let req: ComposeRequest;
  let createOnly: { threadId: number; messageIds: number[] } | undefined;
  const to = formatAddressList(h.to.map((p) => ({ name: p.name, email: p.email })));
  if (h.mode === "new") req = { kind: "new", accountId: h.accountId, to, strict: true };
  else {
    if (h.threadId === null || h.sourceMessageId === null) return said("ask.task.failed");
    const detail = await c.rpc.call("threads.get", { threadId: h.threadId }).catch(() => null);
    if (!c.still()) return { kind: "left" };
    // the pinned message must be in the conversation read (Codex 3)
    const pinned = detail?.messages.find((m) => m.id === h.sourceMessageId);
    if (!detail || !pinned) return said("ask.task.sourceGone");
    // a forward passes on the whole email and its files: one still downloading would go as its opening words alone,
    // without them (Codex's code review, 6); said, and nothing opens
    if (h.mode === "forward" && pinned.bodyState !== "full") return said("mobile.ask.forwardDownloading");
    req = h.mode === "forward" ? { kind: "forward", detail, sourceId: h.sourceMessageId, to } : { kind: "reply", detail, sourceId: h.sourceMessageId };
    createOnly = { threadId: h.threadId, messageIds: detail.messages.map((m) => m.id) };
  }
  const instruction = h.instruction?.trim() ?? "";
  // what the composer says as it opens, by Send: a reply to more (or other) people than Ask resolved, or the writing off
  let writes = instruction.length > 0;
  // a reply to anyone other than the one person Ask resolved: as it opens, and again on Try Again (Codex's code review, 5)
  const elsewhere = (fields: DraftFields): string | null => {
    const who = h.mode === "reply" ? askAudienceMismatch(fields, h.to[0]) : null;
    return who === null ? null : t("ask.task.replyElsewhere", { who });
  };
  const say = (fields: DraftFields): string | null => {
    const other = elsewhere(fields);
    if (other !== null) {
      writes = false;
      return other;
    }
    if (writes && !c.now(fields).offered) {
      writes = false;
      return t("ask.task.failed");
    }
    return null;
  };
  const opened = await composer.openTask(c.rpc, req, c.accounts, h.accounts, { asked: h.sendAt, ...(createOnly ? { createOnly } : {}), say, still: c.still });
  if (opened === "noAccount") return said("errors.accountGone");
  if (opened === "busy" || opened === "left") return { kind: "left" };
  if (opened === "failed") return said("ask.task.failed");
  if (opened !== "opened") return { kind: "exists", draft: opened.exists };
  const open = composer.current();
  if (!open) return { kind: "opened" };
  // the task's space and reference mail for every run, Write with AI by hand too (Codex's code review, 4)
  open.write.forTask({ accounts: h.accounts, references: h.referenceMessageIds }, elsewhere);
  if (writes && c.still()) open.write.write({ op: { kind: "asIs", instruction }, task: true }, c.now(open.session.fields));
  return { kind: "opened" };
}
