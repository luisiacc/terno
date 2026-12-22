import { toBase64Url } from "@terno/cloud-protocol";
import { holdsToken } from "@terno/sync";
import type { PushEngine } from "./mail-wakes";

/**
 * Plan 540: mail push for a phone by itself (nobody's device set up yet, or syncing off here). Terno's server still
 * hears only opaque handles for its mailboxes, made with a key no other device has, so no Mac can ask or answer for it.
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
