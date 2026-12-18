import { MAX_NATIVE_SENDERS, isNativeRef, nativeRef, type NativeSender } from "@terno/core";
import { addressKey, sameSender } from "@terno/core";
import type { Account, Address } from "@terno/core";
import { RpcError } from "@terno/core/rpc";
import { L } from "@terno/i18n";

/** Resolve the sender inside the transaction that consumes the draft. Gmail checks again before submission. */
export function senderOf(account: Account, sendAs?: string): { from: Address; replyTo?: string } {
  if (!sendAs) return { from: { name: account.senderName, email: account.email } };
  if (isNativeRef(sendAs)) {
    const sender = account.nativeSenders?.find((s) => sameSender(nativeRef(s), sendAs));
    if (!sender) throw new RpcError("BAD_REQUEST", L("smtpSender.gone"));
    return { from: { email: sender.email, name: sender.name } };
  }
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

export const senderSecret = (accountId: number, id: string) => "account:" + accountId + ":smtp_" + id.replaceAll("-", "");

export function changeSenders(account: Account | null, change: { sender: NativeSender; sealed: Uint8Array } | { remove: string }) {
  if (!account) throw new RpcError("NOT_FOUND", L("errors.accountGone"));
  const list = account.nativeSenders ?? [];
  if ("remove" in change) {
    const removed = list.find((s) => s.id === change.remove);
    if (!removed) throw new RpcError("NOT_FOUND", L("smtpSender.gone"));
    return { revoked: nativeRef(removed), json: JSON.stringify(list.filter((s) => s.id !== change.remove)), key: senderSecret(account.id, change.remove) };
  }
  const { sender } = change;
  assertCanAddSender(account, sender);
  return { revoked: null, json: JSON.stringify([...list, sender]), key: senderSecret(account.id, sender.id) };
}

/** Enqueue calls this again in its write transaction, after yielding recipient preparation. */
export function deliveryOf(account: Account, sendAs?: string) {
  const sender = senderOf(account, sendAs);
  const route = sendAs && isNativeRef(sendAs) ? { smtpSender: sendAs } : {};
  return { ...sender, route, smtp: account.kind === "imap" || !!route.smtpSender };
}

export function assertCanAddSender(account: Account, sender: NativeSender) {
  const list = account.nativeSenders ?? [];
  if (list.length >= MAX_NATIVE_SENDERS || sameSender(account.email, sender.email) || list.some((s) => s.id === sender.id || sameSender(s.email, sender.email)))
    throw new RpcError("BAD_REQUEST", L("smtpSender.duplicate"));
}
