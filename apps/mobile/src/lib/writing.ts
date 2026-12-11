import { autosavedList, cell, type Watched } from "@terno/client/autosaved-list";
import type { RpcLike } from "@terno/client/rpc";
import { signatureBackend, snippetBackend, type Cleared } from "@terno/client/signature-list";
import { createUndo } from "@terno/client/undo";
import type { Account, Signature, SignatureFields, Snippet, SnippetFields } from "@terno/core";
import { AppState } from "react-native";
import { snack } from "../ui/snack-store";

/**
 * Plan 382 §4–§5 (Neon's review, 7): the phone's snippets and signatures, kept by the shared autosaved list
 * (@terno/client/autosaved-list) in plain cells, one pair per connection: another mailbox never shows this one's. What
 * waits to save goes when the app goes to the background, and before a switch of mailbox (`putAwayWriting`), which then
 * forgets them. Signatures follow the backend's `signatures` event; snippets are listed when a screen opens them.
 */
export interface WritingLists {
  client: RpcLike;
  snippets: ReturnType<typeof autosavedList<Snippet, SnippetFields, void>>;
  snippetCells: { list: Watched<Snippet[] | null>; status: Watched<Record<string, import("@terno/client/autosaved-list").SaveStatus>>; unsaved: Watched<Record<string, SnippetFields>> };
  signatures: ReturnType<typeof autosavedList<Signature, SignatureFields, Cleared>>;
  signatureCells: { list: Watched<Signature[] | null>; status: Watched<Record<string, import("@terno/client/autosaved-list").SaveStatus>>; unsaved: Watched<Record<string, SignatureFields>> };
}

const host = { error: (text: string) => snack.error(text), undo: (run: () => Promise<void>) => createUndo(run) };
let bound: (WritingLists & { stop(): void }) | null = null;
/** the accounts as the screens last saw them (a deleted signature's Undo gives back only defaults still empty) */
let accountsNow: readonly Account[] = [];

export function setWritingAccounts(accounts: readonly Account[]): void {
  accountsNow = accounts;
}

/** The lists of this connection, made on first use; another connection's are put away first. */
export function writingLists(client: RpcLike & { on: RpcLike["on"] }): WritingLists {
  if (bound?.client === client) return bound;
  bound?.stop();
  const snippetCells = { list: cell<Snippet[] | null>(null), status: cell({}), unsaved: cell<Record<string, SnippetFields>>({}) };
  const signatureCells = { list: cell<Signature[] | null>(null), status: cell({}), unsaved: cell<Record<string, SignatureFields>>({}) };
  const snippets = autosavedList(snippetBackend(client), snippetCells, host);
  const signatures = autosavedList(
    signatureBackend(client, {
      accounts: () => accountsNow,
      setDefault: (accountId, field, id) => client.call("accounts.update", { id: accountId, [field]: id }),
    }),
    signatureCells,
    host,
  );
  const offSignatures = client.on("signatures", (list) => signatureCells.list.set(list));
  const offState = AppState.addEventListener("change", (s) => {
    if (s === "background") {
      void snippets.saved();
      void signatures.saved();
    }
  });
  bound = {
    client,
    snippets,
    snippetCells,
    signatures,
    signatureCells,
    stop() {
      offSignatures();
      offState.remove();
      snippets.reset();
      signatures.reset();
    },
  };
  return bound;
}

const stuckIn = (list: { waiting(): string[] }, status: Record<string, string>) => list.waiting().filter((id) => status[id] === "failed" || status[id] === "conflict");

/**
 * Plan 382 (Astra's review, 6): which list holds work that was refused or met another device's change (the page to fix it
 * on), or null: what's only slow isn't stuck.
 */
export function stuckWriting(): "snippets" | "signatures" | null {
  if (!bound) return null;
  if (stuckIn(bound.snippets, bound.snippetCells.status.get()).length) return "snippets";
  if (stuckIn(bound.signatures, bound.signatureCells.status.get()).length) return "signatures";
  return null;
}

/** Lets go of the stuck work (the stored items stay as they are), so another mailbox can open. */
export function discardStuckWriting(): void {
  if (!bound) return;
  for (const id of stuckIn(bound.snippets, bound.snippetCells.status.get())) bound.snippets.discard(id);
  for (const id of stuckIn(bound.signatures, bound.signatureCells.status.get())) bound.signatures.discard(id);
}

/** Before another mailbox opens: what waits saves now; false (and kept) if it can't in time. */
export async function putAwayWriting(): Promise<boolean> {
  if (!bound) return true;
  const [a, b] = await Promise.all([bound.snippets.saved(), bound.signatures.saved()]);
  if (!a || !b) return false;
  bound.stop();
  bound = null;
  return true;
}
