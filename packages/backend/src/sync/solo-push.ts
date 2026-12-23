import { toBase64Url } from "@terno/cloud-protocol";
import { holdsToken } from "@terno/sync";
import type { PushEngine } from "./mail-wakes";

/**
 * Plan 540: mail push for a phone with no records engine. Terno's server still hears only opaque handles for its mailboxes.
 * With nobody's device set up yet they're made with a key no other device has; with only syncing off here, with the
 * person's own (`kIndex`), so two of their phones never keep two watches on one mailbox.
 */
export class SoloPush implements PushEngine {
  readonly identity = Symbol();
  constructor(readonly accountId: string, readonly epoch: number, private readonly key: Uint8Array) {}

  mailHandle(account: { kind: string; email: string }): string {
    return toBase64Url(holdsToken(this.key, account.kind, account.email));
  }

  requestedMail(): boolean {
    return false;
  }
}
