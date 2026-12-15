// Plan 464: `invitation_events` on IndexedDB, like SQL's (packages/db/src/invitations.ts; the rules are the store's).
import type { InvitationRecord } from "@terno/core";
import { toInvitationRecord, type InvitationRow, type InvitationRows } from "@terno/store";
import { T, type Ctx } from "./mail";

export function idbInvitationRows(c: Ctx): InvitationRows {
  return {
    get: (accountId, uid, recurrenceId) => T(c, "invitation_events").get(accountId, uid, recurrenceId) as InvitationRow | undefined,
    put: (r) => {
      T(c, "invitation_events").put({ ...r });
    },
    opState: (opId) => T(c, "ops").get(opId)?.state as string | undefined,
  };
}

export function invitationRecords(c: Ctx, accountId: number, keys: readonly { uid: string; recurrenceId: string }[]): InvitationRecord[] {
  const rows = idbInvitationRows(c);
  return keys.flatMap((k) => {
    const r = rows.get(accountId, k.uid, k.recurrenceId);
    return r ? [toInvitationRecord(r)] : [];
  });
}
