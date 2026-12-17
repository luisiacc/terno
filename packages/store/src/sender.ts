import type { Account, Address } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";

/** Resolve the sender inside the transaction that consumes the draft. Gmail checks again before submission. */
export function senderOf(account: Account, sendAs?: string): { from: Address; replyTo?: string } {
  if (!sendAs) return { from: { name: account.senderName, email: account.email } };
  const alias = account.kind === "gmail" && account.sendAs?.find((a) => a.email === sendAs);
  if (!alias) throw new RpcError("BAD_REQUEST", L("errors.gmail.sendAs"));
  return { from: { name: alias.name || account.senderName, email: alias.email }, ...(alias.replyTo && { replyTo: alias.replyTo }) };
}
