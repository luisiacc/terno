import { MAX_NATIVE_SENDERS, isNativeRef, nativeRef, type NativeSender } from "@terno/core";
import { addressKey, connectionMembers, sameNativeSender, sameSender, senderConnection } from "@terno/core";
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

export interface SenderSnapshot {
  members: readonly NativeSender[];
  blob?: Uint8Array;
}
export type SenderChange = ({ sender: NativeSender; sealed: Uint8Array } | { remove: string; sealed?: Uint8Array }) & {
  expected?: SenderSnapshot;
  check?: () => void;
};

/** Compare the login we opened and its grants in the same write that publishes their replacement. */
export function changeSenders(account: Account | null, change: SenderChange, read: (key: string) => Uint8Array | null) {
  if (!account) throw new RpcError("NOT_FOUND", L("errors.accountGone"));
  change.check?.();
  const list = account.nativeSenders ?? [];
  const sender = "remove" in change ? list.find((s) => s.id === change.remove) : change.sender;
  if (!sender) throw new RpcError("NOT_FOUND", L("smtpSender.gone"));
  const connection = senderConnection(sender);
  const key = senderSecret(account.id, connection);
  const members = connectionMembers(account, connection);
  const { expected } = change;
  const stale = () => new RpcError("STALE", L("smtpSender.changed"));
  if (expected) {
    if (expected.members.length !== members.length || members.some((s, i) => !sameNativeSender(s, expected.members[i]!))) throw stale();
    if (expected.blob) {
      const stored = read(key);
      if (!stored || stored.length !== expected.blob.length || !expected.blob.every((b, i) => b === stored[i])) throw stale();
    }
  }
  if ("remove" in change) {
    const last = members.length === 1;
    if ((!last && !expected) || (change.sealed && (last || !expected?.blob))) throw stale();
    return { revoked: nativeRef(sender), json: JSON.stringify(list.filter((s) => s.id !== sender.id)), key, deleteLogin: last };
  }
  assertCanAddSender(account, sender);
  if (list.some((s) => senderConnection(s) === sender.id)) throw stale();
  if (sender.connectionId) {
    if (!expected?.blob || !members.length || members[0]!.preset !== sender.preset) throw stale();
  } else if (members.length || read(key)) throw stale();
  return { revoked: null, json: JSON.stringify([...list, sender]), key, deleteLogin: false };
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
