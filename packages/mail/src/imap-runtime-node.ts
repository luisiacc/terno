// Plan 387: imap.ts's runtime on the desktop: Node's imapflow on its own sockets, Node's Buffer, and SMTP as smtp.ts sends.
import { ImapFlow } from "imapflow";
import type { ImapRuntime } from "./imap-runtime";
import { sendViaSmtp, verifySmtp } from "./smtp";

export const nodeImapRuntime: ImapRuntime = {
  ImapFlow,
  bytes: (raw) => Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength),
  smtp: { send: sendViaSmtp, verify: verifySmtp },
};
