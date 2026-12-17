import { ownAddresses, sameDraftSender } from "@terno/client/compose-fields";
import { nothingTyped, type DraftFields } from "@terno/client/draft-fields";
import type { RpcLike } from "@terno/client/rpc";
import type { Account, ReplyAnswerOffer, ThreadDetail } from "@terno/core";
import type { WriteNow } from "./ai-write";
import type { ReplyCard } from "./ai-replies";
import { composer } from "./composer";

/**
 * Plan 380 §4 (plan 339): Use or a pill, from the reader's card. The reply composer opens as Reply opens it, the row is
 * marked used, and the words go in: Use's as written ahead, a pill's written now by `ai.compose` with its answer, through
 * the composer's own Write. Taking that draft back to nothing, or deleting it, gives the card back. Nothing is sent.
 *
 * `stale`: what's said when the row moved on (out of date); the composer it opened goes again if nothing's in it.
 * `changed`: what's said when the composer was written in while the row was being taken (its people, its account or its
 * words): nothing lands over that, and the card is offered again (Astra's review of plan 380 steps 3 and 4, 2).
 */
export async function landReply(o: {
  rpc: RpcLike;
  card: ReplyCard;
  detail: ThreadDetail;
  accounts: readonly Account[];
  /** Use (null), or the answer a pill gives */
  answer: ReplyAnswerOffer | null;
  /** the gate and the signature, for the draft as it is when a pill's words are asked */
  now: (fields: DraftFields) => WriteNow;
  stale: () => void;
  changed: () => void;
}): Promise<void> {
  const { card } = o;
  await card.landing(async () => {
    const shown = card.state;
    if (shown?.phase !== "ready") return;
    const row = shown.row;
    if (o.answer === null && !row.body?.trim()) return;
    if (!(await composer.open(o.rpc, { kind: "reply", detail: o.detail }, o.accounts))) return;
    const open = composer.current();
    if (!open) return;
    const opened = open.session.fields;
    const used = await card.take(row, o.detail, ownAddresses(o.accounts), opened.sendAs);
    const here = composer.current()?.session === open.session;
    if (!used) {
      o.stale();
      if (here && unchanged(opened, open.session.fields) && nothingTyped(open.session.fields)) void composer.close(open);
      return;
    }
    // the composer went meanwhile: nothing lands, and the card is offered again
    if (!here) return void card.giveBack(used);
    // written for Reply's people, in an empty reply: changed meanwhile, it isn't that any more
    if (!unchanged(opened, open.session.fields)) {
      o.changed();
      return void card.giveBack(used);
    }
    open.write.linked(() => void card.giveBack(used));
    if (o.answer === null) open.write.place(row.body ?? "");
    else open.write.write({ op: { kind: "decision", decision: o.answer } }, o.now(open.session.fields));
  });
}

const unchanged = (a: DraftFields, b: DraftFields): boolean => sameDraftSender(a, b) && a.toText === b.toText && a.ccText === b.ccText && a.bccText === b.bccText && a.bodyText === b.bodyText;
