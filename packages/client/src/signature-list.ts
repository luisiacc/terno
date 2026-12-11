import type { Account, Signature, SignatureFields, Snippet, SnippetFields } from "@terno/core";
import { formatList, t } from "@terno/i18n";
import type { ListBackend } from "./autosaved-list";
import type { RpcLike } from "./rpc";

/**
 * Plan 382: how snippets (plan 93) and signatures (plan 351) are kept by the backend, as the autosaved list asks, for
 * every host. A deleted signature's Undo saves it back with `restore` (so a lone one doesn't become every account's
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
}

export function signatureBackend(rpc: RpcLike, host: SignatureHost): ListBackend<Signature, SignatureFields, Cleared> {
  return {
    list: () => rpc.call("signatures.list", {}),
    save: (id, fields, base, force) => rpc.call("signatures.save", { ...fields, id, base, ...(force ? { force: true } : {}) }),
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
  const parts = [
    both.length ? t("signatures.usedFor.both", { accounts: formatList(both) }) : null,
    onlyNew.length ? t("signatures.usedFor.new", { accounts: formatList(onlyNew) }) : null,
    onlyReply.length ? t("signatures.usedFor.reply", { accounts: formatList(onlyReply) }) : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}
