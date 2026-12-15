// Plan 463: `invitation_events` on SQLite (the rules are the store's, `@terno/store` invitations).
import type { InvitationRecord } from "@terno/core";
import { toInvitationRecord, type InvitationRow, type InvitationRows } from "@terno/store";
import type { Db } from "./sqlite";

const COLUMNS = "account_id, uid, recurrence_id, seen_sequence, seen_stamp, cancelled, answer, answer_sequence, answer_stamp, reply_stamp, answered_at, op_id, prev_answer, prev_answer_sequence, prev_answer_stamp, prev_op_id";

export function sqlInvitationRows(db: Db): InvitationRows {
  return {
    get: (accountId, uid, recurrenceId) => db.get<InvitationRow>(`SELECT ${COLUMNS} FROM invitation_events WHERE account_id = ? AND uid = ? AND recurrence_id = ?`, accountId, uid, recurrenceId),
    put: (r) => {
      db.run(`INSERT OR REPLACE INTO invitation_events (${COLUMNS}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, r.account_id, r.uid, r.recurrence_id, r.seen_sequence, r.seen_stamp, r.cancelled, r.answer, r.answer_sequence, r.answer_stamp, r.reply_stamp, r.answered_at, r.op_id, r.prev_answer, r.prev_answer_sequence, r.prev_answer_stamp, r.prev_op_id);
    },
    opState: (opId) => db.get<{ state: string }>("SELECT state FROM ops WHERE id = ?", opId)?.state,
  };
}

export function invitationRecords(db: Db, accountId: number, keys: readonly { uid: string; recurrenceId: string }[]): InvitationRecord[] {
  const rows = sqlInvitationRows(db);
  return keys.flatMap((k) => {
    const r = rows.get(accountId, k.uid, k.recurrenceId);
    return r ? [toInvitationRecord(r)] : [];
  });
}
