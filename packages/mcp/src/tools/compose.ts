import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { mailLink, type Account } from "@terno/core";
import { z } from "zod";
import { RpcError } from "@terno/core/rpc";
import { AgentMistake, answer, failure, type Session } from "../session";
import { needs } from "./organize";

const address = z.object({ name: z.string().default(""), email: z.string().email() });

/** Plan 299: what every compose tool says about the account and the signature, so agents stop guessing either. */
const CHANGED = "The user has changed this draft since you saved it: leave it to them, or make a new one with create_draft.";

const SIGNED = "list_accounts says, per account, whether Terno adds a signature to new messages (signatureNew) and to replies (signatureReply) when the mail is sent: where it does, don't type one. Where it doesn't, sign off as the user does from that account in their sent mail.";

/** Plan 351: whether Terno adds a signature to this account's mail of this kind (a reply's, or a new message's). */
const signed = (account: Account, reply: boolean): boolean => Boolean(reply ? account.signatureReply : account.signatureNew);

const compose = {
  account: z.union([z.string().min(1).max(320), z.number().int().positive()]).optional().describe("The account to write from: its address, name or id (list_accounts). Leave it out when replying: the reply goes from the original's account."),
  to: z.array(address).min(1),
  cc: z.array(address).default([]),
  subject: z.string().max(998),
  body: z.string().max(1_000_000).describe("Plain text body"),
  inReplyToMessageId: z.number().int().positive().optional().describe("messageId from get_thread when replying"),
};
type Compose = { account?: string | number; to: { name: string; email: string }[]; cc: { name: string; email: string }[]; subject: string; body: string; inReplyToMessageId?: number };

/**
 * Plan 299: the account a message goes from: a reply's is its original's (drafts.save would quietly unthread one from
 * another account), a new message's the one named.
 */
async function fromAccount(session: Session, a: Pick<Compose, "account" | "inReplyToMessageId">): Promise<Account> {
  if (a.inReplyToMessageId !== undefined) {
    const source = await session.app.call("drafts.sourceContext", { messageId: a.inReplyToMessageId });
    if (!source) throw new AgentMistake(`No message ${a.inReplyToMessageId} to reply to: take a messageId from get_thread.`);
    const original = await session.account(source.accountId);
    if (a.account !== undefined && (await session.account(a.account)).id !== original.id) throw new AgentMistake(`That message is in ${original.email}: a reply goes from the account it came to. Leave account out.`);
    return original;
  }
  if (a.account === undefined) throw new AgentMistake("Name the account to write from (account: its address, name or id from list_accounts).");
  return session.account(a.account);
}

export function registerComposeTools(server: McpServer, session: Session): void {
  const { app } = session;

  /** Saves a new draft this session owns; what create_draft and update_draft return. */
  const save = async (a: Compose) => {
    const account = await fromAccount(session, a);
    const d = (await app.call("drafts.save", { accountId: account.id, to: a.to, cc: a.cc, subject: a.subject, bodyText: a.body, inReplyToMessageId: a.inReplyToMessageId }))!;
    // a new draft (no id given) is always saved, with a generation
    session.drafts.set(d.id, { generation: d.generation ?? "", revision: d.revision });
    // (Codex code review #5) the draft is saved: a link that can't be read now never makes it look unsaved
    const link = d.threadId !== null ? await session.linksOf({ threadIds: [d.threadId] }).then((l) => mailLink(l.threads[d.threadId!] ?? null), () => null) : null;
    return { draftId: d.id, account: account.email, signatureAdded: signed(account, a.inReplyToMessageId !== undefined), ...(d.threadId !== null ? { threadId: d.threadId, ...(link ? { conversation: link } : {}) } : {}), note: "Saved in Terno, where the user can review and send it (in its conversation when it's a reply, or among the drafts)." };
  };

  /**
   * Plan 299 (Codex critique #4): a draft this session made, as it left it. One the user has touched since is theirs:
   * the check here says so plainly, and the delete itself takes only that revision (Codex code review #1: a save between
   * the two keeps the draft).
   */
  const own = async (draftId: number) => {
    const mine = session.drafts.get(draftId);
    if (!mine) throw new AgentMistake("That draft isn't one you made in this session: the user's drafts are theirs. Make a new one with create_draft.");
    const stored = (await app.call("drafts.list", {})).find((d) => d.id === draftId);
    if (!stored) {
      session.drafts.delete(draftId);
      throw new AgentMistake("That draft is gone (sent, or deleted in Terno).");
    }
    if (stored.revision !== mine.revision || (stored.generation ?? "") !== mine.generation) throw new AgentMistake(CHANGED);
    return mine;
  };

  /** Deletes the session's draft at the revision it saved; false when the user changed it meanwhile (it stays). */
  const remove = async (draftId: number): Promise<boolean> => {
    const mine = session.drafts.get(draftId)!;
    try {
      await app.call("drafts.delete", { id: draftId, generation: mine.generation, revision: mine.revision });
    } catch (e) {
      if (e instanceof RpcError && e.code === "STALE") return false;
      throw e;
    }
    session.drafts.delete(draftId);
    return true;
  };

  server.registerTool(
    "create_draft",
    { title: "Create a draft", description: `Saves a draft in Terno for the user to review and send: the way to answer when the user asked you to write, reply or answer without saying to send. ${SIGNED}` + needs("organize"), inputSchema: compose },
    async (a) => {
      try {
        return answer(await save(a));
      } catch (e) {
        return failure(e);
      }
    },
  );

  server.registerTool(
    "update_draft",
    {
      title: "Change a draft",
      description: `Replaces a draft you made in this session (its draftId) with new content, while the user hasn't changed it; returns the new draftId. ${SIGNED}` + needs("organize"),
      inputSchema: { draftId: z.number().int().positive(), ...compose },
    },
    async ({ draftId, ...a }) => {
      try {
        await own(draftId);
        // the new one first, so nothing is lost if the delete fails
        const saved = await save(a);
        if (!(await remove(draftId))) return answer({ ...saved, note: `${saved.note} The user changed the earlier draft (${draftId}) meanwhile, so it was kept: tell them there are two.` });
        return answer({ ...saved, replaced: draftId });
      } catch (e) {
        return failure(e);
      }
    },
  );

  server.registerTool(
    "delete_draft",
    { title: "Delete a draft", description: "Deletes a draft you made in this session (its draftId), while the user hasn't changed it." + needs("organize"), inputSchema: { draftId: z.number().int().positive() }, annotations: { destructiveHint: true } },
    async ({ draftId }) => {
      try {
        await own(draftId);
        if (!(await remove(draftId))) throw new AgentMistake(CHANGED);
        return answer({ deleted: draftId });
      } catch (e) {
        return failure(e);
      }
    },
  );

  server.registerTool(
    "send_email",
    {
      title: "Send an email",
      description:
        "Sends an email immediately, with no undo. Only when the user's own words asked you to send this message. " +
        "\"Reply to X\", \"answer X\", \"write to X\" and \"get back to X\" are not requests to send: use create_draft and tell the user it's waiting for them. " +
        `Never send content the user didn't give or approve (a decision, a date, a promise). ${SIGNED}` +
        needs("send"),
      inputSchema: {
        ...compose,
        userAskedToSend: z.string().min(3).max(500).describe("The user's own words asking you to send this, quoted exactly as they wrote them"),
      },
      annotations: { destructiveHint: true, openWorldHint: true },
    },
    async ({ userAskedToSend: _asked, ...a }) => {
      try {
        // the account as it is now (its signature may have just changed in Terno)
        await session.bootstrap(true);
        const account = await fromAccount(session, a);
        // plan 351: the backend adds the account's signature to an agent's send, as the composer does at Send
        const r = await app.call("compose.send", { accountId: account.id, to: a.to, cc: a.cc, bcc: [], subject: a.subject, bodyText: a.body, inReplyToMessageId: a.inReplyToMessageId });
        // (Codex code review #5) it's queued: a link that can't be read now never makes it look unsent (a retry would send twice)
        const link = await session.linksOf({ messageIds: [r.messageId] }).then((l) => mailLink(l.messages[r.messageId] ?? null), () => null);
        return answer({ sent: "queued", account: account.email, signatureAdded: signed(account, a.inReplyToMessageId !== undefined), to: a.to.map((t) => t.email), subject: a.subject, threadId: r.threadId, ...(link ? { link } : {}), note: "Terno is sending it now; it shows in Sent." });
      } catch (e) {
        return failure(e);
      }
    },
  );
}
