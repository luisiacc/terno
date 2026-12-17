import { addressKey, sameSender } from "@terno/core";
import type { Account, Address } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";

/** Resolve the sender inside the transaction that consumes the draft. Gmail checks again before submission. */
export function senderOf(account: Account, sendAs?: string): { from: Address; replyTo?: string } {
  if (!sendAs) return { from: { name: account.senderName, email: account.email } };
  const alias = account.kind === "gmail" && account.sendAs?.find((a) => sameSender(a.email, sendAs));
  if (!alias) throw new RpcError("BAD_REQUEST", L("errors.gmail.sendAs"));
  return { from: { name: alias.name, email: alias.email }, ...(alias.replyTo && { replyTo: alias.replyTo }) };
}

/** A copy from a verified alias is our own even before its first Sent copy is indexed. */
export function addVerifiedSenders(own: Set<string>, accounts: readonly Account[]): void {
  for (const account of accounts) {
    if (account.kind === "gmail") for (const alias of account.sendAs ?? []) own.add(addressKey(alias.email));
  }
}
