// Plan 387: imap.ts's runtime on the phone: imapflow's phone build (imapflow.phone.js, no Node inside) on the host's
// native mail socket, its own Buffer for APPEND's bytes, and SMTP through the portable client with the portable MIME
// builder in SMTP mode (Bcc rides the envelope, never the header).
import { buildRawPortable } from "./compose-portable";
import type { ImapRuntime } from "./imap-runtime";
import type { MailSocketApi } from "./mail-socket";
import { Buffer as PhoneBuffer, ImapFlow, createStreamsTransport } from "./phone-imapflow/imapflow.phone.js";
import { sendOverSmtp, verifyOverSmtp } from "./smtp-send";

export function phoneImapRuntime(sockets: MailSocketApi): ImapRuntime {
  return {
    ImapFlow,
    transport: createStreamsTransport(sockets),
    bytes: (raw) => PhoneBuffer.from(raw.buffer, raw.byteOffset, raw.byteLength),
    smtp: {
      send: (config, payload, hooks) => sendOverSmtp(config, payload, hooks, { sockets, buildRaw: (p) => buildRawPortable(p, { smtp: true }) }),
      verify: (config) => verifyOverSmtp(config, { sockets }),
    },
  };
}
