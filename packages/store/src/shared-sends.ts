/**
 * Plan 371: a scheduled send kept by every device that holds its mail account. The device that scheduled it keeps its
 * draft and its `scheduled_sends` row (with the send's sync id, revision and Message-ID); another device keeps the send
 * as its own row here (`shared_sends`, never a made-up draft) and queues it without a draft only once it holds the
 * server's claim. Each claim a device makes is kept before it's asked (`send_reports`), linked to the send it queued in
 * that send's own transaction, and kept until the server took its report (revisions 1, 4, 5).
 */

/** What threads a reply, worked out where it was scheduled (revision 5: local ids never cross devices). */
export interface SendThreading {
  inReplyTo: string | null;
  references: string[];
  /** the provider's own thread id (Gmail's), the same on every device holding the account */
  providerThreadId: string | null;
}

/** A Message-ID as Terno mints it: `<random>@<the account's domain>`, without the angle brackets. */
export const MESSAGE_ID_RE = /^[A-Za-z0-9._%+=-]{1,128}@[A-Za-z0-9.-]{1,253}$/;

/** Another device's shared send, as this device holds it. */
export interface SharedSendRow {
  sendId: string;
  accountId: number;
  revision: number;
  sendAt: number;
  /** the `sched` record's value as it came (the message's parts are records of their own, in the mirror) */
  recordJson: string;
  updatedAt: number;
}

/** A claim this device asked for, and what became of the send it queued. */
export interface SendReportRow {
  sendId: string;
  accountId: number;
  revision: number;
  /** random per claim: the server grants the same install and attempt again (a lost answer) */
  attempt: string;
  /** the send it queued (null: not queued yet) */
  opId: string | null;
  /** "sent" or "givenBack" once known (a descriptive value: anything else reads as not known yet) */
  outcome: string | null;
  /** why it was given back (an i18n key, or the error's words) */
  detail: string | null;
  at: number;
}

export interface SharedSendsStore {
  /** every shared send held here, soonest first */
  list(): Promise<SharedSendRow[]>;
  get(sendId: string): Promise<SharedSendRow | null>;
  /** another device's send, or a newer revision of it (an older or equal one changes nothing); false: not written */
  put(row: Omit<SharedSendRow, "updatedAt">, now: number): Promise<boolean>;
  delete(sendId: string): Promise<boolean>;
  reports: {
    list(): Promise<SendReportRow[]>;
    get(sendId: string): Promise<SendReportRow | null>;
    byOp(opId: string): Promise<SendReportRow | null>;
    /**
     * A claim about to be asked, kept first. A send already queued under a claim keeps that claim (its attempt and op):
     * the row as it's kept now is returned either way.
     */
    begin(r: { sendId: string; accountId: number; revision: number; attempt: string; at: number }): Promise<SendReportRow>;
    /** what became of the queued send, once (false: there's none, or it's settled already) */
    settle(sendId: string, outcome: "sent" | "givenBack", detail: string | null): Promise<boolean>;
    delete(sendId: string): Promise<boolean>;
  };
}
