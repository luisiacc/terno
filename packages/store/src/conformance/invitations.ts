import { describe, expect, it } from "vitest";
import type { MailStore, SendCommand } from "../mail-store";
import type { InvitationAnswerWrite } from "../invitations";
import { withAccounts } from "./fixtures";

const NOW = 1_800_000_000_000;
const ana = { name: "Ana Ruiz", email: "ana.ruiz@example.org" };
const ICS = "BEGIN:VCALENDAR\r\nMETHOD:REPLY\r\nEND:VCALENDAR\r\n";

const answer = (a: Partial<InvitationAnswerWrite> = {}): InvitationAnswerWrite => ({ uid: "ev1", recurrenceId: "", sequence: 0, stamp: "20261214T100000Z", answer: "accepted", replyStamp: "20261214T120000Z", expectReplyStamp: null, ...a });
const send = (accountId: number, a: InvitationAnswerWrite, now = NOW): SendCommand => ({ accountId, to: [ana], cc: [], bcc: [], subject: "Accepted: Planning", bodyText: "Sam accepted this invitation.", recordReply: false, invitation: { ics: ICS, answer: a }, now });

/** Plan 464: `invitation_events`: revisions seen, and an answer written with its send, the same in both stores. */
export function defineInvitationsConformance(fresh: () => Promise<MailStore>, reopen: (store: MailStore) => Promise<MailStore>): void {
  describe("invitations (plan 464)", () => {
    it("keeps the newest revision seen, a cancellation at or after it, and never goes back", async () => {
      const s = await fresh();
      const [a] = await withAccounts(s, 1);
      await s.invitations.noteSeen(a!, [{ uid: "ev1", recurrenceId: "", sequence: 1, stamp: "20261214T100000Z", cancelled: false }]);
      await s.invitations.noteSeen(a!, [{ uid: "ev1", recurrenceId: "", sequence: 0, stamp: "20301214T100000Z", cancelled: true }]);
      expect(await s.invitations.get(a!, [{ uid: "ev1", recurrenceId: "" }])).toMatchObject([{ seenSequence: 1, cancelled: false }]);
      await s.invitations.noteSeen(a!, [{ uid: "ev1", recurrenceId: "", sequence: 1, stamp: "20261214T100000Z", cancelled: true }]);
      expect(await s.invitations.get(a!, [{ uid: "ev1", recurrenceId: "" }])).toMatchObject([{ seenSequence: 1, cancelled: true }]);
      // re-invited: a newer request clears it
      await s.invitations.noteSeen(a!, [{ uid: "ev1", recurrenceId: "", sequence: 2, stamp: "20261214T100000Z", cancelled: false }, { uid: "ev1", recurrenceId: "20270301T100000Z", sequence: 2, stamp: "x", cancelled: true }]);
      const store = await reopen(s);
      expect(await store.invitations.get(a!, [{ uid: "ev1", recurrenceId: "" }, { uid: "ev1", recurrenceId: "20270301T100000Z" }, { uid: "none", recurrenceId: "" }])).toMatchObject([
        { uid: "ev1", recurrenceId: "", seenSequence: 2, cancelled: false, answer: null },
        { uid: "ev1", recurrenceId: "20270301T100000Z", seenSequence: 2, cancelled: true },
      ]);
      // what isn't a key is skipped, not stored
      await store.invitations.noteSeen(a!, [{ uid: "", recurrenceId: "", sequence: 0, stamp: "", cancelled: false }, { uid: "x".repeat(2000), recurrenceId: "", sequence: 0, stamp: "", cancelled: false }]);
      expect(await store.invitations.get(a!, [{ uid: "", recurrenceId: "" }, { uid: "x".repeat(2000), recurrenceId: "" }])).toEqual([]);
    });

    it("writes the answer with its send: the REPLY in the op's payload, the answer and its op in one transaction", async () => {
      const s = await fresh();
      const [a] = await withAccounts(s, 1);
      const q = await s.compose.queueSend(send(a!, answer()));
      const op = (await s.ops.get(q.opId))!;
      expect(JSON.parse(op.payload_json).calendar).toEqual({ method: "REPLY", ics: ICS });
      const store = await reopen(s);
      expect(await store.invitations.get(a!, [{ uid: "ev1", recurrenceId: "" }])).toMatchObject([
        { answer: "accepted", answerSequence: 0, answerStamp: "20261214T100000Z", replyStamp: "20261214T120000Z", answeredAt: NOW, opId: q.opId, seenSequence: 0 },
      ]);
      // a send without one carries none
      const plain = await store.compose.queueSend({ ...send(a!, answer()), invitation: undefined });
      expect(JSON.parse((await store.ops.get(plain.opId))!.payload_json).calendar).toBeUndefined();
    });

    it("plan 475 stage 6: an organizer's REQUEST or CANCEL rides as the calendar alternative, with no answer written", async () => {
      const s = await fresh();
      const [a] = await withAccounts(s, 1);
      for (const method of ["REQUEST", "CANCEL"] as const) {
        const q = await s.compose.queueSend({ ...send(a!, answer()), invitation: undefined, calendar: { method, ics: ICS } });
        expect(JSON.parse((await s.ops.get(q.opId))!.payload_json).calendar).toEqual({ method, ics: ICS });
      }
      expect(await s.invitations.get(a!, [{ uid: "ev1", recurrenceId: "" }])).toEqual([]);
    });

    it("refuses a second click and an answer another overtook, and queues nothing for them", async () => {
      const s = await fresh();
      const [a] = await withAccounts(s, 1);
      const first = await s.compose.queueSend(send(a!, answer()));
      const before = (await s.debug.snapshot()).messages.length;
      // the same answer to the same revision, its send not failed
      await expect(s.compose.queueSend(send(a!, answer({ expectReplyStamp: "20261214T120000Z", replyStamp: "20261214T120001Z" })))).rejects.toMatchObject({ code: "STALE", details: { reason: "answerSent", opId: first.opId } });
      // built before the first was written (it expected no reply yet)
      await expect(s.compose.queueSend(send(a!, answer({ answer: "declined" })))).rejects.toMatchObject({ code: "STALE", details: { reason: "answerRaced" } });
      expect((await s.debug.snapshot()).messages.length).toBe(before);
      // a change of answer goes
      const changed = await s.compose.queueSend(send(a!, answer({ answer: "declined", expectReplyStamp: "20261214T120000Z", replyStamp: "20261214T120001Z" }), NOW + 1));
      expect(await s.invitations.get(a!, [{ uid: "ev1", recurrenceId: "" }])).toMatchObject([{ answer: "declined", opId: changed.opId, replyStamp: "20261214T120001Z" }]);
      // once its send failed, the same answer can go again
      await s.ops.claimReady(NOW + 2, 10);
      expect(await s.ops.fail(changed.opId, "boom", false, NOW + 2)).toBe("failed");
      const again = await s.compose.queueSend(send(a!, answer({ answer: "declined", expectReplyStamp: "20261214T120001Z", replyStamp: "20261214T120002Z" }), NOW + 3));
      expect(again.opId).not.toBe(changed.opId);
    });

    it("refuses an answer a newer revision or a cancellation overtook since the card was read (Codex code review #2)", async () => {
      const s = await fresh();
      const [a] = await withAccounts(s, 1);
      // another window read a newer request in between
      await s.invitations.noteSeen(a!, [{ uid: "ev1", recurrenceId: "", sequence: 1, stamp: "20261214T100000Z", cancelled: false }]);
      await expect(s.compose.queueSend(send(a!, answer()))).rejects.toMatchObject({ code: "STALE", details: { reason: "changed" } });
      // its cancellation
      await s.invitations.noteSeen(a!, [{ uid: "ev1", recurrenceId: "", sequence: 1, stamp: "20261214T100000Z", cancelled: true }]);
      await expect(s.compose.queueSend(send(a!, answer({ sequence: 1 })))).rejects.toMatchObject({ code: "STALE", details: { reason: "changed" } });
      // the series' cancellation, for an instance
      await expect(s.compose.queueSend(send(a!, answer({ sequence: 1, recurrenceId: "20270301T100000Z" })))).rejects.toMatchObject({ code: "STALE", details: { reason: "changed" } });
      expect((await s.debug.snapshot()).ops.filter((o) => o.kind === "send")).toEqual([]);
      // re-invited: a newer request can be answered
      await s.invitations.noteSeen(a!, [{ uid: "ev1", recurrenceId: "", sequence: 2, stamp: "20261214T100000Z", cancelled: false }]);
      await expect(s.compose.queueSend(send(a!, answer({ sequence: 2 })))).resolves.toMatchObject({ opId: expect.any(String) });
    });

    it("keeps the answer that stands behind the latest, for when the latest one's send fails (Codex code review #4)", async () => {
      const s = await fresh();
      const [a] = await withAccounts(s, 1);
      const accept = await s.compose.queueSend(send(a!, answer()));
      const decline = await s.compose.queueSend(send(a!, answer({ answer: "declined", expectReplyStamp: "20261214T120000Z", replyStamp: "20261214T120001Z" }), NOW + 1));
      expect(await s.invitations.get(a!, [{ uid: "ev1", recurrenceId: "" }])).toMatchObject([{ answer: "declined", opId: decline.opId, prevAnswer: "accepted", prevOpId: accept.opId, prevAnswerSequence: 0, prevAnswerStamp: "20261214T100000Z" }]);
      // Decline's send failed: a retry (Maybe) keeps Accept behind it, not the failed Decline
      await s.ops.claimReady(NOW + 2, 10);
      expect(await s.ops.fail(decline.opId, "boom", false, NOW + 2)).toBe("failed");
      await s.compose.queueSend(send(a!, answer({ answer: "tentative", expectReplyStamp: "20261214T120001Z", replyStamp: "20261214T120002Z" }), NOW + 3));
      const store = await reopen(s);
      expect(await store.invitations.get(a!, [{ uid: "ev1", recurrenceId: "" }])).toMatchObject([{ answer: "tentative", prevAnswer: "accepted", prevOpId: accept.opId }]);
    });

    it("keeps an answer that went behind two quick changes still on their way (Codex's second round)", async () => {
      const s = await fresh();
      const [a] = await withAccounts(s, 1);
      const accept = await s.compose.queueSend(send(a!, answer()));
      await s.ops.claimReady(NOW, 10);
      await s.ops.complete(accept.opId, undefined, NOW);
      await s.compose.queueSend(send(a!, answer({ answer: "tentative", expectReplyStamp: "20261214T120000Z", replyStamp: "20261214T120001Z" }), NOW + 1));
      await s.compose.queueSend(send(a!, answer({ answer: "declined", expectReplyStamp: "20261214T120001Z", replyStamp: "20261214T120002Z" }), NOW + 2));
      expect(await s.invitations.get(a!, [{ uid: "ev1", recurrenceId: "" }])).toMatchObject([{ answer: "declined", prevAnswer: "accepted", prevOpId: accept.opId }]);
    });

    it("records a conversation's many repeats of an event as its newest revision, a cancellation winning at the same one", async () => {
      const s = await fresh();
      const [a] = await withAccounts(s, 1);
      const r = (sequence: number, cancelled: boolean) => ({ uid: "ev1", recurrenceId: "i1", sequence, stamp: "20261214T100000Z", cancelled });
      await s.invitations.noteSeen(a!, [r(1, false), r(2, false), r(2, true), r(2, false), r(0, true)]);
      expect(await s.invitations.get(a!, [{ uid: "ev1", recurrenceId: "i1" }])).toMatchObject([{ seenSequence: 2, cancelled: true }]);
    });

    it("an answer to a newer revision than seen records it seen; the account's rows go with it", async () => {
      const s = await fresh();
      const [a, b] = await withAccounts(s, 2);
      await s.invitations.noteSeen(a!, [{ uid: "ev1", recurrenceId: "", sequence: 0, stamp: "20261214T100000Z", cancelled: true }]);
      await s.compose.queueSend(send(a!, answer({ sequence: 3 })));
      expect(await s.invitations.get(a!, [{ uid: "ev1", recurrenceId: "" }])).toMatchObject([{ seenSequence: 3, cancelled: false, answerSequence: 3 }]);
      await s.invitations.noteSeen(b!, [{ uid: "ev1", recurrenceId: "", sequence: 0, stamp: "s", cancelled: false }]);
      await s.accounts.remove(a!);
      const store = await reopen(s);
      expect(await store.invitations.get(a!, [{ uid: "ev1", recurrenceId: "" }])).toEqual([]);
      expect(await store.invitations.get(b!, [{ uid: "ev1", recurrenceId: "" }])).toHaveLength(1);
    });
  });
}
