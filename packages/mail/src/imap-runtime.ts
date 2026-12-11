// Plan 387: what imap.ts runs on, handed in by its registry instead of imported, so the same provider runs on the
// desktop (Node's imapflow and its own sockets) and on the phone (the generated imapflow.phone.js over the native mail
// socket). Types only: nothing here reaches imapflow or Node.
import type { ImapFlow, ImapFlowOptions } from "imapflow";
import type { SmtpConfig, SmtpSendHooks, SmtpSendResult } from "./smtp-outcomes";
import type { SendPayload } from "./types";

export interface ImapRuntime {
  /** imapflow's client: the real one on the desktop, the generated phone build on the phone */
  ImapFlow: typeof ImapFlow;
  /** the socket imapflow runs over; none means imapflow's own (Node's net and tls) */
  transport?: ImapFlowOptions["transport"];
  /** a view of the bytes as the Buffer this imapflow takes (APPEND's message) */
  bytes(raw: Uint8Array): Parameters<ImapFlow["append"]>[1];
  /** SMTP: a send builds the message's wire bytes and submits them; verify signs in only */
  smtp: {
    send(config: SmtpConfig, payload: SendPayload, hooks?: SmtpSendHooks): Promise<SmtpSendResult>;
    verify(config: SmtpConfig): Promise<void>;
  };
}

/** byte-for-byte equality, as Buffer#equals, for any Uint8Array */
export function bytesEqual(a: Uint8Array | undefined | null, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}
