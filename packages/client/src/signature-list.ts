import { senderChoices } from "@terno/core";
import { sameSender, signatureImageCid, SIGNATURE_IMAGE_MAX, type Account, type AttachmentRef, type Signature, type SignatureFields, type Snippet, type SnippetFields } from "@terno/core";
import { formatList, t } from "@terno/i18n";
import type { ListBackend } from "./autosaved-list";
import type { RpcLike } from "./rpc";
import type { ResolvedSignature } from "./signature-choice";

/**
 * Plan 382: how snippets (plan 93) and signatures (plan 351) are kept by the backend, as the autosaved list asks, for
 * every host. A deleted signature's Undo saves it back with `restore` (so a lone one doesn't become its account's
 * default again) and gives back the defaults it was only where they're still empty (Codex critique 5: never over a newer
 * choice).
 */

/** the defaults a deleted signature was */
export type Cleared = { accountId: number; kind: "new" | "reply" }[];

export function snippetBackend(rpc: RpcLike, onPut?: (s: Snippet) => void): ListBackend<Snippet, SnippetFields, void> {
  return {
    list: () => rpc.call("snippets.list", {}),
    save: (id, fields, base, force) => rpc.call("snippets.save", { ...fields, id, base, ...(force ? { force: true } : {}) }),
    remove: async (id) => {
      await rpc.call("snippets.delete", { id });
    },
    restore: (id, fields) => rpc.call("snippets.save", { ...fields, id, base: null }),
    fieldsOf: ({ name, bodyHtml, bodyText, subject, to, cc, bcc }) => ({ name, bodyHtml, bodyText, subject, to, cc, bcc }),
    ...(onPut ? { onPut } : {}),
  };
}

export interface SignatureHost {
  /** the accounts as they are now */
  accounts(): readonly Account[];
  /** sets an account's default (the host shows it as it does any account change) */
  setDefault(accountId: number, field: "signatureNew" | "signatureReply", id: string): Promise<unknown>;
  /** plan 504: the address whose draft a new one was started from (its first save makes it that address's) */
  startedFrom?(id: string): SignatureSender | undefined;
}

/** Plan 504: the address a draft goes out from. */
export interface SignatureSender {
  accountId: number;
  sendAs?: string | null;
}

/**
 * Plan 504: a signature picked in a draft: its From keeps it when it has none of its own (the backend decides). The
 * draft has its choice whatever comes of this, so a failure isn't said.
 */
export function rememberSignature(rpc: RpcLike, from: SignatureSender, id: string): void {
  void rpc.call("signatures.use", { id, accountId: from.accountId, sendAs: from.sendAs ?? null }).catch(() => {});
}

export function signatureBackend(rpc: RpcLike, host: SignatureHost): ListBackend<Signature, SignatureFields, Cleared> {
  return {
    list: () => rpc.call("signatures.list", {}),
    save: (id, fields, base, force) => {
      const from = base === null ? host.startedFrom?.(id) : undefined;
      return rpc.call("signatures.save", { ...fields, id, base, ...(force ? { force: true } : {}), ...(from && { forAccount: from.accountId, ...(from.sendAs && { forAlias: from.sendAs }) }) });
    },
    remove: async (id) => (await rpc.call("signatures.delete", { id })).cleared,
    restore: async (id, fields, cleared) => {
      const saved = await rpc.call("signatures.save", { ...fields, id, base: null, restore: true });
      for (const { accountId, kind } of cleared) {
        const field = kind === "new" ? "signatureNew" : "signatureReply";
        const account = host.accounts().find((a) => a.id === accountId);
        if (account && account[field] === null) await host.setDefault(accountId, field, id).catch(() => {});
      }
      return saved;
    },
    fieldsOf: ({ name, html, text }) => ({ name, html, text }),
  };
}

/** Where a signature is used ("New messages and replies · ana@work.com"), or null. */
export function usedFor(s: Signature, accounts: readonly Account[]): string | null {
  const both = accounts.filter((a) => a.signatureNew === s.id && a.signatureReply === s.id).map((a) => a.email);
  const onlyNew = accounts.filter((a) => a.signatureNew === s.id && a.signatureReply !== s.id).map((a) => a.email);
  const onlyReply = accounts.filter((a) => a.signatureReply === s.id && a.signatureNew !== s.id).map((a) => a.email);
  for (const account of accounts) for (const alias of senderChoices(account)) {
    const used = account.aliasSignatures?.filter((a) => sameSender(a.email, alias.ref) && a.id === s.id);
    if (used?.length) (used.length === 2 ? both : used[0]!.mode === "new" ? onlyNew : onlyReply).push(alias.email);
  }
  const parts = [
    both.length ? t("signatures.usedFor.both", { accounts: formatList(both) }) : null,
    onlyNew.length ? t("signatures.usedFor.new", { accounts: formatList(onlyNew) }) : null,
    onlyReply.length ? t("signatures.usedFor.reply", { accounts: formatList(onlyReply) }) : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/**
 * Plan 351 §2.6 (revision 3), moved for the phone (plan 385 §5): before a draft goes, each picture its signature names
 * becomes one of its files (one already there, a send undone, is kept), so the draft and then the send own them like
 * any image in its text. The refs to add. One that can't be made takes back those this call made (Astra's code review of
 * §5, 4: each retry left more); the draft's own are never touched.
 */
export async function signatureAttachments(rpc: RpcLike, accountId: number, sig: ResolvedSignature | null, have: readonly AttachmentRef[]): Promise<AttachmentRef[]> {
  if (!sig?.images.length) return [];
  const out: AttachmentRef[] = [];
  try {
    // one file a picture, however often the signature shows it
    for (const hash of new Set(sig.images)) {
      if (have.some((r) => r.contentId === signatureImageCid(hash))) continue;
      out.push(await rpc.call("signatures.attach", { accountId, hash }));
    }
  } catch (error) {
    await discardStaged(rpc, accountId, out);
    throw error;
  }
  return out;
}

/** Files staged for a draft that it never took: let go (one that can't be now is left to expire unowned). */
export async function discardStaged(rpc: RpcLike, accountId: number, refs: readonly AttachmentRef[]): Promise<void> {
  for (const ref of refs) await rpc.call("attachments.discard", { accountId, assetId: ref.assetId }).catch(() => {});
}

/**
 * What the attachment budget counts for a signature's pictures that aren't the draft's files yet: each at its size when
 * known (`sizeOf`), else at the largest a picture can be (plan 351, Astra review).
 */
export function unstagedPictures(sig: ResolvedSignature | null, have: readonly AttachmentRef[] | undefined, sizeOf: (hash: string) => number | undefined = () => undefined): AttachmentRef[] {
  return (sig?.images ?? [])
    .filter((h) => !have?.some((r) => r.contentId === signatureImageCid(h)))
    .map((h): AttachmentRef => ({ assetId: `signature-${h}`, filename: "signature", mime: "image/png", size: sizeOf(h) ?? SIGNATURE_IMAGE_MAX, contentId: signatureImageCid(h) }));
}
