// Plan 387: the SMTP envelope and the canonical-wire check, without nodemailer: they never needed it, and the portable
// client (smtp-client.ts) reads them on the phone and the desktop alike.
import { asciiEmail, ATTACHMENT_CHUNK } from "@terno/core";
import { L } from "@terno/i18n";
import { checkMimeSize, yieldPreparation } from "./attachment-payload";
import { ProviderError, type SendPayload } from "./types";

export function envelopeOf(p: SendPayload): { from: string; to: string[] } {
  return { from: asciiEmail(p.from.email), to: [...p.to, ...p.cc, ...p.bcc].map((a) => asciiEmail(a.email)) };
}

export const nonCanonicalWire = () => new ProviderError(L("errors.sentCopy.unavailable"), false);

export function checkLineBreaks(bytes: Uint8Array, previous: number): number {
  for (const byte of bytes) {
    if ((byte === 10 && previous !== 13) || (previous === 13 && byte !== 10)) throw nonCanonicalWire();
    previous = byte;
  }
  return previous;
}

/** A sealed older capture must never be rewritten or silently changed by SMTP. */
export async function checkSmtpWire(raw: Uint8Array): Promise<void> {
  checkMimeSize(raw.byteLength);
  let previous = -1;
  for (let offset = 0; offset < raw.byteLength; offset += ATTACHMENT_CHUNK) {
    previous = checkLineBreaks(raw.subarray(offset, offset + ATTACHMENT_CHUNK), previous);
    await yieldPreparation();
  }
  if (previous !== 10) throw nonCanonicalWire();
}
