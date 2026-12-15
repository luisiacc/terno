// Plan 463: what Terno knows of the invitations an account has read (`invitation_events`): each event's newest revision
// seen, whether that was a cancellation, and the answer Terno sent. Both stores keep the same rows through these
// functions (the conformance suite holds them to the same answers).

import { compareRevision, invitationAnswerOf, type InvitationAnswer, type InvitationRecord } from "@terno/core";
import { L } from "@terno/i18n";
import { RpcError } from "@terno/core/rpc";

export interface InvitationRow {
  account_id: number;
  uid: string;
  recurrence_id: string;
  seen_sequence: number;
  seen_stamp: string;
  cancelled: number;
  answer: string | null;
  answer_sequence: number | null;
  answer_stamp: string | null;
  reply_stamp: string | null;
  answered_at: number | null;
  op_id: string | null;
  /** the answer before the latest one whose send hadn't failed: what stands when the latest one's send fails */
  prev_answer: string | null;
  prev_answer_sequence: number | null;
  prev_answer_stamp: string | null;
  prev_op_id: string | null;
}

/** One event's revision as an invitation tells it (`invitationRevisions`). */
export interface InvitationRevision {
  uid: string;
  /** "" the series */
  recurrenceId: string;
  sequence: number;
  stamp: string;
  cancelled: boolean;
}

/** The answer a send carries (`SendCommand.invitation`), written in the send's own transaction. */
export interface InvitationAnswerWrite {
  uid: string;
  recurrenceId: string;
  /** the request answered */
  sequence: number;
  stamp: string;
  answer: InvitationAnswer;
  /** the REPLY's own DTSTAMP */
  replyStamp: string;
  /** the last REPLY's DTSTAMP when the backend built this one: another answer since makes this one stale */
  expectReplyStamp: string | null;
}

export interface InvitationStore {
  get(accountId: number, keys: readonly { uid: string; recurrenceId: string }[]): Promise<InvitationRecord[]>;
  /** Records the revisions read: a newer one replaces what was seen (and whether it's a cancellation); an older one changes nothing. */
  noteSeen(accountId: number, revisions: readonly InvitationRevision[]): Promise<void>;
}

/** How a store reads and writes its rows, inside its own transaction. */
export interface InvitationRows {
  get(accountId: number, uid: string, recurrenceId: string): InvitationRow | undefined;
  put(row: InvitationRow): void;
  /** an op's state, undefined once it's gone */
  opState(opId: string): string | undefined;
}

/** Keys an invitation's UID and RECURRENCE-ID can take (what a store keeps; longer is a malformed invitation). */
export const INVITATION_KEY_MAX = 1024;

const validKey = (uid: string, recurrenceId: string) => uid.length > 0 && uid.length <= INVITATION_KEY_MAX && recurrenceId.length <= INVITATION_KEY_MAX;

export function toInvitationRecord(r: InvitationRow): InvitationRecord {
  return {
    accountId: r.account_id,
    uid: r.uid,
    recurrenceId: r.recurrence_id,
    seenSequence: r.seen_sequence,
    seenStamp: r.seen_stamp,
    cancelled: r.cancelled === 1,
    // plan 267: a value the store doesn't know reads as no answer
    answer: invitationAnswerOf(r.answer),
    answerSequence: r.answer_sequence,
    answerStamp: r.answer_stamp,
    replyStamp: r.reply_stamp,
    answeredAt: r.answered_at,
    opId: r.op_id,
    prevAnswer: invitationAnswerOf(r.prev_answer),
    prevAnswerSequence: r.prev_answer_sequence,
    prevAnswerStamp: r.prev_answer_stamp,
    prevOpId: r.prev_op_id,
  };
}

const blank = (accountId: number, uid: string, recurrenceId: string, sequence: number, stamp: string): InvitationRow => ({
  account_id: accountId,
  uid,
  recurrence_id: recurrenceId,
  seen_sequence: sequence,
  seen_stamp: stamp,
  cancelled: 0,
  answer: null,
  answer_sequence: null,
  answer_stamp: null,
  reply_stamp: null,
  answered_at: null,
  op_id: null,
  prev_answer: null,
  prev_answer_sequence: null,
  prev_answer_stamp: null,
  prev_op_id: null,
});

/** One revision an event's: the newest of those given, a cancellation winning at the same revision (as `noteSeenRows` keeps them). */
function newestEach(revisions: readonly InvitationRevision[]): InvitationRevision[] {
  const out = new Map<string, InvitationRevision>();
  for (const r of revisions) {
    const key = `${r.uid}\n${r.recurrenceId}`;
    const was = out.get(key);
    const order = was ? compareRevision(r, was) : 1;
    if (order > 0) out.set(key, r);
    else if (order === 0 && r.cancelled && !was!.cancelled) out.set(key, r);
  }
  return [...out.values()];
}

export function noteSeenRows(rows: InvitationRows, accountId: number, revisions: readonly InvitationRevision[]): void {
  // a conversation's updates repeat the same instances: one lookup an event, whatever the count of parts
  for (const r of newestEach(revisions)) {
    if (!validKey(r.uid, r.recurrenceId) || !Number.isSafeInteger(r.sequence) || r.sequence < 0) continue;
    const row = rows.get(accountId, r.uid, r.recurrenceId);
    if (!row) {
      rows.put({ ...blank(accountId, r.uid, r.recurrenceId, r.sequence, r.stamp), cancelled: r.cancelled ? 1 : 0 });
      continue;
    }
    const order = compareRevision(r, { sequence: row.seen_sequence, stamp: row.seen_stamp });
    // the newest message seen decides; at the same revision a cancellation wins (it can only follow its request)
    if (order > 0) rows.put({ ...row, seen_sequence: r.sequence, seen_stamp: r.stamp, cancelled: r.cancelled ? 1 : 0 });
    else if (order === 0 && r.cancelled && row.cancelled !== 1) rows.put({ ...row, cancelled: 1 });
  }
}

/**
 * Before a send that carries an answer is queued: refuses an answer to a revision that a newer one or a cancellation
 * (of the event, or of the whole series for an instance) has overtaken since the card was read (another window may have
 * read it in between), one another answer overtook since it was built (its DTSTAMP would not be the latest), and the
 * same answer to the same revision while its send hasn't failed (a second click).
 */
export function checkAnswer(rows: InvitationRows, accountId: number, a: InvitationAnswerWrite): void {
  if (!validKey(a.uid, a.recurrenceId)) throw new RpcError("BAD_REQUEST", L("invitation.refused.unreadable"));
  const row = rows.get(accountId, a.uid, a.recurrenceId);
  const series = a.recurrenceId ? rows.get(accountId, a.uid, "") : undefined;
  const seen = (r: InvitationRow) => compareRevision({ sequence: r.seen_sequence, stamp: r.seen_stamp }, a);
  if ((row && (seen(row) > 0 || (row.cancelled === 1 && seen(row) >= 0))) || (series?.cancelled === 1 && seen(series) >= 0)) {
    throw new RpcError("STALE", L("invitation.refused.changed"), { reason: "changed" });
  }
  if ((row?.reply_stamp ?? null) !== a.expectReplyStamp) throw new RpcError("STALE", L("invitation.refused.changed"), { reason: "answerRaced" });
  if (row && row.answer === a.answer && row.answer_sequence === a.sequence && row.answer_stamp === a.stamp && row.op_id && rows.opState(row.op_id) !== "failed") {
    throw new RpcError("STALE", L("invitation.refused.changed"), { reason: "answerSent", opId: row.op_id });
  }
}

export function writeAnswer(rows: InvitationRows, accountId: number, a: InvitationAnswerWrite, opId: string, now: number): void {
  const row = rows.get(accountId, a.uid, a.recurrenceId) ?? blank(accountId, a.uid, a.recurrenceId, a.sequence, a.stamp);
  // the revision answered was seen, whatever was noted before
  const seen = compareRevision(a, { sequence: row.seen_sequence, stamp: row.seen_stamp }) > 0 ? { seen_sequence: a.sequence, seen_stamp: a.stamp, cancelled: 0 } : {};
  // the answer this one replaces stands behind it, unless its own send failed (then the one before it still does), or
  // it's still on its way while the one before it is known to have gone (two quick changes that both fail keep that one)
  const state = row.op_id ? rows.opState(row.op_id) : undefined;
  const settledBefore = !!row.prev_op_id && rows.opState(row.prev_op_id) === "succeeded";
  const stood = row.answer && row.op_id && state !== "failed" && !(settledBefore && (state === "queued" || state === "running"));
  const prev = stood ? { prev_answer: row.answer, prev_answer_sequence: row.answer_sequence, prev_answer_stamp: row.answer_stamp, prev_op_id: row.op_id } : {};
  rows.put({ ...row, ...seen, ...prev, answer: a.answer, answer_sequence: a.sequence, answer_stamp: a.stamp, reply_stamp: a.replyStamp, answered_at: now, op_id: opId });
}
